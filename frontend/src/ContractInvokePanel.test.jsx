import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { clearContractSpecCache } from "./contractSpecInvoke.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://kitewell.local/",
});
for (const name of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "Event",
  "KeyboardEvent",
  "localStorage",
]) {
  Object.defineProperty(globalThis, name, {
    value: dom.window[name],
    configurable: true,
    writable: true,
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { renderFlow } = await import("./test-harness/renderFlow.jsx");
const { default: ContractInvokePanel } = await import("./ContractInvokePanel.jsx");

const { xdr } = StellarSdk;
const PASSPHRASE = StellarSdk.Networks.TESTNET;
const NETWORK_CTX = {
  id: "TESTNET",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: PASSPHRASE,
};
const CONTRACT_ID = StellarSdk.StrKey.encodeContract(Buffer.alloc(32, 9));
const ACCOUNT = StellarSdk.Keypair.random();
const WASM_HASH = Buffer.alloc(32, 0x44);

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

function buildWasmWithSpec(entries) {
  const header = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  const payload = Buffer.concat(entries.map((entry) => entry.toXDR("raw")));
  const name = Buffer.from("contractspecv0", "utf8");
  const sectionBody = Buffer.concat([leb128(name.length), name, payload]);
  const section = Buffer.concat([Buffer.from([0x00]), leb128(sectionBody.length), sectionBody]);
  return Buffer.concat([header, section]);
}

function makeInstanceEntry() {
  const ledgerEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: new xdr.ExtensionPoint(0),
      contract: StellarSdk.Address.fromString(CONTRACT_ID).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(WASM_HASH),
          storage: [],
        })
      ),
    })
  );
  return { val: ledgerEntry.toXDR("base64"), liveUntilLedgerSeq: 999_999 };
}

function sampleSpecEntries() {
  return [
    xdr.ScSpecEntry.scSpecEntryUdtErrorEnumV0(
      new xdr.ScSpecUdtErrorEnumV0({
        doc: "",
        lib: "",
        name: "Error",
        cases: [
          new xdr.ScSpecUdtErrorEnumCaseV0({
            doc: "Name must not be empty.",
            name: "EmptyName",
            value: 1,
          }),
        ],
      })
    ),
    xdr.ScSpecEntry.scSpecEntryFunctionV0(
      new xdr.ScSpecFunctionV0({
        doc: "Return the lab title.",
        name: "lab_name",
        inputs: [],
        outputs: [xdr.ScSpecTypeDef.scSpecTypeString()],
      })
    ),
    xdr.ScSpecEntry.scSpecEntryFunctionV0(
      new xdr.ScSpecFunctionV0({
        doc: "Register a builder with a large counter.",
        name: "register",
        inputs: [
          new xdr.ScSpecFunctionInputV0({
            doc: "",
            name: "caller",
            type: xdr.ScSpecTypeDef.scSpecTypeAddress(),
          }),
          new xdr.ScSpecFunctionInputV0({
            doc: "",
            name: "name",
            type: xdr.ScSpecTypeDef.scSpecTypeString(),
          }),
          new xdr.ScSpecFunctionInputV0({
            doc: "",
            name: "nonce",
            type: xdr.ScSpecTypeDef.scSpecTypeU128(),
          }),
        ],
        outputs: [],
      })
    ),
  ];
}

let view = null;
beforeEach(() => {
  clearContractSpecCache();
});
afterEach(() => {
  view?.unmount();
  view = null;
});

describe("ContractInvokePanel DOM flow", () => {
  it("loads spec, simulates zero-arg read, simulates and invokes state-changing call, names spec errors, and records session history", async () => {
    const wasm = buildWasmWithSpec(sampleSpecEntries());
    const txHash = "cd".repeat(32);
    const authEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: StellarSdk.Address.fromString(CONTRACT_ID).toScAddress(),
            functionName: "register",
            args: [],
          })
        ),
        subInvocations: [],
      }),
    });

    let simCall = 0;
    const rpcServer = {
      getLedgerEntries: vi.fn(async () => ({ entries: [makeInstanceEntry()] })),
      getContractWasmByHash: vi.fn(async () => wasm),
      getAccount: vi.fn(async () => new StellarSdk.Account(ACCOUNT.publicKey(), "10")),
      getLatestLedger: vi.fn(async () => ({ sequence: 500 })),
      prepareTransaction: vi.fn(async (tx) => tx),
      sendTransaction: vi.fn(async () => ({ hash: txHash, status: "PENDING" })),
      getTransaction: vi.fn(async () => ({
        status: "SUCCESS",
        returnValue: xdr.ScVal.scvVoid(),
        feeCharged: "5200",
      })),
      simulateTransaction: vi.fn(async () => {
        simCall += 1;
        if (simCall === 1) {
          return {
            latestLedger: 500,
            minResourceFee: "1000",
            result: { retval: xdr.ScVal.scvString("Kitewell Testnet Lab"), auth: [] },
            transactionData: new StellarSdk.SorobanDataBuilder().setResources(800, 50, 0),
          };
        }
        if (simCall === 2) {
          return { error: "HostError: Error(Contract, #1)" };
        }
        return {
          latestLedger: 500,
          minResourceFee: "4500",
          result: { retval: xdr.ScVal.scvVoid(), auth: [authEntry] },
          transactionData: new StellarSdk.SorobanDataBuilder().setResources(42000, 128, 64),
        };
      }),
    };

    view = renderFlow(ContractInvokePanel, {
      initialContractId: CONTRACT_ID,
      publicKey: ACCOUNT.publicKey(),
      networkId: "TESTNET",
      networkContext: NETWORK_CTX,
      rpcServer,
      signer: async (unsignedXdr) => {
        const tx = new StellarSdk.Transaction(unsignedXdr, PASSPHRASE);
        tx.sign(ACCOUNT);
        return tx;
      },
    });

    await view.click("Load contract spec");
    await vi.waitFor(() => expect(view.host.textContent).toContain("This function takes no arguments."));

    // Simulate zero-arg read-only lab_name
    await view.click("Simulate");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Kitewell Testnet Lab"));
    expect(view.host.textContent).toContain("scvString");
    expect(view.host.textContent).toContain("Read-only");

    // Switch to register, test named spec error enum, then successful state-changing simulation & invoke
    await view.select("Function", "register");
    await view.click("Use connected");
    await view.type("nonce", "340282366920938463463374607431768211455");

    // First simulate returns Error(Contract, #1) -> EmptyName
    await view.click("Simulate");
    await vi.waitFor(() => expect(view.host.textContent).toContain("EmptyName (Error #1)"));

    // Fill name and re-simulate -> shows fees, resources, auth entries, and Sign & submit button
    await view.type("name", "Ada");
    await view.click("Simulate");
    await vi.waitFor(() => expect(view.host.textContent).toContain("State-changing"));
    expect(view.host.textContent).toContain("Source account");
    expect(view.host.textContent).toContain("Simulation cost");

    await view.click("Sign & submit with Freighter");
    await vi.waitFor(() => expect(view.host.textContent).toContain(txHash));
    expect(view.host.textContent).toContain("5200 stroops");

    // Session call history records calls and can be cleared
    expect(view.host.textContent).toContain("Session call history");
    await view.click("Clear session history");
    expect(view.host.textContent).toContain("No contract calls in this session yet.");
  });

  it("shows restore guidance when contract instance is archived", async () => {
    const rpcServer = {
      getLedgerEntries: vi.fn(async () => ({ entries: [] })),
    };

    view = renderFlow(ContractInvokePanel, {
      initialContractId: CONTRACT_ID,
      publicKey: ACCOUNT.publicKey(),
      networkId: "TESTNET",
      networkContext: NETWORK_CTX,
      rpcServer,
    });

    await view.click("Load contract spec");
    await vi.waitFor(() => expect(view.host.textContent).toContain("archived"));
    expect(view.button("Restore contract footprint")).toBeTruthy();
  });
});
