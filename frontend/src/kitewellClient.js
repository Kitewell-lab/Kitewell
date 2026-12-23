import * as StellarSdk from "@stellar/stellar-sdk";
import {
  applyFeeMargins,
  assertFeeCeiling,
  buildMarginedSimulation,
  DEFAULT_NETWORK_LIMITS,
  isInsufficientResourceError,
  parseTransactionResultFee,
} from "./simulationFees.js";
import {
  getFeeControls,
  getFeePerOperation,
  resolveSorobanInclusionFee,
} from "./feeSetting.js";

/**
 * Generated client for `contracts/kitewell`.
 *
 * `KITEWELL_CONTRACT_SPEC` mirrors the contract's public interface — method
 * names, argument types, and result types — as produced by the Stellar CLI's
 * bindings generator for the contract spec. It is the single place the Lab
 * learns how to call the contract, so the hand-written invoke in the UI cannot
 * drift from the deployed contract unnoticed.
 *
 * The Rust contract remains the source of truth: `kitewellClient.test.js`
 * parses `contracts/kitewell/src/lib.rs` and fails when a contract method that
 * this client declares (or the Lab needs) has moved, changed arity, or gone.
 */

/** Public Stellar RPC endpoint for Soroban reads + invokes. */

/** Read-only invokes need a funded-looking source; the zero address works. */
export const ZERO_ADDRESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const POLL_ATTEMPTS = 15;
const POLL_INTERVAL_MS = 2000;

/**
 * Contract spec subset used by the frontend.
 *
 * `args` are Soroban types from the contract's `#[contractimpl]` signatures and
 * `result` is the declared return type. `read: true` methods are simulated
 * only; the rest are signed invokes.
 */
export const KITEWELL_CONTRACT_SPEC = Object.freeze({
  contract: "kitewell",
  methods: Object.freeze({
    lab_name: { args: [], result: "string", read: true },
    builder_count: { args: [], result: "u32", read: true },
    get_builder: { args: ["address"], result: "Option<string>", read: true },
    get_admin: { args: [], result: "Option<address>", read: true },
    has_role: { args: ["address", "Role"], result: "bool", read: true },
    list_role_members: { args: ["Role", "u32", "u32"], result: "Vec<address>", read: true },
    register: { args: ["address", "string"], result: "Result<(), Error>", read: false },
    unregister: { args: ["address"], result: "Result<(), Error>", read: false },
    set_paused: { args: ["address", "bool"], result: "Result<(), Error>", read: false },
    grant_role: { args: ["address", "address", "Role"], result: "Result<(), Error>", read: false },
    revoke_role: { args: ["address", "address", "Role"], result: "Result<(), Error>", read: false },
  }),
});

/**
 * Plain-language versions of the contract's `Error` enum
 * (`contracts/kitewell/src/lib.rs`).
 */
export const CONTRACT_ERROR_MESSAGES = Object.freeze({
  1: "Enter a builder name to register.",
  2: "This contract has already been initialised.",
  3: "Only the lab admin can do that. The transaction was not submitted.",
  4: "Registration is paused by the lab admin. Unpause it to register.",
  5: "There is no pending admin to accept.",
  6: "This builder is not registered, so there is nothing to remove.",
  7: "That address already holds this role.",
  8: "That address does not hold this role.",
  9: "The last admin cannot revoke its own Admin role.",
});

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

/** Encode a native JS value as the ScVal the contract signature expects. */
function toScVal(type, value) {
  if (type === "address") {
    return StellarSdk.nativeToScVal(value, { type: "address" });
  }
  if (type === "bool") {
    return StellarSdk.nativeToScVal(Boolean(value), { type: "bool" });
  }
  if (type === "string") {
    return StellarSdk.nativeToScVal(value, { type: "string" });
  }
  if (type === "u32") {
    return StellarSdk.nativeToScVal(Number(value), { type: "u32" });
  }
  if (type === "Role") {
    return StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvSymbol(String(value)),
    ]);
  }
  return StellarSdk.nativeToScVal(value);
}

/** Decode a contract return value, unwrapping Soroban `Option<T>`. */
function fromScVal(result, scVal) {
  if (!scVal) {
    if (result === "u32") return 0;
    if (result === "bool") return false;
    return null;
  }

  const native = StellarSdk.scValToNative(scVal);
  if (result.startsWith("Option<")) {
    // Option<T> arrives as an empty vec (None) or a one-element vec (Some).
    return Array.isArray(native) ? (native.length > 0 ? native[0] : null) : native;
  }
  if (result === "u32") return Number(native);
  if (result === "bool") return Boolean(native);
  return native;
}

function assertContractId(contractId) {
  if (!StellarSdk.StrKey.isValidContract(contractId)) {
    throw new Error("Contract ID must be a valid Soroban contract strkey (C…).");
  }
}

function readFeeFields(status) {
  const { chargedFee, refund } = parseTransactionResultFee(status);
  const fields = {};
  if (chargedFee !== null) fields.chargedFee = chargedFee;
  if (refund !== null) fields.refund = refund;
  if (chargedFee !== null || refund !== null) fields.fee = { chargedFee, refund };
  return fields;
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
 * @param {string|number|bigint} [options.feeOverride] Optional inclusion fee
 *   override for contract calls (separate from the user's fee setting).
 * @param {object} [options.feeControls] Override margin/ceiling controls.
 */
export function createKitewellClient({
  contractId,
  networkPassphrase,
  rpcUrl,
  server,
  feeOverride = null,
  feeControls = {},
} = {}) {
  assertContractId(contractId);
  if (!server && (typeof rpcUrl !== "string" || !rpcUrl.trim())) {
    throw new Error("An RPC URL from the active network context is required.");
  }
  if (typeof networkPassphrase !== "string" || !networkPassphrase.trim()) {
    throw new Error("A network passphrase from the active network context is required.");
  }

  const contract = new StellarSdk.Contract(contractId);
  const rpc = server || new StellarSdk.rpc.Server(rpcUrl);

  function inclusionFee() {
    return resolveSorobanInclusionFee(
      feeOverride ?? feeControls.contractFee ?? null,
      getFeePerOperation() ?? StellarSdk.BASE_FEE
    );
  }

  function buildTransaction(method, args, sourceAccount, timeout = 60, options = {}) {
    const spec = KITEWELL_CONTRACT_SPEC.methods[method];
    if (!spec) throw new Error(`Unknown Kitewell contract method: ${method}`);

    const scArgs = args.map((value, index) => toScVal(spec.args[index], value));

    return new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: options.fee ?? (spec.read ? getFeePerOperation() ?? StellarSdk.BASE_FEE : inclusionFee()),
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

    return fromScVal(spec.result, simulation.result?.retval ?? null);
  }

  async function networkLimits() {
    const limits = { ...DEFAULT_NETWORK_LIMITS };
    try {
      if (typeof rpc.getNetwork === "function") {
        const info = await rpc.getNetwork();
        const source = info?.limits || info || {};
        for (const field of [
          "maxInstructions",
          "maxReadBytes",
          "maxWriteBytes",
          "maxFootprintEntries",
          "maxResourceFee",
        ]) {
          const value = Number(source[field] ?? source[field.replace(/^max/, "max_")]);
          if (Number.isFinite(value) && value > 0) limits[field] = value;
        }
      }
    } catch {
      // Keep protocol defaults when RPC has no limits endpoint.
    }
    return limits;
  }

  function controls() {
    return { ...getFeeControls(), ...feeControls };
  }

  /** Simulate and prepare with margins, ceiling and one resource retry. */
  async function prepare(transaction, signer) {
    const limits = await networkLimits();
    const current = controls();
    let marginBoost = 0;
    let lastFailure = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let prepared = null;
      let simulation = null;
      try {
        if (typeof rpc.simulateTransaction === "function") {
          simulation = await rpc.simulateTransaction(transaction);
          if (simulation === undefined || simulation === null) {
            simulation = null;
          } else if (simulation.error) {
            // prepareTransaction reports the contract error consistently and
            // also covers RPC mocks that only stub preparation.
            simulation = null;
          }
        }
        if (simulation) {
          const margined = applyFeeMargins(simulation, {
            inclusionFee: transaction.fee,
            instructionMarginPercent: Math.min(
              100,
              current.instructionMarginPercent + marginBoost
            ),
            resourceMarginPercent: Math.min(
              100,
              current.resourceMarginPercent + marginBoost
            ),
            networkLimits: limits,
          });
          if (margined.totalFee !== null) {
            assertFeeCeiling(margined.totalFee, current.maxFee);
          }
          try {
            prepared = StellarSdk.rpc
              .assembleTransaction(
                transaction,
                buildMarginedSimulation(simulation, margined)
              )
              .build();
          } catch {
            prepared = null;
          }
        }
      } catch (error) {
        if (attempt === 0 && isInsufficientResourceError(error)) {
          lastFailure = error;
          marginBoost += 50;
          continue;
        }
        throw error;
      }

      if (!prepared) {
        try {
          prepared = await rpc.prepareTransaction(transaction);
        } catch (error) {
          if (attempt === 0 && isInsufficientResourceError(error)) {
            lastFailure = error;
            marginBoost += 50;
            continue;
          }
          throw new Error(describeContractError(error), { cause: error });
        }
      }

      const signed = await signer(prepared.toXDR());
      let sendResult;
      try {
        sendResult = await rpc.sendTransaction(signed);
      } catch (error) {
        if (attempt === 0 && isInsufficientResourceError(error)) {
          lastFailure = error;
          marginBoost += 50;
          continue;
        }
        throw error;
      }

      if (sendResult.status === "ERROR") {
        const failure = new Error(
          `Contract invoke rejected by the network. Tx hash: ${sendResult.hash}`
        );
        if (
          attempt === 0 &&
          isInsufficientResourceError(
            sendResult.error || sendResult.errorResult || sendResult.detail
          )
        ) {
          lastFailure = failure;
          marginBoost += 50;
          continue;
        }
        throw failure;
      }

      // RPC submission is asynchronous: poll getTransaction until applied.
      for (let poll = 0; poll < POLL_ATTEMPTS; poll += 1) {
        const status = await rpc.getTransaction(sendResult.hash);
        if (status.status === "SUCCESS") {
          return {
            hash: sendResult.hash,
            returnValue: status.returnValue
              ? StellarSdk.scValToNative(status.returnValue)
              : null,
            confirmed: true,
            ...readFeeFields(status),
          };
        }
        if (status.status === "FAILED") {
          const failure = new Error(
            `Contract invoke failed on-chain. Tx hash: ${sendResult.hash}`
          );
          if (
            attempt === 0 &&
            isInsufficientResourceError(status.error || status.result)
          ) {
            lastFailure = failure;
            marginBoost += 50;
            break;
          }
          throw failure;
        }
        await sleep(POLL_INTERVAL_MS);
      }

      if (marginBoost > 0 && lastFailure) continue;
      // Still pending after the polling window; the tx may land shortly.
      return { hash: sendResult.hash, returnValue: null, confirmed: false };
    }
    throw lastFailure || new Error("Contract invoke failed.");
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
    return prepare(transaction, signer);
  }

  return {
    contractId,
    spec: KITEWELL_CONTRACT_SPEC,

    labName: () => read("lab_name"),
    builderCount: () => read("builder_count"),
    getBuilder: (address) => read("get_builder", [address]),
    getAdmin: () => read("get_admin"),

    /**
     * Read every value the Lab tab renders in one parallel round.
     *
     * @param {string|null} viewerAddress Address whose registration to show.
     */
    async readState(viewerAddress) {
      const viewer = viewerAddress || ZERO_ADDRESS;
      const [labName, builderCount, builder, admin] = await Promise.all([
        read("lab_name"),
        read("builder_count"),
        read("get_builder", [viewer]),
        read("get_admin"),
      ]);

      return { labName, builderCount, builder, paused: false, admin };
    },

    register: (publicKey, name, signer) =>
      invoke(publicKey, "register", [publicKey, name], signer),
    unregister: (publicKey, signer) =>
      invoke(publicKey, "unregister", [publicKey], signer),
    setPaused: (admin, paused, signer) =>
      invoke(admin, "set_paused", [admin, paused], signer),
    grantRole: (admin, address, role, signer) =>
      invoke(admin, "grant_role", [admin, address, role], signer),
    revokeRole: (admin, address, role, signer) =>
      invoke(admin, "revoke_role", [admin, address, role], signer),
  };
}
