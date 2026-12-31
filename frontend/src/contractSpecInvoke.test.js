import { beforeEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import {
  clearContractSpecCache,
  decodeSpecContractError,
  decodeSpecReturnValue,
  defaultFormValuesForFunction,
  describeContractSpec,
  describeSimulationAuthEntries,
  encodeFormValueToScVal,
  encodeFunctionArgs,
  formatScValText,
  formatTypeLabel,
  invokeSpecFunction,
  loadContractSpecById,
  simulateSpecFunction,
} from "./contractSpecInvoke.js";

const { xdr, contract } = StellarSdk;
const PASSPHRASE = StellarSdk.Networks.TESTNET;
const NETWORK_CTX = {
  id: "TESTNET",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: PASSPHRASE,
};
const CONTRACT_ID = StellarSdk.StrKey.encodeContract(Buffer.alloc(32, 7));
const ACCOUNT = StellarSdk.Keypair.random();
const WASM_HASH = Buffer.alloc(32, 0x22);

/** Encode an unsigned LEB128 integer for building minimal valid Wasm custom sections. */
function leb128(value) {
  const out = [];
  let n = value;
  do {
    let byte = n & 0x7f;
    n >>= 7;
    if (n !== 0) byte |= 0x80;
    out.push(byte);
  } while (n !== 0);
  return Buffer.from(out);
}

/** Build a valid Wasm binary containing an optional `contractspecv0` custom section. */
function buildWasmWithSpec(entries = null) {
  const header = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  if (!entries) return header;
  const payload = Buffer.concat(entries.map((entry) => entry.toXDR("raw")));
  const name = Buffer.from("contractspecv0", "utf8");
  const sectionBody = Buffer.concat([leb128(name.length), name, payload]);
  const section = Buffer.concat([Buffer.from([0x00]), leb128(sectionBody.length), sectionBody]);
  return Buffer.concat([header, section]);
}

function makeInstanceEntry(wasmHash = WASM_HASH) {
  const ledgerEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: new xdr.ExtensionPoint(0),
      contract: StellarSdk.Address.fromString(CONTRACT_ID).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(wasmHash),
          storage: [],
        })
      ),
    })
  );
  return { val: ledgerEntry.toXDR("base64"), liveUntilLedgerSeq: 999_999 };
}

function fnSpec(name, inputs = [], outputs = [], doc = "") {
  return xdr.ScSpecEntry.scSpecEntryFunctionV0(
    new xdr.ScSpecFunctionV0({
      doc,
      name,
      inputs: inputs.map(
        ([argName, type]) =>
          new xdr.ScSpecFunctionInputV0({ doc: "", name: argName, type })
      ),
      outputs,
    })
  );
}

function errorEnumSpec(name, cases) {
  return xdr.ScSpecEntry.scSpecEntryUdtErrorEnumV0(
    new xdr.ScSpecUdtErrorEnumV0({
      doc: "",
      lib: "",
      name,
      cases: cases.map(
        ([caseName, value, doc = ""]) =>
          new xdr.ScSpecUdtErrorEnumCaseV0({ doc, name: caseName, value })
      ),
    })
  );
}

/** Spec fixtures mirroring the four workspace contracts. */
function kitewellSpecEntries() {
  return [
    xdr.ScSpecEntry.scSpecEntryUdtUnionV0(
      new xdr.ScSpecUdtUnionV0({
        doc: "",
        lib: "",
        name: "Role",
        cases: [
          xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
            new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "Admin" })
          ),
          xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
            new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "Moderator" })
          ),
        ],
      })
    ),
    errorEnumSpec("Error", [
      ["EmptyName", 1, "Builder name cannot be empty."],
      ["NotAdmin", 3, "Only the admin can call this."],
    ]),
    fnSpec("lab_name", [], [xdr.ScSpecTypeDef.scSpecTypeString()]),
    fnSpec("builder_count", [], [xdr.ScSpecTypeDef.scSpecTypeU32()]),
    fnSpec(
      "get_builder",
      [["who", xdr.ScSpecTypeDef.scSpecTypeAddress()]],
      [
        xdr.ScSpecTypeDef.scSpecTypeOption(
          new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeString() })
        ),
      ]
    ),
    fnSpec(
      "register",
      [
        ["caller", xdr.ScSpecTypeDef.scSpecTypeAddress()],
        ["name", xdr.ScSpecTypeDef.scSpecTypeString()],
      ],
      []
    ),
    fnSpec(
      "has_role",
      [
        ["who", xdr.ScSpecTypeDef.scSpecTypeAddress()],
        ["role", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Role" }))],
      ],
      [xdr.ScSpecTypeDef.scSpecTypeBool()]
    ),
  ];
}

function commitRevealSpecEntries() {
  return [
    xdr.ScSpecEntry.scSpecEntryUdtUnionV0(
      new xdr.ScSpecUdtUnionV0({
        doc: "",
        lib: "",
        name: "CommitStatus",
        cases: [
          xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
            new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "Committed" })
          ),
          xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
            new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "Revealed" })
          ),
        ],
      })
    ),
    xdr.ScSpecEntry.scSpecEntryUdtStructV0(
      new xdr.ScSpecUdtStructV0({
        doc: "",
        lib: "",
        name: "CommitRecord",
        fields: [
          new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "commitment", type: xdr.ScSpecTypeDef.scSpecTypeBytes() }),
          new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "committer", type: xdr.ScSpecTypeDef.scSpecTypeAddress() }),
          new xdr.ScSpecUdtStructFieldV0({
            doc: "",
            name: "status",
            type: xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "CommitStatus" })),
          }),
        ],
      })
    ),
    errorEnumSpec("Error", [
      ["InvalidHashLength", 1, "Commitment must be 32 bytes."],
      ["AlreadyCommitted", 2, "Slot already committed."],
      ["HashMismatch", 4, "Pre-image does not match commitment."],
    ]),
    fnSpec(
      "commit",
      [
        ["committer", xdr.ScSpecTypeDef.scSpecTypeAddress()],
        ["id", xdr.ScSpecTypeDef.scSpecTypeBytes()],
        ["commitment", xdr.ScSpecTypeDef.scSpecTypeBytes()],
      ],
      []
    ),
    fnSpec(
      "has_commitment",
      [
        ["committer", xdr.ScSpecTypeDef.scSpecTypeAddress()],
        ["id", xdr.ScSpecTypeDef.scSpecTypeBytes()],
      ],
      [xdr.ScSpecTypeDef.scSpecTypeBool()]
    ),
  ];
}

function nameLengthGuardSpecEntries() {
  return [
    fnSpec(
      "validate_name",
      [["name", xdr.ScSpecTypeDef.scSpecTypeString()]],
      [xdr.ScSpecTypeDef.scSpecTypeBool()]
    ),
  ];
}

function registerOnceGuardSpecEntries() {
  return [
    fnSpec(
      "register",
      [["caller", xdr.ScSpecTypeDef.scSpecTypeAddress()]],
      [xdr.ScSpecTypeDef.scSpecTypeBool()]
    ),
    fnSpec(
      "registered_at",
      [["caller", xdr.ScSpecTypeDef.scSpecTypeAddress()]],
      [
        xdr.ScSpecTypeDef.scSpecTypeOption(
          new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeU64() })
        ),
      ]
    ),
  ];
}

beforeEach(() => {
  clearContractSpecCache();
});

describe("loadContractSpecById caching and edge cases", () => {
  it("loads Wasm through ledger entries, parses spec, and caches per network and Wasm hash", async () => {
    const wasm = buildWasmWithSpec(kitewellSpecEntries());
    const rpc = {
      getLedgerEntries: vi.fn(async () => ({ entries: [makeInstanceEntry()] })),
      getContractWasmByHash: vi.fn(async () => wasm),
    };

    const first = await loadContractSpecById(rpc, CONTRACT_ID, NETWORK_CTX);
    expect(first.cached).toBe(false);
    expect(first.functions.map((f) => f.name)).toContain("lab_name");
    expect(first.errors[1]).toMatchObject({ name: "EmptyName", code: 1 });
    expect(rpc.getContractWasmByHash).toHaveBeenCalledTimes(1);

    const second = await loadContractSpecById(rpc, CONTRACT_ID, NETWORK_CTX);
    expect(second.cached).toBe(true);
    expect(rpc.getContractWasmByHash).toHaveBeenCalledTimes(1);

    // Different network must not reuse Testnet cache entry.
    const futurenet = await loadContractSpecById(rpc, CONTRACT_ID, {
      id: "FUTURENET",
      rpcUrl: "https://rpc-futurenet.stellar.org",
      passphrase: StellarSdk.Networks.FUTURENET,
    });
    expect(futurenet.cached).toBe(false);
    expect(rpc.getContractWasmByHash).toHaveBeenCalledTimes(2);
  });

  it("reports archived instance, archived Wasm, and missing spec section clearly", async () => {
    const archivedInstanceRpc = {
      getLedgerEntries: vi.fn(async () => ({ entries: [] })),
    };
    await expect(
      loadContractSpecById(archivedInstanceRpc, CONTRACT_ID, NETWORK_CTX)
    ).rejects.toMatchObject({ code: "INSTANCE_ARCHIVED", archived: true });

    const archivedWasmRpc = {
      getLedgerEntries: vi.fn(async () => ({ entries: [makeInstanceEntry()] })),
      getContractWasmByHash: vi.fn(async () => {
        throw new Error("Wasm entry archived");
      }),
    };
    await expect(
      loadContractSpecById(archivedWasmRpc, CONTRACT_ID, NETWORK_CTX)
    ).rejects.toMatchObject({ code: "WASM_ARCHIVED", archived: true });

    const noSpecRpc = {
      getLedgerEntries: vi.fn(async () => ({ entries: [makeInstanceEntry(Buffer.alloc(32, 0x33))] })),
      getContractWasmByHash: vi.fn(async () => buildWasmWithSpec(null)),
    };
    await expect(
      loadContractSpecById(noSpecRpc, CONTRACT_ID, NETWORK_CTX)
    ).rejects.toMatchObject({ code: "NO_CONTRACT_SPEC" });
  });
});

describe("type schema encoding for all Soroban types, large ints, recursion, and 4 workspace contracts", () => {
  it("encodes every primitive, large integer without precision loss, composite, and UDT type", () => {
    const entries = [
      xdr.ScSpecEntry.scSpecEntryUdtEnumV0(
        new xdr.ScSpecUdtEnumV0({
          doc: "",
          lib: "",
          name: "Tier",
          cases: [
            new xdr.ScSpecUdtEnumCaseV0({ doc: "", name: "Basic", value: 1 }),
            new xdr.ScSpecUdtEnumCaseV0({ doc: "", name: "Pro", value: 2 }),
          ],
        })
      ),
      xdr.ScSpecEntry.scSpecEntryUdtUnionV0(
        new xdr.ScSpecUdtUnionV0({
          doc: "",
          lib: "",
          name: "Action",
          cases: [
            xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
              new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "Pause" })
            ),
            xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseTupleV0(
              new xdr.ScSpecUdtUnionCaseTupleV0({
                doc: "",
                name: "Limit",
                type: [xdr.ScSpecTypeDef.scSpecTypeU128()],
              })
            ),
          ],
        })
      ),
      xdr.ScSpecEntry.scSpecEntryUdtStructV0(
        new xdr.ScSpecUdtStructV0({
          doc: "",
          lib: "",
          name: "Config",
          fields: [
            new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "zebra", type: xdr.ScSpecTypeDef.scSpecTypeBool() }),
            new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "alpha", type: xdr.ScSpecTypeDef.scSpecTypeU32() }),
          ],
        })
      ),
      xdr.ScSpecEntry.scSpecEntryUdtStructV0(
        new xdr.ScSpecUdtStructV0({
          doc: "",
          lib: "",
          name: "TupleRec",
          fields: [
            new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "0", type: xdr.ScSpecTypeDef.scSpecTypeSymbol() }),
            new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "1", type: xdr.ScSpecTypeDef.scSpecTypeI32() }),
          ],
        })
      ),
      fnSpec("all_types", [
        ["a_u32", xdr.ScSpecTypeDef.scSpecTypeU32()],
        ["a_i32", xdr.ScSpecTypeDef.scSpecTypeI32()],
        ["a_u64", xdr.ScSpecTypeDef.scSpecTypeU64()],
        ["a_i64", xdr.ScSpecTypeDef.scSpecTypeI64()],
        ["a_tp", xdr.ScSpecTypeDef.scSpecTypeTimepoint()],
        ["a_dur", xdr.ScSpecTypeDef.scSpecTypeDuration()],
        ["a_u128", xdr.ScSpecTypeDef.scSpecTypeU128()],
        ["a_i128", xdr.ScSpecTypeDef.scSpecTypeI128()],
        ["a_u256", xdr.ScSpecTypeDef.scSpecTypeU256()],
        ["a_i256", xdr.ScSpecTypeDef.scSpecTypeI256()],
        ["a_bool", xdr.ScSpecTypeDef.scSpecTypeBool()],
        ["a_str", xdr.ScSpecTypeDef.scSpecTypeString()],
        ["a_sym", xdr.ScSpecTypeDef.scSpecTypeSymbol()],
        ["a_bytes", xdr.ScSpecTypeDef.scSpecTypeBytes()],
        ["a_bytes4", xdr.ScSpecTypeDef.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 4 }))],
        ["a_addr", xdr.ScSpecTypeDef.scSpecTypeAddress()],
        ["a_opt_some", xdr.ScSpecTypeDef.scSpecTypeOption(new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeString() }))],
        ["a_opt_none", xdr.ScSpecTypeDef.scSpecTypeOption(new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeString() }))],
        ["a_vec", xdr.ScSpecTypeDef.scSpecTypeVec(new xdr.ScSpecTypeVec({ elementType: xdr.ScSpecTypeDef.scSpecTypeU32() }))],
        ["a_map", xdr.ScSpecTypeDef.scSpecTypeMap(new xdr.ScSpecTypeMap({ keyType: xdr.ScSpecTypeDef.scSpecTypeSymbol(), valueType: xdr.ScSpecTypeDef.scSpecTypeU64() }))],
        ["a_tuple", xdr.ScSpecTypeDef.scSpecTypeTuple(new xdr.ScSpecTypeTuple({ valueTypes: [xdr.ScSpecTypeDef.scSpecTypeBool(), xdr.ScSpecTypeDef.scSpecTypeString()] }))],
        ["a_struct", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Config" }))],
        ["a_tstruct", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "TupleRec" }))],
        ["a_enum", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Tier" }))],
        ["a_union", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Action" }))],
      ]),
    ];

    const spec = new contract.Spec(entries);
    const described = describeContractSpec(spec);
    const fn = described.functions[0];
    const defaults = defaultFormValuesForFunction(fn);
    expect(defaults.a_enum).toBe("1");

    const hugeU256 = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    const hugeI128 = "-170141183460469231731687303715884105728";
    const hugeU128 = "340282366920938463463374607431768211455";

    const scArgs = encodeFunctionArgs(fn, {
      a_u32: "42",
      a_i32: "-17",
      a_u64: "18446744073709551615",
      a_i64: "-9223372036854775808",
      a_tp: "1700000000",
      a_dur: "3600",
      a_u128: hugeU128,
      a_i128: hugeI128,
      a_u256: hugeU256,
      a_i256: "-57896044618658097711785492504343953926634992332820282019728792003956564819968",
      a_bool: true,
      a_str: "hello",
      a_sym: "kitewell",
      a_bytes: "0xdeadbeef",
      a_bytes4: "01020304",
      a_addr: ACCOUNT.publicKey(),
      a_opt_some: { present: true, value: "present" },
      a_opt_none: { present: false, value: "" },
      a_vec: ["1", "2"],
      a_map: [{ key: "k", value: "999" }],
      a_tuple: [false, "pair"],
      a_struct: { zebra: true, alpha: "7" },
      a_tstruct: ["sym", "-5"],
      a_enum: "2",
      a_union: { tag: "Limit", values: [hugeU128] },
    });

    expect(scArgs).toHaveLength(25);
    expect(StellarSdk.scValToNative(scArgs[6]).toString()).toBe(hugeU128);
    expect(StellarSdk.scValToNative(scArgs[7]).toString()).toBe(hugeI128);
    expect(StellarSdk.scValToNative(scArgs[8]).toString()).toBe(hugeU256);
    expect(scArgs[17].switch().name).toBe("scvVoid");
    // Struct map keys must be lexicographically sorted (alpha before zebra).
    const structMap = scArgs[21].map();
    expect(structMap[0].key().sym().toString()).toBe("alpha");
    expect(structMap[1].key().sym().toString()).toBe("zebra");

    // BytesN wrong length must throw.
    const bytes4Schema = fn.inputs[14].type;
    expect(formatTypeLabel(bytes4Schema)).toBe("BytesN<4>");
    expect(() => encodeFormValueToScVal(bytes4Schema, "aabb", "a_bytes4")).toThrow(/4 bytes/);
  });

  it("handles recursive UDTs safely without stack overflow", () => {
    const recursiveEntries = [
      xdr.ScSpecEntry.scSpecEntryUdtStructV0(
        new xdr.ScSpecUdtStructV0({
          doc: "",
          lib: "",
          name: "Node",
          fields: [
            new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "val", type: xdr.ScSpecTypeDef.scSpecTypeU32() }),
            new xdr.ScSpecUdtStructFieldV0({
              doc: "",
              name: "next",
              type: xdr.ScSpecTypeDef.scSpecTypeOption(
                new xdr.ScSpecTypeOption({
                  valueType: xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Node" })),
                })
              ),
            }),
          ],
        })
      ),
      fnSpec("walk", [["root", xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Node" }))]]),
    ];

    const described = describeContractSpec(new contract.Spec(recursiveEntries));
    const nextSchema = described.functions[0].inputs[0].type.fields[1].type.valueType;
    expect(nextSchema).toMatchObject({ kind: "rawXdr", label: "Node", reason: "recursive" });
  });

  it("parses specs for all four workspace contracts cleanly", () => {
    const specs = [
      { name: "kitewell", entries: kitewellSpecEntries(), expectFn: "lab_name" },
      { name: "byte32_commit_reveal", entries: commitRevealSpecEntries(), expectFn: "has_commitment" },
      { name: "name_length_guard", entries: nameLengthGuardSpecEntries(), expectFn: "validate_name" },
      { name: "register_once_guard", entries: registerOnceGuardSpecEntries(), expectFn: "registered_at" },
    ];
    for (const item of specs) {
      const parsed = describeContractSpec(new contract.Spec(item.entries));
      expect(parsed.functions.some((f) => f.name === item.expectFn), item.name).toBe(true);
    }
  });
});

describe("simulateSpecFunction, invokeSpecFunction, and spec error decoding", () => {
  it("simulates read-only calls, decodes void returns, names spec error enums, and invokes state-changing calls", async () => {
    const crSpec = new contract.Spec(commitRevealSpecEntries());
    const crDescribed = describeContractSpec(crSpec);
    const hasCommitFn = crDescribed.functions.find((f) => f.name === "has_commitment");
    const commitFn = crDescribed.functions.find((f) => f.name === "commit");

    // Read-only simulation (has_commitment)
    const readRpc = {
      simulateTransaction: vi.fn(async () => ({
        latestLedger: 500,
        minResourceFee: "1200",
        result: { retval: xdr.ScVal.scvBool(true), auth: [] },
        transactionData: new StellarSdk.SorobanDataBuilder().setResources(1000, 100, 0),
      })),
    };
    const readSim = await simulateSpecFunction({
      contractId: CONTRACT_ID,
      spec: crSpec,
      fnSchema: hasCommitFn,
      formValues: { committer: ACCOUNT.publicKey(), id: "0x0102" },
      publicKey: ACCOUNT.publicKey(),
      networkContext: NETWORK_CTX,
      server: readRpc,
    });
    expect(readSim.readOnly).toBe(true);
    expect(readSim.returnInfo.decoded).toBe(true);
    expect(readSim.returnInfo.rawScVal.summary).toContain("scvBool");

    // Contract error enum naming (AlreadyCommitted = Error #2)
    const errRpc = {
      simulateTransaction: vi.fn(async () => ({
        error: "HostError: Error(Contract, #2)",
      })),
    };
    await expect(
      simulateSpecFunction({
        contractId: CONTRACT_ID,
        spec: crSpec,
        fnSchema: commitFn,
        formValues: { committer: ACCOUNT.publicKey(), id: "01", commitment: "aa".repeat(32) },
        publicKey: ACCOUNT.publicKey(),
        networkContext: NETWORK_CTX,
        server: errRpc,
      })
    ).rejects.toThrow("AlreadyCommitted (Error #2): Slot already committed.");

    expect(decodeSpecContractError("HostError: Error(Contract, #4)", crSpec)).toMatchObject({
      code: 4,
      errorName: "HashMismatch",
    });

    // Void return decoding
    const voidDecoded = decodeSpecReturnValue(crSpec, "commit", xdr.ScVal.scvVoid());
    expect(voidDecoded.isVoid).toBe(true);
    expect(voidDecoded.display).toContain("void");
    expect(formatScValText(null).type).toBe("scvVoid");

    // State-changing simulation with authorization entry + signed invoke
    const authEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: StellarSdk.Address.fromString(CONTRACT_ID).toScAddress(),
            functionName: "commit",
            args: [],
          })
        ),
        subInvocations: [],
      }),
    });
    const parsedAuth = describeSimulationAuthEntries([authEntry]);
    expect(parsedAuth[0]).toMatchObject({
      credentialsType: "sorobanCredentialsSourceAccount",
      address: "Source account",
      contractId: CONTRACT_ID,
      functionName: "commit",
    });

    const writeSimulation = {
      latestLedger: 510,
      minResourceFee: "5000",
      result: { retval: xdr.ScVal.scvVoid(), auth: [authEntry] },
      transactionData: new StellarSdk.SorobanDataBuilder().setResources(50000, 200, 128),
    };
    const txHash = "f0".repeat(32);
    const writeRpc = {
      getAccount: vi.fn(async () => new StellarSdk.Account(ACCOUNT.publicKey(), "10")),
      getLatestLedger: vi.fn(async () => ({ sequence: 511 })),
      simulateTransaction: vi.fn(async () => writeSimulation),
      prepareTransaction: vi.fn(async (tx) => tx),
      sendTransaction: vi.fn(async () => ({ hash: txHash, status: "PENDING" })),
      getTransaction: vi.fn(async () => ({
        status: "SUCCESS",
        returnValue: xdr.ScVal.scvVoid(),
        feeCharged: "5100",
      })),
    };

    const writeSim = await simulateSpecFunction({
      contractId: CONTRACT_ID,
      spec: crSpec,
      fnSchema: commitFn,
      formValues: { committer: ACCOUNT.publicKey(), id: "01", commitment: "aa".repeat(32) },
      publicKey: ACCOUNT.publicKey(),
      networkContext: NETWORK_CTX,
      server: writeRpc,
    });
    expect(writeSim.readOnly).toBe(false);
    expect(writeSim.authEntries).toHaveLength(1);
    expect(writeSim.margined.resourceFee).toBeTruthy();

    const invokeRes = await invokeSpecFunction({
      contractId: CONTRACT_ID,
      spec: crSpec,
      fnSchema: commitFn,
      formValues: { committer: ACCOUNT.publicKey(), id: "01", commitment: "aa".repeat(32) },
      publicKey: ACCOUNT.publicKey(),
      signer: async (unsignedXdr) => {
        const tx = new StellarSdk.Transaction(unsignedXdr, PASSPHRASE);
        tx.sign(ACCOUNT);
        return tx;
      },
      networkContext: NETWORK_CTX,
      server: writeRpc,
      simulationState: writeSim,
    });
    expect(invokeRes.hash).toBe(txHash);
    expect(invokeRes.confirmed).toBe(true);
    expect(invokeRes.chargedFee).toBe("5100");
    expect(invokeRes.returnInfo.isVoid).toBe(true);
  });
});
