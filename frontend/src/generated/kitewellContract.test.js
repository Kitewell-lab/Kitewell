import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contract } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";

import { KITEWELL_CONTRACT_SPEC } from "../kitewellClient";
import { CONTRACT_ERROR_TABLES } from "../sorobanErrorDecode";
import { contractInterface, contractSpecEntries } from "./kitewellContract";

/**
 * The generated interface comes from the built Wasm, which the frontend CI
 * jobs do not have. These tests hold it against the Rust source and against
 * the hand-written client spec, so drift shows up without a contract build.
 */

const CONTRACT_SOURCE = readFileSync(
  fileURLToPath(new URL("../../../contracts/kitewell/src/lib.rs", import.meta.url)),
  "utf8"
);

/** `pub fn` names and arities (without `Env`) inside `impl Kitewell`. */
function sourceMethods() {
  const start = CONTRACT_SOURCE.indexOf("#[contractimpl]\nimpl Kitewell {");
  expect(start).toBeGreaterThan(-1);
  const end = CONTRACT_SOURCE.indexOf("\n}\n", start);
  const body = CONTRACT_SOURCE.slice(start, end);
  const methods = new Map();
  for (const [, name, rawArgs] of body.matchAll(/\n {4}pub fn (\w+)\(([\s\S]*?)\)\s*(?:->|\{)/g)) {
    const args = rawArgs
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .filter((part) => !/^_?env:\s*&?Env$/.test(part));
    methods.set(name, args.length);
  }
  return methods;
}

describe("generated Kitewell contract interface", () => {
  it("lists exactly the functions of the contract source with their arity", () => {
    const source = sourceMethods();
    const generated = new Map(
      Object.entries(contractInterface.methods).map(([name, method]) => [name, method.args.length])
    );
    expect([...generated.keys()].sort()).toEqual([...source.keys()].sort());
    for (const [name, arity] of source) {
      expect(generated.get(name), `${name} arity`).toBe(arity);
    }
  });

  it("agrees with every method of the hand-written client spec", () => {
    for (const [name, spec] of Object.entries(KITEWELL_CONTRACT_SPEC.methods)) {
      const generated = contractInterface.methods[name];
      expect(generated, `contract has no ${name}`).toBeDefined();
      expect(generated.args.map((arg) => arg.type), `${name} argument types`).toEqual(spec.args);
      expect(generated.result, `${name} result type`).toBe(spec.result);
    }
  });

  it("has a named message for every contract error code", () => {
    const source = CONTRACT_SOURCE.match(/pub enum Error \{([\s\S]*?)\n\}/)?.[1] || "";
    const variants = Object.fromEntries(
      [...source.matchAll(/^\s*(\w+)\s*=\s*(\d+),/gm)].map(([, name, code]) => [name, Number(code)])
    );
    expect(contractInterface.errors.Error).toEqual(variants);

    for (const [name, code] of Object.entries(contractInterface.errors.Error)) {
      const entry = CONTRACT_ERROR_TABLES.kitewell[code];
      expect(entry, `no message for ${name} (${code})`).toBeDefined();
      expect(entry.name).toBe(name);
      expect(entry.message.trim()).not.toBe("");
    }
    expect(Object.keys(CONTRACT_ERROR_TABLES.kitewell)).toHaveLength(
      Object.keys(contractInterface.errors.Error).length
    );
  });

  it("declares every user-defined type its functions and events refer to", () => {
    const known = new Set([...Object.keys(contractInterface.types), ...Object.keys(contractInterface.errors)]);
    const builtin = /^(?:val|bool|\(\)|u32|i32|u64|i64|u128|i128|u256|i256|bytes|string|symbol|address|muxed_address|timepoint|duration|\d+)$/;
    const names = (type) => type.split(/[^A-Za-z0-9_()]+/).filter((part) => part && !/^(?:Option|Result|Vec|Map|BytesN)$/.test(part));
    const referenced = [
      ...Object.values(contractInterface.methods).flatMap((method) => [...method.args.map((arg) => arg.type), method.result]),
      ...contractInterface.events.flatMap((event) => event.params.map((param) => param.type)),
    ].flatMap(names);
    for (const name of referenced) {
      if (!builtin.test(name)) expect(known.has(name), `undeclared type ${name}`).toBe(true);
    }
  });

  it("ships spec entries the SDK can load for every function", () => {
    const spec = new contract.Spec(contractSpecEntries);
    expect(spec.funcs().map((fn) => fn.name().toString()).sort()).toEqual(
      Object.keys(contractInterface.methods).sort()
    );
  });
});
