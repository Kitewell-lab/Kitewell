import { Buffer } from "buffer";
import { StrKey } from "@stellar/stellar-sdk";
import { getActiveNetwork } from "./network.js";
import { validateAssetCode } from "./validateAssetCode.js";
import { validatePaymentAmount } from "./validatePaymentAmount.js";

/** Import a payment request into the review form. No request is submitted here. */
export function parseSep7PayUri(value, network = getActiveNetwork()) {
  const url = new URL(value.trim());
  if (url.protocol !== "web+stellar:" || url.pathname !== "pay" || url.hash) {
    throw new Error("Enter a SEP-7 payment URI.");
  }
  const params = url.searchParams;
  for (const key of params.keys()) {
    if (params.getAll(key).length !== 1)
      throw new Error("Duplicate URI parameter.");
  }
  if (
    params.has("callback") ||
    params.has("origin_domain") ||
    params.has("signature")
  ) {
    throw new Error(
      "This lab imports unsigned payment requests without callbacks.",
    );
  }
  const passphrase = params.get("network_passphrase");
  if (passphrase && passphrase !== network.passphrase)
    throw new Error("Payment request is for another network.");
  const destination = params.get("destination") ?? "";
  if (
    !StrKey.isValidEd25519PublicKey(destination) &&
    !StrKey.isValidMed25519PublicKey(destination)
  ) {
    throw new Error("Payment destination must be a valid Stellar address.");
  }
  const amount = params.get("amount") ?? "";
  if (amount) validatePaymentAmount(amount);
  const assetCode = params.get("asset_code") ?? "XLM";
  const issuer = params.get("asset_issuer");
  if (issuer) {
    validateAssetCode(assetCode);
    if (!StrKey.isValidEd25519PublicKey(issuer))
      throw new Error("Invalid asset issuer.");
  } else if (assetCode !== "XLM") {
    throw new Error("A credit asset requires its issuer.");
  }
  const memo = params.get("memo") ?? "";
  const memoType =
    { MEMO_TEXT: "text", MEMO_ID: "id", MEMO_HASH: "hash" }[
      params.get("memo_type")
    ] ?? "";
  if (
    (memo && !memoType) ||
    (memoType && !memo) ||
    params.get("memo_type") === "MEMO_RETURN"
  ) {
    throw new Error("Unsupported or incomplete payment memo.");
  }
  const hash = memoType === "hash" ? Buffer.from(memo, "base64") : null;
  if (hash && hash.length !== 32)
    throw new Error("Memo hash must be 32 bytes.");
  return {
    destination,
    amount,
    assetCode,
    assetKey: issuer ? `${assetCode}:${issuer}` : "native",
    memoType: memoType || "none",
    memo: hash ? hash.toString("hex") : memo,
  };
}
