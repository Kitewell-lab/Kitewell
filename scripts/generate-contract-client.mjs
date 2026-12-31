// Writes frontend/src/generated/kitewellContract.js from the contract
// specification embedded in the built Kitewell Wasm.
//
//   stellar contract build --manifest-path contracts/Cargo.toml --package kitewell --locked
//   node scripts/generate-contract-client.mjs [path/to/kitewell.wasm] [--check]
//
// The Wasm is only read, never executed. `--check` compares the committed
// module with a fresh rendering and exits non-zero when they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contract, xdr } from "@stellar/stellar-sdk";

const SPEC_SECTION = "contractspecv0";
const root = new URL("../", import.meta.url);
const DEFAULT_WASM = new URL("contracts/target/wasm32v1-none/release/kitewell.wasm", root);
const OUTPUT = new URL("frontend/src/generated/kitewellContract.js", root);

const PRIMITIVES = {
  scSpecTypeVal: "val",
  scSpecTypeBool: "bool",
  scSpecTypeVoid: "()",
  scSpecTypeError: "Error",
  scSpecTypeU32: "u32",
  scSpecTypeI32: "i32",
  scSpecTypeU64: "u64",
  scSpecTypeI64: "i64",
  scSpecTypeTimepoint: "timepoint",
  scSpecTypeDuration: "duration",
  scSpecTypeU128: "u128",
  scSpecTypeI128: "i128",
  scSpecTypeU256: "u256",
  scSpecTypeI256: "i256",
  scSpecTypeBytes: "bytes",
  scSpecTypeString: "string",
  scSpecTypeSymbol: "symbol",
  scSpecTypeAddress: "address",
  scSpecTypeMuxedAddress: "muxed_address",
};

/** Render a spec type the way the frontend client spells Soroban types. */
export function renderType(type) {
  const kind = type.switch().name;
  if (PRIMITIVES[kind]) return PRIMITIVES[kind];
  switch (kind) {
    case "scSpecTypeOption":
      return `Option<${renderType(type.option().valueType())}>`;
    case "scSpecTypeResult":
      return `Result<${renderType(type.result().okType())}, ${renderType(type.result().errorType())}>`;
    case "scSpecTypeVec":
      return `Vec<${renderType(type.vec().elementType())}>`;
    case "scSpecTypeMap":
      return `Map<${renderType(type.map().keyType())}, ${renderType(type.map().valueType())}>`;
    case "scSpecTypeTuple":
      return `(${type.tuple().valueTypes().map(renderType).join(", ")})`;
    case "scSpecTypeBytesN":
      return `BytesN<${type.bytesN().n()}>`;
    case "scSpecTypeUdt":
      return type.udt().name().toString();
    default:
      throw new Error(`Unsupported contract spec type ${kind}`);
  }
}

const text = (value) => value.toString();
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Read the raw `contractspecv0` custom section out of a Wasm binary. */
export function readSpecSection(wasm) {
  const sections = WebAssembly.Module.customSections(new WebAssembly.Module(wasm), SPEC_SECTION);
  if (sections.length === 0) throw new Error(`The Wasm has no ${SPEC_SECTION} section`);
  return Buffer.concat(sections.map((section) => Buffer.from(section)));
}

/** Build the plain interface description from spec entries. */
export function describeInterface(entries) {
  const methods = {};
  const errors = {};
  const types = {};
  const events = [];

  for (const entry of entries) {
    const value = entry.value();
    switch (entry.switch().name) {
      case "scSpecEntryFunctionV0": {
        const outputs = value.outputs();
        methods[text(value.name())] = {
          args: value.inputs().map((input) => ({ name: text(input.name()), type: renderType(input.type()) })),
          result: outputs.length === 0 ? "()" : renderType(outputs[0]),
        };
        break;
      }
      case "scSpecEntryUdtErrorEnumV0":
        errors[text(value.name())] = Object.fromEntries(
          value.cases().map((item) => [text(item.name()), item.value()]),
        );
        break;
      case "scSpecEntryUdtStructV0":
        types[text(value.name())] = {
          kind: "struct",
          fields: value.fields().map((field) => ({ name: text(field.name()), type: renderType(field.type()) })),
        };
        break;
      case "scSpecEntryUdtEnumV0":
        types[text(value.name())] = {
          kind: "enum",
          cases: value.cases().map((item) => ({ name: text(item.name()), value: item.value() })),
        };
        break;
      case "scSpecEntryUdtUnionV0":
        types[text(value.name())] = {
          kind: "union",
          cases: value.cases().map((item) => {
            const variant = item.value();
            return item.switch().name === "scSpecUdtUnionCaseTupleV0"
              ? { name: text(variant.name()), values: variant.type().map(renderType) }
              : { name: text(variant.name()), values: [] };
          }),
        };
        break;
      case "scSpecEntryEventV0":
        events.push({
          name: text(value.name()),
          prefixTopics: value.prefixTopics().map(text),
          dataFormat: value.dataFormat().name,
          params: value.params().map((param) => ({
            name: text(param.name()),
            type: renderType(param.type()),
            location: param.location().name,
          })),
        });
        break;
      default:
        throw new Error(`Unsupported contract spec entry ${entry.switch().name}`);
    }
  }

  const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    contract: "kitewell",
    methods: sorted(methods),
    errors: sorted(errors),
    types: sorted(types),
    events: events.sort(byName),
  };
}

/** Render the generated module text for a Wasm binary. */
export function renderModule(wasm) {
  const spec = new contract.Spec(readSpecSection(wasm));
  // Entries are ordered by kind and name so the output does not depend on the
  // order the compiler happened to emit them in.
  const entries = spec.entries
    .map((entry) => ({ name: `${entry.switch().name}:${text(entry.value().name())}`, entry }))
    .sort(byName)
    .map(({ entry }) => entry);
  const description = describeInterface(entries);
  const encoded = entries.map((entry) => entry.toXDR("base64"));
  // Decoding what was just encoded proves the committed entries load again.
  encoded.forEach((item) => xdr.ScSpecEntry.fromXDR(item, "base64"));

  return [
    "// Generated by scripts/generate-contract-client.mjs from the contract",
    "// specification in the built kitewell Wasm. Do not edit by hand; run",
    "// `npm run generate:contract` after changing contracts/kitewell.",
    "",
    "/** Every function, error, type and event the contract declares. */",
    `export const contractInterface = ${JSON.stringify(description, null, 2)};`,
    "",
    "/** The contract's spec entries as base64 XDR, for `contract.Spec`. */",
    `export const contractSpecEntries = ${JSON.stringify(encoded, null, 2)};`,
    "",
  ].join("\n");
}

function main(argv) {
  const check = argv.includes("--check");
  const paths = argv.filter((argument) => argument !== "--check");
  if (paths.length > 1 || paths[0]?.startsWith("-")) {
    throw new Error("Usage: node scripts/generate-contract-client.mjs [wasm] [--check]");
  }
  const output = renderModule(readFileSync(paths[0] ?? DEFAULT_WASM));
  if (!check) {
    writeFileSync(OUTPUT, output);
    return;
  }
  const committed = readFileSync(OUTPUT, "utf8").replaceAll("\r\n", "\n");
  if (committed !== output) {
    const before = committed.split("\n");
    const after = output.split("\n");
    const line = after.findIndex((value, index) => value !== before[index]);
    throw new Error(
      "frontend/src/generated/kitewellContract.js differs from the built contract " +
        `(first difference at line ${line + 1}: expected ${JSON.stringify(after[line])}, ` +
        `found ${JSON.stringify(before[line])}). Run npm run generate:contract.`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
