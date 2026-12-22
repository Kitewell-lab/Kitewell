import * as StellarSdk from "@stellar/stellar-sdk";

import { contractInterface, contractSpecEntries } from "./generated/kitewellContract.js";

const binding = new StellarSdk.contract.Spec(contractSpecEntries);
export const KITEWELL_CONTRACT_SPEC = Object.freeze(contractInterface);

/** Public Stellar RPC endpoint for Soroban reads + invokes. */
export const SOROBAN_RPC_URL = "https://soroban-testnet.stellar.org";

/** Read-only invokes need a funded-looking source; the zero address works. */
export const ZERO_ADDRESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const POLL_ATTEMPTS = 15;
const POLL_INTERVAL_MS = 2000;

const ERROR_TEXT = Object.freeze({
  EmptyName: "Enter a builder name to register.",
  AlreadyInit: "This contract has already been initialised.",
  NotAdmin: "Only the lab admin can do that. The transaction was not submitted.",
  Paused: "Registration is paused by the lab admin. Unpause it to register.",
  NoPendingAdmin: "There is no pending admin to accept.",
  NotRegistered: "This builder is not registered, so there is nothing to remove.",
});

export const CONTRACT_ERROR_MESSAGES = Object.freeze(Object.fromEntries(
  Object.entries(contractInterface.errors).map(([name, code]) => {
    if (!Object.hasOwn(ERROR_TEXT, name)) throw new Error(`Missing message for contract error ${name}`);
    return [code, ERROR_TEXT[name]];
  }),
));

/**
 * Turn a Soroban host error into a user-facing sentence.
 *
 * Simulation and submission both report contract errors as
 * `Error(Contract, #N)`; unknown errors keep their original message so a real
 * failure is never hidden.
 */
export function describeContractError(error) {
  const message = error?.message || String(error ?? "");
  const match = message.match(/Error\(Contract,\s*#(\d+)\)/i);
  if (match) {
    const mapped = CONTRACT_ERROR_MESSAGES[Number(match[1])];
    if (mapped) return mapped;
  }
  return message || "Contract invoke failed.";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function encodeKitewellArgs(method, args) {
  const inputs = binding.getFunc(method).inputs();
  if (inputs.length !== args.length) {
    throw new Error(`${method} expects ${inputs.length} arguments, received ${args.length}.`);
  }
  return binding.funcArgsToScVals(method, Object.fromEntries(
    inputs.map((input, index) => [input.name().toString(), args[index]]),
  ));
}

export function decodeKitewellResult(method, scVal) {
  const spec = KITEWELL_CONTRACT_SPEC.methods[method];
  if (!spec) throw new Error(`Unknown Kitewell contract method: ${method}`);
  if (!scVal) {
    if (spec.result === "u32") return 0;
    if (spec.result === "bool") return false;
    return null;
  }
  // Earlier mock ledgers and callers used a zero/one-element vector for Option.
  const encoded = spec.result?.option && scVal.switch().name === "scvVec"
    ? scVal.vec()?.[0] ?? StellarSdk.xdr.ScVal.scvVoid()
    : scVal;
  const value = binding.funcResToNative(method, encoded);
  if (spec.result?.result) return value.unwrap() ?? null;
  return value ?? null;
}

function assertContractId(contractId) {
  if (!StellarSdk.StrKey.isValidContract(contractId)) {
    throw new Error("Contract ID must be a valid Soroban contract strkey (C…).");
  }
}

/**
 * Create a spec-driven client for one deployed Kitewell contract.
 *
 * @param {object} options
 * @param {string} options.contractId Deployed contract id (C…).
 * @param {string} [options.networkPassphrase] Passphrase used to build and
 *   submit invokes; defaults to Testnet.
 * @param {string} [options.rpcUrl] Soroban RPC URL.
 * @param {object} [options.server] Injected Soroban RPC server (tests).
 */
export function createKitewellClient({
  contractId,
  networkPassphrase = StellarSdk.Networks.TESTNET,
  rpcUrl = SOROBAN_RPC_URL,
  server,
} = {}) {
  assertContractId(contractId);

  const contract = new StellarSdk.Contract(contractId);
  const endpoint = new URL(rpcUrl);
  const allowHttp = endpoint.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const rpc = server || new StellarSdk.rpc.Server(rpcUrl, { allowHttp });

  function buildTransaction(method, args, sourceAccount, timeout = 60) {
    const scArgs = encodeKitewellArgs(method, args);

    return new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase,
    })
      .addOperation(contract.call(method, ...scArgs))
      .setTimeout(timeout)
      .build();
  }

  async function read(method, values = []) {
    const spec = KITEWELL_CONTRACT_SPEC.methods[method];
    if (!spec || !spec.read) {
      throw new Error(`Unknown Kitewell read method: ${method}`);
    }

    const source = new StellarSdk.Account(ZERO_ADDRESS, "0");
    const transaction = buildTransaction(method, values, source, 30);
    const simulation = await rpc.simulateTransaction(transaction);

    if (simulation.error) {
      throw new Error(`${method}() simulation failed: ${simulation.error}`);
    }

    return decodeKitewellResult(method, simulation.result?.retval ?? null);
  }

  /**
   * Sign and submit a state-changing invoke.
   *
   * @param {string} publicKey Source account that signs.
   * @param {string} method Contract method.
   * @param {unknown[]} args Arguments matching `KITEWELL_CONTRACT_SPEC`.
   * @param {(xdr: string) => Promise<object>} signer Returns a signed
   *   `StellarSdk.Transaction` for the prepared XDR.
   * @returns {Promise<{ hash: string, returnValue: unknown, confirmed: boolean }>}
   */
  async function invoke(publicKey, method, args, signer) {
    const spec = KITEWELL_CONTRACT_SPEC.methods[method];
    if (!spec || spec.read) {
      throw new Error(`Unknown Kitewell invoke method: ${method}`);
    }
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(publicKey)) {
      throw new Error("Connect a valid Freighter address first.");
    }

    const sourceAccount = await rpc.getAccount(publicKey);
    const transaction = buildTransaction(method, args, sourceAccount);

    // Simulation fills in auth entries + resource fees for the invoke, and
    // surfaces contract errors (paused, NotAdmin, …) before a signature.
    let prepared;
    try {
      prepared = await rpc.prepareTransaction(transaction);
    } catch (err) {
      throw new Error(describeContractError(err), { cause: err });
    }

    const label = {
      init: "Contract init",
      propose_admin: "Propose admin",
      accept_admin: "Accept admin",
    }[method] ?? "Contract invoke";
    const signed = await signer(prepared.toXDR());
    const sendResult = await rpc.sendTransaction(signed);

    if (sendResult.status === "ERROR") {
      throw new Error(
        `${label} rejected by the network. Tx hash: ${sendResult.hash}`
      );
    }

    // RPC submission is asynchronous: poll getTransaction until applied.
    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
      const status = await rpc.getTransaction(sendResult.hash);
      if (status.status === "SUCCESS") {
        return {
          hash: sendResult.hash,
          returnValue: decodeKitewellResult(method, status.returnValue),
          confirmed: true,
        };
      }
      if (status.status === "FAILED") {
        throw new Error(
          `${label} failed on-chain. Tx hash: ${sendResult.hash}`
        );
      }
      await sleep(POLL_INTERVAL_MS);
    }

    // Still pending after the polling window; the tx may land shortly.
    return { hash: sendResult.hash, returnValue: null, confirmed: false };
  }

  const methods = Object.fromEntries(
    Object.entries(contractInterface.methods).map(([method, spec]) => {
      const name = method.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase());
      return [name, spec.read
        ? (...args) => read(method, args)
        : (publicKey, ...args) => {
            const signer = args.pop();
            return invoke(publicKey, method, [publicKey, ...args], signer);
          }];
    }),
  );

  return {
    contractId,
    spec: KITEWELL_CONTRACT_SPEC,
    buildTransaction,
    ...methods,
    async readState(viewerAddress) {
      const viewer = viewerAddress || ZERO_ADDRESS;
      const [labName, builderCount, builder, admin] = await Promise.all([
        methods.labName(), methods.builderCount(), methods.getBuilder(viewer), methods.getAdmin(),
      ]);
      return { labName, builderCount, builder, paused: false, admin };
    },
  };
}
