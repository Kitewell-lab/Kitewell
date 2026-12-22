import { AppError } from "./i18n/core.js";
import { Buffer } from "buffer";
import { StrKey } from "@stellar/stellar-sdk";
import { getActiveNetwork } from "./network.js";
import { validateAssetCode } from "./validateAssetCode.js";
import { validatePaymentAmount } from "./validatePaymentAmount.js";

/** Import a payment request into the review form. No request is submitted here. */
export function parseSep7PayUri(value, network = getActiveNetwork()) {
  const url = new URL(value.trim());
  if (url.protocol !== "web+stellar:" || url.pathname !== "pay" || url.hash) {
    throw new AppError("ENTER_A_SEP_7_PAYMENT_URI");
  }
  const params = url.searchParams;
  for (const key of params.keys()) {
    if (params.getAll(key).length !== 1)
      throw new AppError("DUPLICATE_URI_PARAMETER");
  }
  if (
    params.has("callback") ||
    params.has("origin_domain") ||
    params.has("signature")
  ) {
    throw new AppError("THIS_LAB_IMPORTS_UNSIGNED_PAYMENT_REQUESTS_WITHOUT_CALLBACKS");
  }
  const passphrase = params.get("network_passphrase");
  if (passphrase && passphrase !== network.passphrase)
    throw new AppError("PAYMENT_REQUEST_IS_FOR_ANOTHER_NETWORK");
  const destination = params.get("destination") ?? "";
  if (
    !StrKey.isValidEd25519PublicKey(destination) &&
    !StrKey.isValidMed25519PublicKey(destination)
  ) {
    throw new AppError("PAYMENT_DESTINATION_MUST_BE_A_VALID_STELLAR_ADDRESS");
  }
  const amount = params.get("amount") ?? "";
  if (amount) validatePaymentAmount(amount);
  const assetCode = params.get("asset_code") ?? "XLM";
  const issuer = params.get("asset_issuer");
  if (issuer) {
    validateAssetCode(assetCode);
    if (!StrKey.isValidEd25519PublicKey(issuer))
      throw new AppError("INVALID_ASSET_ISSUER");
  } else if (assetCode !== "XLM") {
    throw new AppError("A_CREDIT_ASSET_REQUIRES_ITS_ISSUER");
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
    throw new AppError("UNSUPPORTED_OR_INCOMPLETE_PAYMENT_MEMO");
  }
  const hash = memoType === "hash" ? Buffer.from(memo, "base64") : null;
  if (hash && hash.length !== 32)
    throw new AppError("MEMO_HASH_MUST_BE_32_BYTES");
  return {
    destination,
    amount,
    assetCode,
    assetKey: issuer ? `${assetCode}:${issuer}` : "native",
    memoType: memoType || "none",
    memo: hash ? hash.toString("hex") : memo,
  };
}
