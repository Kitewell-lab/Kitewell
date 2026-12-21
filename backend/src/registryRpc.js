import {
  Account, Address, BASE_FEE, Contract, StrKey, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

const SIMULATION_SOURCE = StrKey.encodeEd25519PublicKey(Buffer.alloc(32));
const PAGE_SIZE = 50;
const SNAPSHOT_ATTEMPTS = 5;
const VALID_ADDRESS = /^[GC][A-Z2-7]{55}$/;

function isAddress(address) {
  return typeof address === "string" && VALID_ADDRESS.test(address)
    && (StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address));
}

class SnapshotMoved extends Error {}

function checkLedger(actual, expected) {
  if (!Number.isSafeInteger(actual) || actual < 1) throw new Error("Invalid RPC ledger");
  if (expected != null && actual !== expected) {
    throw new SnapshotMoved("RPC advanced while reading the registry");
  }
}

export function createRegistryRpc({ server, contractId, passphrase }) {
  const contract = new Contract(contractId);
  const filters = [{ type: "contract", contractIds: [contractId] }];

  async function read(method, args, ledger) {
    const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: passphrase,
    }).addOperation(contract.call(method, ...args)).setTimeout(0).build();
    const response = await server.simulateTransaction(tx);
    checkLedger(response.latestLedger, ledger);
    if (!rpc.Api.isSimulationSuccess(response) || !response.result) {
      throw new Error(`Kitewell registry read failed: ${method}`);
    }
    return scValToNative(response.result.retval);
  }

  function builderKey(address) {
    return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: contract.address().toScAddress(),
      key: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("KITEWELL"),
        Address.fromString(address).toScVal(),
      ]),
      durability: xdr.ContractDataDurability.persistent(),
    }));
  }

  async function takeSnapshot() {
    const instance = await server.getLedgerEntries(contract.getFootprint());
    const ledger = instance.latestLedger;
    checkLedger(ledger);
    if (!instance.entries.length) return { ledger, deployed: false, builders: [] };

    const count = await read("builder_count", [], ledger);
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid registry count");

    async function readPage(start) {
      const size = Math.min(PAGE_SIZE, count - start);
      const addresses = await read("list_builders", [
        nativeToScVal(start, { type: "u32" }),
        nativeToScVal(size, { type: "u32" }),
      ], ledger);
      if (!Array.isArray(addresses) || addresses.length !== size || !addresses.every(isAddress)) {
        throw new Error("Registry list does not match its builder count");
      }

      // Read the same persistent entries as get_builder, in one RPC call.
      const keys = addresses.map(builderKey);
      const page = await server.getLedgerEntries(...keys);
      checkLedger(page.latestLedger, ledger);
      const byKey = new Map(page.entries.map(({ key, val }) => [key.toXDR("base64"), val]));
      return addresses.map((address, index) => {
        const name = byKey.get(keys[index].toXDR("base64"))?.contractData().val();
        if (name?.switch() !== xdr.ScValType.scvString()) {
          throw new Error("Registry list includes a missing builder");
        }
        return [address, scValToNative(name)];
      });
    }

    const builders = new Map();
    const concurrentPages = 6;
    for (let start = 0; start < count; start += PAGE_SIZE * concurrentPages) {
      const pages = Array.from({
        length: Math.min(concurrentPages, Math.ceil((count - start) / PAGE_SIZE)),
      }, (_, index) => readPage(start + PAGE_SIZE * index));
      // Wait for all in-flight reads before retrying a moved snapshot.
      const results = await Promise.allSettled(pages);
      for (const result of results) {
        if (result.status === "rejected") throw result.reason;
        for (const [address, name] of result.value) {
          if (builders.has(address)) throw new Error("Registry list includes a duplicate builder");
          builders.set(address, name);
        }
      }
    }
    return { ledger, deployed: true, builders: [...builders] };
  }

  return {
    health: () => server.getHealth(),
    events: ({ nextLedger, cursor, limit }) => server.getEvents({
      filters, limit, ...(cursor ? { cursor } : { startLedger: nextLedger }),
    }),
    async snapshot() {
      for (let attempt = 1; ; attempt++) {
        try {
          return await takeSnapshot();
        } catch (error) {
          if (!(error instanceof SnapshotMoved) || attempt === SNAPSHOT_ATTEMPTS) throw error;
        }
      }
    },
  };
}

export function decodeRegistryEvent(event) {
  if (event.inSuccessfulContractCall === false) return null;
  const [kind, address] = event.topic.map(scValToNative);
  const value = scValToNative(event.value);
  const result = {
    id: event.id, ledger: event.ledger, kind,
    closedAt: event.ledgerClosedAt ?? null, txHash: event.txHash ?? null,
  };
  if (kind === "paused" && typeof value === "boolean") return { ...result, paused: value };
  if (!isAddress(address)) return null;
  if (kind === "register" && Array.isArray(value)
      && typeof value[0] === "string" && typeof value[1] === "boolean") {
    return { ...result, address, name: value[0], isNew: value[1] };
  }
  if (kind === "rename" && typeof value === "string") return { ...result, address, name: value };
  if (kind === "unregister") return { ...result, address };
  return null;
}
