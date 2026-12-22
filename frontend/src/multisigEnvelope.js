import { AppError } from "./i18n/core.js";
/**
 * Multi-sig envelope co-signing: inspect a pasted envelope, add the connected
 * Freighter account's signature without dropping existing ones, and submit once
 * the medium threshold is met. Kept separate from freighter.js so it loads on
 * its own.
 */
import { getNetwork, signTransaction } from "@stellar/freighter-api";
import * as StellarSdk from "@stellar/stellar-sdk";
import { findNetworkByPassphrase, getActiveNetwork } from "./network";

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return Uint8Array.from(value || []);
}

function toHex(value) {
  return Array.from(toBytes(value), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function toBase64(value) {
  const bytes = toBytes(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * List the signatures already on an envelope, with the hint of each signer.
 *
 * The four-byte hint only narrows the candidates, so a signature is matched
 * only after it verifies against this transaction's hash. A signature with no
 * signer on the source account is `unmatched`; one whose hint matches but does
 * not verify is `invalid` (usually signed for another network).
 */
export function listEnvelopeSignatures(transaction, account = {}, publicKey = null) {
  const hash = transaction.hash();
  const signers = (account?.signers || []).filter(
    (signer) =>
      signer.weight > 0 &&
      StellarSdk.StrKey.isValidEd25519PublicKey(signer.key)
  );

  return (transaction.signatures || []).map((signature) => {
    const hint = toHex(signature.hint());
    const candidates = signers.filter(
      (signer) =>
        toHex(StellarSdk.Keypair.fromPublicKey(signer.key).signatureHint()) === hint
    );
    const match = candidates.find((signer) =>
      StellarSdk.Keypair.fromPublicKey(signer.key).verify(
        hash,
        signature.signature()
      )
    );

    return {
      hint,
      signature: toBase64(signature.signature()),
      signer: match?.key ?? null,
      matched: Boolean(match),
      isConnected: Boolean(match && match.key === publicKey),
      status: match ? "matched" : candidates.length > 0 ? "invalid" : "unmatched",
    };
  });
}

/**
 * Summarize which account signers already signed `transaction` and which
 * thresholds their combined weight meets. `account` is a Horizon account
 * record ({ signers: [{ key, weight }], thresholds: { low_threshold, ... } }).
 *
 * A signature only counts when it verifies against this transaction's hash on
 * the lab's network. A signature whose hint matches a signer but that does not
 * verify is reported in `invalid` — usually an envelope signed on another
 * network.
 */
export function summarizeEnvelopeSignatures(transaction, account, publicKey = null) {
  const signatures = listEnvelopeSignatures(transaction, account, publicKey);
  const signers = (account?.signers || []).filter(
    (signer) =>
      signer.weight > 0 &&
      StellarSdk.StrKey.isValidEd25519PublicKey(signer.key)
  );
  const raw = account?.thresholds || {};
  const thresholds = {
    low: raw.low_threshold ?? raw.low ?? 0,
    medium: raw.med_threshold ?? raw.medium ?? 0,
    high: raw.high_threshold ?? raw.high ?? 0,
  };

  const signed = new Set(
    signatures.filter((row) => row.matched).map((row) => row.signer)
  );
  const invalid = signatures.filter((row) => row.status === "invalid").length;
  const unknown = signatures.filter((row) => row.status === "unmatched").length;

  const rows = signers.map((signer) => ({
    key: signer.key,
    weight: signer.weight,
    signed: signed.has(signer.key),
  }));
  const totalWeight = rows
    .filter((row) => row.signed)
    .reduce((sum, row) => sum + row.weight, 0);

  return {
    signers: rows,
    signatures,
    totalWeight,
    thresholds,
    meets: {
      // Stellar treats a threshold of 0 as "any one valid signature".
      low: totalWeight >= Math.max(thresholds.low, 1),
      medium: totalWeight >= Math.max(thresholds.medium, 1),
      high: totalWeight >= Math.max(thresholds.high, 1),
    },
    invalid,
    unknown,
  };
}

function getServer() {
  return new StellarSdk.Horizon.Server(getActiveNetwork().horizonUrl);
}

function currentPassphrase() {
  return getActiveNetwork().passphrase;
}

function assertPublicKey(publicKey) {
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(publicKey)) {
    throw new AppError("WALLET_ADDRESS");
  }
}

async function assertFreighterNetworkMatches() {
  const lab = getActiveNetwork();
  const freighter = await getNetwork();
  if (freighter?.error) {
    throw (freighter.error.message ? new Error(freighter.error.message) : new AppError("NETWORK_DETAILS"));
  }
  const passphrase = freighter?.networkPassphrase;
  if (!passphrase || passphrase === lab.passphrase) return;
  const label = findNetworkByPassphrase(passphrase)?.label || freighter.network || "unknown";
  throw new AppError("FREIGHTER_IS_ON_LABEL_BUT_THE_LAB_IS_ON_VALUE2_SWITCH", { label: String(label), value2: String(lab.label) });
}

async function signWithFreighter(xdr, publicKey) {
  const passphrase = currentPassphrase();
  const result = await signTransaction(xdr, { networkPassphrase: passphrase, address: publicKey });
  if (result.error || !result.signedTxXdr) {
    throw (result.error?.message ? new Error(result.error?.message) : new AppError("FREIGHTER_CANCELLED"));
  }
  return StellarSdk.TransactionBuilder.fromXDR(result.signedTxXdr, passphrase);
}

/** Parse a pasted multi-sig envelope on the lab's network. Fee bumps are refused. */
function parseMultisigEnvelope(envelopeXdr) {
  const xdr = (envelopeXdr || "").trim();
  if (!xdr) throw new AppError("PASTE_A_TRANSACTION_ENVELOPE_FIRST");
  let transaction;
  try {
    transaction = StellarSdk.TransactionBuilder.fromXDR(xdr, currentPassphrase());
  } catch {
    throw new AppError("THAT_IS_NOT_A_VALID_TRANSACTION_ENVELOPE_XDR");
  }
  if (transaction instanceof StellarSdk.FeeBumpTransaction) {
    throw new AppError("FEE_BUMP_ENVELOPES_ARE_NOT_SUPPORTED_HERE");
  }
  return transaction;
}

function assertSummaryOnLabNetwork(summary) {
  if (summary.invalid > 0) {
    throw new AppError("THIS_ENVELOPE_CARRIES_SIGNATURES_THAT_DO_NOT_VERIFY_ON_LABEL_IT", { label: String(getActiveNetwork().label) });
  }
}

/**
 * Load the envelope's source account and report which of its signers already
 * signed and which thresholds are met.
 */
export async function inspectMultisigEnvelope(envelopeXdr, publicKey = null) {
  const transaction = parseMultisigEnvelope(envelopeXdr);
  const account = await getServer().loadAccount(transaction.source);
  const summary = summarizeEnvelopeSignatures(transaction, account, publicKey);
  assertSummaryOnLabNetwork(summary);
  return {
    ...summary,
    source: transaction.source,
    hash: transaction.hash().toString("hex"),
    xdr: transaction.toXDR(),
  };
}

/**
 * Keep every signature on `original` and append only the new ones from
 * `signed`. Existing signatures are never dropped or reordered.
 */
export function mergeEnvelopeSignatures(original, signed) {
  const key = (sig) =>
    `${sig.hint().toString("hex")}:${sig.signature().toString("hex")}`;
  const seen = new Set(original.signatures.map(key));
  for (const sig of signed.signatures) {
    if (!seen.has(key(sig))) {
      original.signatures.push(sig);
      seen.add(key(sig));
    }
  }
  return original;
}

/**
 * Add the connected account's signature to a multi-sig envelope. Refuses a
 * non-signer, an account that already signed, and a network mismatch.
 * Returns the merged envelope plus its fresh summary; nothing is submitted.
 */
export async function addSignatureToEnvelopeWithFreighter(envelopeXdr, publicKey) {
  assertPublicKey(publicKey);
  await assertFreighterNetworkMatches();

  const before = await inspectMultisigEnvelope(envelopeXdr, publicKey);
  const row = before.signers.find((signer) => signer.key === publicKey);
  if (!row) {
    throw new AppError("THE_CONNECTED_ACCOUNT_IS_NOT_A_SIGNER_ON_THIS_ENVELOPE_S");
  }
  if (row.signed) {
    throw new AppError("THE_CONNECTED_ACCOUNT_HAS_ALREADY_SIGNED_THIS_ENVELOPE");
  }

  const original = parseMultisigEnvelope(before.xdr);
  const signed = await signWithFreighter(before.xdr, publicKey);
  if (signed.hash().toString("hex") !== before.hash) {
    throw new AppError("FREIGHTER_RETURNED_A_DIFFERENT_TRANSACTION_NOTHING_WAS_ADDED");
  }
  const merged = mergeEnvelopeSignatures(original, signed);

  const account = await getServer().loadAccount(merged.source);
  const summary = summarizeEnvelopeSignatures(merged, account, publicKey);
  assertSummaryOnLabNetwork(summary);
  return {
    ...summary,
    source: merged.source,
    hash: before.hash,
    xdr: merged.toXDR(),
  };
}

/** Submit a multi-sig envelope once its signatures meet the medium threshold. */
export async function submitMultisigEnvelope(envelopeXdr) {
  const summary = await inspectMultisigEnvelope(envelopeXdr);
  if (!summary.meets.medium) {
    throw new AppError("SIGNATURE_WEIGHT_TOTALWEIGHT_IS_BELOW_THE_MEDIUM_THRESHOLD_MEDIUM", { totalWeight: String(summary.totalWeight), medium: String(summary.thresholds.medium) });
  }
  return getServer().submitTransaction(parseMultisigEnvelope(summary.xdr));
}
