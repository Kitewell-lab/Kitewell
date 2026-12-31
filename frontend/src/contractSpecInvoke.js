import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { decodeArgument } from "./envelopeDecoder.js";
import { decodeLedgerEntryData } from "./contractInspector.js";
import { createSorobanContractRunner } from "./kitewellClient.js";
import {
  applyFeeMargins,
  isReadOnlyCall,
  parseSimulationAuthorizationAddresses,
} from "./simulationFees.js";
import { decodeSorobanFailure } from "./sorobanErrorDecode.js";

/** Maximum nesting depth rendered as interactive fields before falling back to raw ScVal XDR. */
export const MAX_SPEC_TYPE_DEPTH = 8;

const INTEGER_BOUNDS = Object.freeze({
  u32: { min: 0n, max: (1n << 32n) - 1n, signed: false, bits: 32 },
  i32: { min: -(1n << 31n), max: (1n << 31n) - 1n, signed: true, bits: 32 },
  u64: { min: 0n, max: (1n << 64n) - 1n, signed: false, bits: 64 },
  i64: { min: -(1n << 63n), max: (1n << 63n) - 1n, signed: true, bits: 64 },
  timepoint: { min: 0n, max: (1n << 64n) - 1n, signed: false, bits: 64 },
  duration: { min: 0n, max: (1n << 64n) - 1n, signed: false, bits: 64 },
  u128: { min: 0n, max: (1n << 128n) - 1n, signed: false, bits: 128 },
  i128: { min: -(1n << 127n), max: (1n << 127n) - 1n, signed: true, bits: 128 },
  u256: { min: 0n, max: (1n << 256n) - 1n, signed: false, bits: 256 },
  i256: { min: -(1n << 255n), max: (1n << 255n) - 1n, signed: true, bits: 256 },
});

const TYPE_INT_NAME = Object.freeze({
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
});

const specCacheByNetworkAndHash = new Map();
const MAX_SPEC_CACHE = 100;

/** Clear the per-network / per-Wasm-hash contract spec cache (tests). */
export function clearContractSpecCache() {
  specCacheByNetworkAndHash.clear();
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(raw, expectedLength = null) {
  const cleaned = String(raw ?? "").trim().replace(/^0x/i, "");
  if (cleaned.length === 0) {
    if (expectedLength !== null && expectedLength > 0) {
      throw new Error(`Expected exactly ${expectedLength} bytes (${expectedLength * 2} hex characters).`);
    }
    return Buffer.alloc(0);
  }
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(cleaned)) {
    throw new Error("Bytes must be even-length hexadecimal (optional 0x prefix).");
  }
  const buf = Buffer.from(cleaned, "hex");
  if (expectedLength !== null && buf.length !== expectedLength) {
    throw new Error(
      `Expected exactly ${expectedLength} bytes (${expectedLength * 2} hex characters), got ${buf.length} bytes.`
    );
  }
  return buf;
}

function xdrText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.toString === "function") return value.toString();
  return "";
}

/**
 * Inspect a `StellarSdk.contract.Spec` into structured functions, UDT map, and
 * contract error enum table.
 */
export function describeContractSpec(spec) {
  const udtByName = new Map();
  const errorMap = {};

  for (const entry of spec.entries || []) {
    const kind = entry.switch().name;
    if (kind === "scSpecEntryUdtStructV0") {
      const value = entry.udtStructV0();
      udtByName.set(xdrText(value.name()), { kind: "struct", entry: value });
    } else if (kind === "scSpecEntryUdtEnumV0") {
      const value = entry.udtEnumV0();
      udtByName.set(xdrText(value.name()), { kind: "enum", entry: value });
    } else if (kind === "scSpecEntryUdtUnionV0") {
      const value = entry.udtUnionV0();
      udtByName.set(xdrText(value.name()), { kind: "union", entry: value });
    } else if (kind === "scSpecEntryUdtErrorEnumV0") {
      const value = entry.udtErrorEnumV0();
      const enumName = xdrText(value.name());
      udtByName.set(enumName, { kind: "errorEnum", entry: value });
      for (const errCase of value.cases() || []) {
        errorMap[Number(errCase.value())] = {
          code: Number(errCase.value()),
          name: xdrText(errCase.name()),
          doc: xdrText(errCase.doc()),
          enumName,
        };
      }
    }
  }

  const functions = (spec.funcs() || [])
    .map((fn) => {
      const name = xdrText(fn.name());
      return {
        name,
        doc: xdrText(fn.doc()),
        inputs: (fn.inputs() || []).map((input) => ({
          name: xdrText(input.name()),
          doc: xdrText(input.doc()),
          type: resolveTypeSchema(input.type(), udtByName),
        })),
        outputs: (fn.outputs() || []).map((output) =>
          resolveTypeSchema(output, udtByName)
        ),
      };
    })
    .filter((fn) => fn.name !== "__constructor");

  return {
    functions,
    errors: errorMap,
    udtNames: [...udtByName.keys()],
  };
}

/**
 * Recursively convert an `xdr.ScSpecTypeDef` into a form-friendly schema tree.
 *
 * Guards against recursive and deeply nested UDTs by capping depth at
 * `MAX_SPEC_TYPE_DEPTH` and tracking visited ancestor UDT names.
 */
export function resolveTypeSchema(typeDef, udtByName, depth = 0, ancestors = new Set()) {
  const sw = typeDef.switch().name;

  if (depth >= MAX_SPEC_TYPE_DEPTH) {
    return { kind: "rawXdr", label: sw.replace(/^scSpecType/, ""), reason: "max_depth" };
  }

  if (sw in TYPE_INT_NAME) {
    const intType = TYPE_INT_NAME[sw];
    return { kind: "int", intType, ...INTEGER_BOUNDS[intType] };
  }

  switch (sw) {
    case "scSpecTypeBool":
      return { kind: "bool" };
    case "scSpecTypeVoid":
      return { kind: "void" };
    case "scSpecTypeString":
      return { kind: "string" };
    case "scSpecTypeSymbol":
      return { kind: "symbol" };
    case "scSpecTypeBytes":
      return { kind: "bytes" };
    case "scSpecTypeBytesN":
      return { kind: "bytesN", length: Number(typeDef.bytesN().n()) };
    case "scSpecTypeAddress":
      return { kind: "address" };
    case "scSpecTypeMuxedAddress":
      return { kind: "muxedAddress" };
    case "scSpecTypeVal":
      return { kind: "rawXdr", label: "Val", reason: "val" };
    case "scSpecTypeError":
      return { kind: "int", intType: "u32", ...INTEGER_BOUNDS.u32 };
    case "scSpecTypeOption":
      return {
        kind: "option",
        valueType: resolveTypeSchema(typeDef.option().valueType(), udtByName, depth + 1, ancestors),
      };
    case "scSpecTypeResult":
      return {
        kind: "result",
        okType: resolveTypeSchema(typeDef.result().okType(), udtByName, depth + 1, ancestors),
        errorType: resolveTypeSchema(typeDef.result().errorType(), udtByName, depth + 1, ancestors),
      };
    case "scSpecTypeVec":
      return {
        kind: "vec",
        elementType: resolveTypeSchema(typeDef.vec().elementType(), udtByName, depth + 1, ancestors),
      };
    case "scSpecTypeMap":
      return {
        kind: "map",
        keyType: resolveTypeSchema(typeDef.map().keyType(), udtByName, depth + 1, ancestors),
        valueType: resolveTypeSchema(typeDef.map().valueType(), udtByName, depth + 1, ancestors),
      };
    case "scSpecTypeTuple":
      return {
        kind: "tuple",
        valueTypes: (typeDef.tuple().valueTypes() || []).map((item) =>
          resolveTypeSchema(item, udtByName, depth + 1, ancestors)
        ),
      };
    case "scSpecTypeUdt": {
      const name = xdrText(typeDef.udt().name());
      if (ancestors.has(name)) {
        return { kind: "rawXdr", label: name, reason: "recursive" };
      }
      const def = udtByName?.get(name);
      if (!def) {
        return { kind: "rawXdr", label: name, reason: "unknown_udt" };
      }
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(name);

      if (def.kind === "struct") {
        const rawFields = def.entry.fields() || [];
        const isTupleStruct =
          rawFields.length > 0 &&
          rawFields.every((field, index) => xdrText(field.name()) === String(index));
        const fields = rawFields.map((field) => ({
          name: xdrText(field.name()),
          doc: xdrText(field.doc()),
          type: resolveTypeSchema(field.type(), udtByName, depth + 1, nextAncestors),
        }));
        return {
          kind: isTupleStruct ? "tupleStruct" : "struct",
          name,
          fields,
        };
      }

      if (def.kind === "enum" || def.kind === "errorEnum") {
        return {
          kind: "enum",
          name,
          cases: (def.entry.cases() || []).map((item) => ({
            name: xdrText(item.name()),
            doc: xdrText(item.doc()),
            value: Number(item.value()),
          })),
        };
      }

      if (def.kind === "union") {
        return {
          kind: "union",
          name,
          cases: (def.entry.cases() || []).map((item) => {
            const caseKind = item.switch().name;
            if (caseKind === "scSpecUdtUnionCaseTupleV0") {
              const tupleCase = item.tupleCase();
              return {
                name: xdrText(tupleCase.name()),
                doc: xdrText(tupleCase.doc()),
                kind: "tuple",
                types: (tupleCase.type() || []).map((t) =>
                  resolveTypeSchema(t, udtByName, depth + 1, nextAncestors)
                ),
              };
            }
            const voidCase = item.voidCase();
            return {
              name: xdrText(voidCase.name()),
              doc: xdrText(voidCase.doc()),
              kind: "void",
              types: [],
            };
          }),
        };
      }
      return { kind: "rawXdr", label: name, reason: "unknown_udt" };
    }
    default:
      return { kind: "rawXdr", label: sw, reason: "unsupported" };
  }
}

/** Human-readable type label for form hints. */
export function formatTypeLabel(schema) {
  if (!schema) return "unknown";
  switch (schema.kind) {
    case "int":
      return schema.intType;
    case "bool":
    case "void":
    case "string":
    case "symbol":
    case "bytes":
    case "address":
    case "muxedAddress":
      return schema.kind;
    case "bytesN":
      return `BytesN<${schema.length}>`;
    case "option":
      return `Option<${formatTypeLabel(schema.valueType)}>`;
    case "result":
      return `Result<${formatTypeLabel(schema.okType)}, ${formatTypeLabel(schema.errorType)}>`;
    case "vec":
      return `Vec<${formatTypeLabel(schema.elementType)}>`;
    case "map":
      return `Map<${formatTypeLabel(schema.keyType)}, ${formatTypeLabel(schema.valueType)}>`;
    case "tuple":
      return `(${schema.valueTypes.map(formatTypeLabel).join(", ")})`;
    case "struct":
    case "tupleStruct":
    case "enum":
    case "union":
      return schema.name;
    case "rawXdr":
      return `${schema.label || "ScVal"} (raw XDR)`;
    default:
      return "unknown";
  }
}

/** Create an initial empty form value matching a resolved type schema. */
export function defaultFormValueForType(schema) {
  switch (schema.kind) {
    case "bool":
      return false;
    case "void":
      return null;
    case "int":
    case "string":
    case "symbol":
    case "bytes":
    case "bytesN":
    case "address":
    case "muxedAddress":
    case "rawXdr":
      return "";
    case "option":
      return { present: false, value: defaultFormValueForType(schema.valueType) };
    case "vec":
      return [];
    case "map":
      return [];
    case "tuple":
      return schema.valueTypes.map((item) => defaultFormValueForType(item));
    case "tupleStruct":
      return schema.fields.map((field) => defaultFormValueForType(field.type));
    case "struct":
      return Object.fromEntries(
        schema.fields.map((field) => [field.name, defaultFormValueForType(field.type)])
      );
    case "enum":
      return schema.cases[0] ? String(schema.cases[0].value) : "0";
    case "union": {
      const first = schema.cases[0];
      return {
        tag: first?.name ?? "",
        values: first?.kind === "tuple"
          ? first.types.map((t) => defaultFormValueForType(t))
          : [],
      };
    }
    case "result":
      return { ok: true, value: defaultFormValueForType(schema.okType) };
    default:
      return "";
  }
}

/** Build initial form values object keyed by argument name for a function schema. */
export function defaultFormValuesForFunction(fnSchema) {
  return Object.fromEntries(
    (fnSchema?.inputs || []).map((input) => [input.name, defaultFormValueForType(input.type)])
  );
}

/**
 * Validate and encode one form value into an `xdr.ScVal` without losing
 * precision on 64/128/256-bit integers.
 */
export function encodeFormValueToScVal(schema, value, fieldName = "value") {
  switch (schema.kind) {
    case "void":
      return StellarSdk.xdr.ScVal.scvVoid();
    case "bool":
      return StellarSdk.xdr.ScVal.scvBool(Boolean(value));
    case "int": {
      const text = typeof value === "bigint" ? value.toString() : String(value ?? "").trim();
      if (!/^-?\d+$/.test(text)) {
        throw new Error(`${fieldName} must be a whole ${schema.intType} integer.`);
      }
      const parsed = BigInt(text);
      if (parsed < schema.min || parsed > schema.max) {
        throw new Error(
          `${fieldName} is out of range for ${schema.intType} (${schema.min} to ${schema.max}).`
        );
      }
      if (schema.intType === "timepoint") {
        return StellarSdk.xdr.ScVal.scvTimepoint(StellarSdk.xdr.Uint64.fromString(parsed.toString()));
      }
      if (schema.intType === "duration") {
        return StellarSdk.xdr.ScVal.scvDuration(StellarSdk.xdr.Uint64.fromString(parsed.toString()));
      }
      if (schema.bits === 32) {
        return StellarSdk.nativeToScVal(Number(parsed), { type: schema.intType });
      }
      return StellarSdk.nativeToScVal(parsed, { type: schema.intType });
    }
    case "string":
      return StellarSdk.xdr.ScVal.scvString(String(value ?? ""));
    case "symbol": {
      const text = String(value ?? "").trim();
      if (!text) throw new Error(`${fieldName} symbol cannot be empty.`);
      if (text.length > 32 || !/^[A-Za-z0-9_]+$/.test(text)) {
        throw new Error(`${fieldName} symbol may contain up to 32 letters, digits or underscores.`);
      }
      return StellarSdk.xdr.ScVal.scvSymbol(text);
    }
    case "bytes":
      return StellarSdk.xdr.ScVal.scvBytes(hexToBytes(value, null));
    case "bytesN":
      return StellarSdk.xdr.ScVal.scvBytes(hexToBytes(value, schema.length));
    case "address": {
      const trimmed = String(value ?? "").trim();
      if (
        !StellarSdk.StrKey.isValidEd25519PublicKey(trimmed) &&
        !StellarSdk.StrKey.isValidContract(trimmed)
      ) {
        throw new Error(`${fieldName} must be a valid Stellar account (G…) or contract (C…) address.`);
      }
      return new StellarSdk.Address(trimmed).toScVal();
    }
    case "muxedAddress": {
      const trimmed = String(value ?? "").trim();
      if (StellarSdk.StrKey.isValidMed25519PublicKey(trimmed)) {
        const muxed = StellarSdk.MuxedAccount.fromAddress(trimmed, "0");
        return StellarSdk.xdr.ScVal.scvAddress(
          StellarSdk.xdr.ScAddress.scAddressTypeMuxedAccount(muxed.toXdrobject().med25519())
        );
      }
      if (
        !StellarSdk.StrKey.isValidEd25519PublicKey(trimmed) &&
        !StellarSdk.StrKey.isValidContract(trimmed)
      ) {
        throw new Error(`${fieldName} must be a valid Stellar address (G…, M… or C…).`);
      }
      return new StellarSdk.Address(trimmed).toScVal();
    }
    case "option": {
      if (!value || !value.present) {
        return StellarSdk.xdr.ScVal.scvVoid();
      }
      return encodeFormValueToScVal(schema.valueType, value.value, fieldName);
    }
    case "vec": {
      const items = Array.isArray(value) ? value : [];
      return StellarSdk.xdr.ScVal.scvVec(
        items.map((item, index) =>
          encodeFormValueToScVal(schema.elementType, item, `${fieldName}[${index}]`)
        )
      );
    }
    case "map": {
      const entries = Array.isArray(value) ? value : [];
      return StellarSdk.xdr.ScVal.scvMap(
        entries.map((entry, index) =>
          new StellarSdk.xdr.ScMapEntry({
            key: encodeFormValueToScVal(schema.keyType, entry?.key, `${fieldName}[${index}].key`),
            val: encodeFormValueToScVal(schema.valueType, entry?.value, `${fieldName}[${index}].value`),
          })
        )
      );
    }
    case "tuple": {
      const items = Array.isArray(value) ? value : [];
      return StellarSdk.xdr.ScVal.scvVec(
        schema.valueTypes.map((itemType, index) =>
          encodeFormValueToScVal(itemType, items[index], `${fieldName}[${index}]`)
        )
      );
    }
    case "tupleStruct": {
      const items = Array.isArray(value) ? value : [];
      return StellarSdk.xdr.ScVal.scvVec(
        schema.fields.map((field, index) =>
          encodeFormValueToScVal(field.type, items[index], `${fieldName}.${field.name}`)
        )
      );
    }
    case "struct": {
      const obj = value && typeof value === "object" ? value : {};
      // Soroban requires struct ScMap keys to be sorted lexicographically.
      const sortedFields = [...schema.fields].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return StellarSdk.xdr.ScVal.scvMap(
        sortedFields.map(
          (field) =>
            new StellarSdk.xdr.ScMapEntry({
              key: StellarSdk.xdr.ScVal.scvSymbol(field.name),
              val: encodeFormValueToScVal(field.type, obj[field.name], `${fieldName}.${field.name}`),
            })
        )
      );
    }
    case "enum": {
      const selected = String(value ?? "").trim();
      const matched = schema.cases.find(
        (item) => String(item.value) === selected || item.name === selected
      );
      if (!matched) {
        throw new Error(`${fieldName} must select a valid ${schema.name} variant.`);
      }
      return StellarSdk.xdr.ScVal.scvU32(matched.value);
    }
    case "union": {
      const tag = String(value?.tag ?? "");
      const matched = schema.cases.find((item) => item.name === tag);
      if (!matched) {
        throw new Error(`${fieldName} must select a valid ${schema.name} variant.`);
      }
      const tagVal = StellarSdk.xdr.ScVal.scvSymbol(matched.name);
      if (matched.kind === "void") {
        return StellarSdk.xdr.ScVal.scvVec([tagVal]);
      }
      const tupleVals = Array.isArray(value?.values) ? value.values : [];
      return StellarSdk.xdr.ScVal.scvVec([
        tagVal,
        ...matched.types.map((itemType, index) =>
          encodeFormValueToScVal(itemType, tupleVals[index], `${fieldName}.${matched.name}[${index}]`)
        ),
      ]);
    }
    case "rawXdr": {
      const trimmed = String(value ?? "").trim();
      if (!trimmed) {
        throw new Error(`${fieldName} requires a base64 ScVal XDR value.`);
      }
      try {
        return StellarSdk.xdr.ScVal.fromXDR(trimmed, "base64");
      } catch {
        throw new Error(`${fieldName} is not valid base64 ScVal XDR.`);
      }
    }
    default:
      throw new Error(`Unsupported argument type for ${fieldName}.`);
  }
}

/** Encode every input in a function schema from a form-values map into `ScVal[]`. */
export function encodeFunctionArgs(fnSchema, formValues = {}) {
  return (fnSchema?.inputs || []).map((input) =>
    encodeFormValueToScVal(input.type, formValues[input.name], input.name)
  );
}

/** Convert BigInt / Uint8Array / Map values into JSON-safe exact strings. */
export function normalizeDecodedValue(value) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
    return `0x${bytesToHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))}`;
  }
  if (Array.isArray(value)) return value.map(normalizeDecodedValue);
  if (value instanceof Map) {
    return Object.fromEntries(
      [...value.entries()].map(([k, v]) => [String(normalizeDecodedValue(k)), normalizeDecodedValue(v)])
    );
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, normalizeDecodedValue(v)])
    );
  }
  return value;
}

/** Format an `xdr.ScVal` as both readable text and base64 XDR. */
export function formatScValText(scVal) {
  if (!scVal) {
    return { type: "scvVoid", summary: "scvVoid()", xdrBase64: StellarSdk.xdr.ScVal.scvVoid().toXDR("base64") };
  }
  const decoded = decodeArgument(scVal);
  const typeName = scVal.switch().name;
  const xdrBase64 = scVal.toXDR("base64");
  const summaryValue =
    decoded.value === null || decoded.value === undefined
      ? ""
      : typeof decoded.value === "string"
        ? JSON.stringify(decoded.value)
        : JSON.stringify(normalizeDecodedValue(decoded.value));
  return {
    type: typeName,
    summary: summaryValue ? `${typeName}(${summaryValue})` : `${typeName}()`,
    xdrBase64,
  };
}

/** Decode a simulated/returned ScVal using the contract spec when available. */
export function decodeSpecReturnValue(spec, functionName, scVal) {
  const rawScVal = formatScValText(scVal);
  const fn = spec ? describeContractSpec(spec).functions.find((item) => item.name === functionName) : null;
  const isVoidOutput =
    !fn?.outputs?.length ||
    (fn.outputs.length === 1 && fn.outputs[0].kind === "void") ||
    (!scVal || scVal.switch().name === "scvVoid");

  if (isVoidOutput && (!scVal || scVal.switch().name === "scvVoid")) {
    return {
      isVoid: true,
      decoded: null,
      display: "void (no return value)",
      rawScVal,
    };
  }

  let decoded;
  try {
    decoded = spec ? spec.funcResToNative(functionName, scVal) : StellarSdk.scValToNative(scVal);
  } catch {
    try {
      decoded = StellarSdk.scValToNative(scVal);
    } catch {
      decoded = decodeArgument(scVal).value;
    }
  }

  const safeDecoded = normalizeDecodedValue(decoded);
  const display =
    typeof safeDecoded === "string" ? safeDecoded : JSON.stringify(safeDecoded, null, 2);

  return {
    isVoid: false,
    decoded: safeDecoded,
    display,
    rawScVal,
  };
}

/**
 * Decode a contract simulation or invoke error using the loaded contract spec's
 * error enum before falling back to generic Soroban error decoding.
 */
export function decodeSpecContractError(errorOrSimulation, spec = null) {
  const base = decodeSorobanFailure(errorOrSimulation);
  const specErrors = spec ? describeContractSpec(spec).errors : {};

  if (base.code !== null && specErrors[base.code]) {
    const entry = specErrors[base.code];
    const message = entry.doc
      ? `${entry.name} (Error #${entry.code}): ${entry.doc}`
      : `${entry.name} (Error #${entry.code})`;
    return {
      ...base,
      category: "contract",
      errorName: entry.name,
      errorEnum: entry.enumName,
      errorDoc: entry.doc,
      message,
    };
  }

  return {
    ...base,
    errorName: null,
    errorEnum: null,
    errorDoc: null,
  };
}

/** Extract readable authorization entry details from a simulation response. */
export function describeSimulationAuthEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  return entries.map((entry, index) => {
    try {
      const credentials = entry?.credentials?.();
      const credName = credentials?.switch?.().name || "unknown";
      let address = null;
      if (credName === "sorobanCredentialsSourceAccount") {
        address = "Source account";
      } else {
        const parsed = parseSimulationAuthorizationAddresses([entry]);
        address = parsed[0] || "Unknown address";
      }

      const root = entry?.rootInvocation?.();
      const fn = root?.function?.();
      const fnKind = fn?.switch?.().name;
      let contractId = null;
      let functionName = null;
      if (fnKind === "sorobanAuthorizedFunctionTypeContractFn") {
        const contractFn = fn.contractFn();
        try {
          contractId = StellarSdk.Address.fromScAddress(contractFn.contractAddress()).toString();
        } catch {
          contractId = null;
        }
        functionName = xdrText(contractFn.functionName());
      } else if (fnKind) {
        functionName = fnKind;
      }
      const subInvocations = root?.subInvocations?.()?.length ?? 0;

      return {
        index,
        credentialsType: credName,
        address,
        contractId,
        functionName,
        subInvocations,
      };
    } catch {
      return {
        index,
        credentialsType: "unknown",
        address: "Unreadable authorization entry",
        contractId: null,
        functionName: null,
        subInvocations: 0,
      };
    }
  });
}

function looksArchivedError(error) {
  const message = String(error?.message || error || "");
  return /archiv|not found|missing|expired/i.test(message);
}

/**
 * Load a deployed contract's Wasm via ledger entries and parse its `Spec`.
 *
 * Results are cached per network RPC URL and Wasm hash. Surfaces structured
 * errors for archived instances, archived Wasm, Stellar Asset Contracts, and
 * contracts without a `contractspecv0` section.
 */
export async function loadContractSpecById(
  rpc,
  contractId,
  networkContext,
  { knownInstanceEntry = null } = {}
) {
  const trimmed = typeof contractId === "string" ? contractId.trim() : "";
  if (!StellarSdk.StrKey.isValidContract(trimmed)) {
    throw new Error("Contract ID must be a valid Soroban contract strkey (C…).");
  }

  const instanceEntry =
    knownInstanceEntry ||
    (await rpc.getLedgerEntries(new StellarSdk.Contract(trimmed).getFootprint()))?.entries?.[0];

  if (!instanceEntry?.val) {
    const error = new Error(
      "Contract instance is archived or not found on this network. Restore the contract footprint before invoking."
    );
    error.code = "INSTANCE_ARCHIVED";
    error.archived = true;
    throw error;
  }

  const ledgerData = decodeLedgerEntryData(instanceEntry.val);
  const executable = ledgerData.contractData().val().instance().executable();
  const execType = executable.switch();

  if (execType === StellarSdk.xdr.ContractExecutableType.contractExecutableStellarAsset()) {
    const error = new Error(
      "This address is a built-in Stellar Asset Contract (SAC) without a custom Wasm spec."
    );
    error.code = "STELLAR_ASSET_CONTRACT";
    throw error;
  }

  let wasmHash;
  if (execType === StellarSdk.xdr.ContractExecutableType.contractExecutableWasm()) {
    wasmHash = executable.wasmHash();
  } else if (execType === StellarSdk.xdr.ContractExecutableType.contractExecutableExternalRef()) {
    wasmHash = await rpc.getExternalRefWasmHash(executable.externalRef());
  } else {
    throw new Error("Unsupported contract executable type.");
  }

  const hashHex = bytesToHex(wasmHash);
  const networkKey = networkContext?.rpcUrl || networkContext?.passphrase || "default";
  const cacheKey = `${networkKey}|${hashHex}`;
  if (specCacheByNetworkAndHash.has(cacheKey)) {
    return {
      contractId: trimmed,
      ...specCacheByNetworkAndHash.get(cacheKey),
      cached: true,
    };
  }

  let wasmBytes = null;
  try {
    if (typeof rpc.getContractWasmByHash === "function") {
      wasmBytes = await rpc.getContractWasmByHash(wasmHash);
    } else {
      const codeKey = StellarSdk.xdr.LedgerKey.contractCode(
        new StellarSdk.xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash) })
      );
      const codeResp = await rpc.getLedgerEntries(codeKey);
      const codeEntry = codeResp?.entries?.[0];
      if (codeEntry?.val) {
        wasmBytes = decodeLedgerEntryData(codeEntry.val).contractCode().code();
      }
    }
  } catch (error) {
    if (looksArchivedError(error)) {
      const archivedError = new Error(
        `Contract Wasm (${hashHex}) is archived or unavailable. Restore the contract Wasm ledger entry before invoking.`
      );
      archivedError.code = "WASM_ARCHIVED";
      archivedError.archived = true;
      archivedError.wasmHash = hashHex;
      throw archivedError;
    }
    throw error;
  }

  if (!wasmBytes || wasmBytes.length === 0) {
    const archivedError = new Error(
      `Contract Wasm (${hashHex}) is archived or missing on this network. Restore the contract Wasm ledger entry before invoking.`
    );
    archivedError.code = "WASM_ARCHIVED";
    archivedError.archived = true;
    archivedError.wasmHash = hashHex;
    throw archivedError;
  }

  let spec;
  try {
    spec = StellarSdk.contract.Spec.fromWasm(wasmBytes);
  } catch {
    const noSpecError = new Error(
      "This contract's Wasm does not contain a contractspecv0 spec section."
    );
    noSpecError.code = "NO_CONTRACT_SPEC";
    noSpecError.wasmHash = hashHex;
    throw noSpecError;
  }

  const described = describeContractSpec(spec);
  const entry = {
    wasmHash: hashHex,
    spec,
    ...described,
  };
  if (specCacheByNetworkAndHash.size >= MAX_SPEC_CACHE) {
    specCacheByNetworkAndHash.delete(specCacheByNetworkAndHash.keys().next().value);
  }
  specCacheByNetworkAndHash.set(cacheKey, entry);

  return {
    contractId: trimmed,
    ...entry,
    cached: false,
  };
}

/**
 * Simulate any function declared in a contract's spec using the shared Soroban
 * runner, returning decoded + raw ScVal output, fee/resource breakdown, and
 * authorization entries.
 */
export async function simulateSpecFunction({
  contractId,
  spec,
  fnSchema,
  formValues = {},
  publicKey = null,
  networkContext,
  server = null,
  feeControls = {},
} = {}) {
  const scArgs = encodeFunctionArgs(fnSchema, formValues);
  const runner = createSorobanContractRunner({
    contractId,
    networkPassphrase: networkContext.passphrase,
    rpcUrl: networkContext.rpcUrl,
    networkId: networkContext.id ?? null,
    server,
    feeControls,
  });

  const { transaction, simulation } = await runner.simulateScValCall(fnSchema.name, scArgs, {
    publicKey,
    readOnly: false,
  });

  if (simulation?.error) {
    const decodedError = decodeSpecContractError(
      { ...simulation, phase: "simulate", contractId, functionName: fnSchema.name },
      spec
    );
    const err = new Error(decodedError.message);
    err.decoded = decodedError;
    err.simulation = simulation;
    throw err;
  }

  const readOnly = isReadOnlyCall(simulation, transaction);
  const controls = runner.controlsFor();
  const margined = applyFeeMargins(simulation, {
    inclusionFee: transaction.fee,
    instructionMarginPercent: controls.instructionMarginPercent,
    resourceMarginPercent: controls.resourceMarginPercent,
    readOnly,
    transaction,
  });
  const authEntries = describeSimulationAuthEntries(simulation?.result?.auth);
  const returnInfo = decodeSpecReturnValue(spec, fnSchema.name, simulation?.result?.retval ?? null);

  return {
    contractId,
    functionName: fnSchema.name,
    scArgs,
    readOnly,
    simulation,
    margined,
    authEntries,
    returnInfo,
    restorePreamble: margined.restorePreamble ?? null,
  };
}

/**
 * Sign and submit a state-changing function call using the shared Soroban runner.
 */
export async function invokeSpecFunction({
  contractId,
  spec,
  fnSchema,
  formValues = {},
  publicKey,
  signer,
  networkContext,
  server = null,
  simulationState = null,
  feeControls = {},
} = {}) {
  const scArgs = encodeFunctionArgs(fnSchema, formValues);
  const runner = createSorobanContractRunner({
    contractId,
    networkPassphrase: networkContext.passphrase,
    rpcUrl: networkContext.rpcUrl,
    networkId: networkContext.id ?? null,
    server,
    feeControls,
  });

  try {
    const result = await runner.invokeScValCall(publicKey, fnSchema.name, scArgs, signer, {
      simulation: simulationState
        ? {
            simulation: simulationState.simulation,
            margined: simulationState.margined,
          }
        : undefined,
    });
    const returnInfo = decodeSpecReturnValue(spec, fnSchema.name, result.returnValueScVal);
    return {
      ...result,
      returnInfo,
    };
  } catch (error) {
    const decodedError = decodeSpecContractError(error?.decoded ? error : error, spec);
    if (decodedError.errorName) {
      const namedError = new Error(decodedError.message);
      namedError.decoded = decodedError;
      namedError.cause = error;
      throw namedError;
    }
    throw error;
  }
}
