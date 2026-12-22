import { AppError } from "./i18n/core.js";
/**
 * Validate a trustline asset code before it reaches Freighter/Horizon.
 *
 * Charset rule: a Stellar asset code is 1–12 characters drawn from the
 * alphanumeric set `A–Z`, `a–z`, `0–9`. No spaces, punctuation, or other
 * symbols are allowed. Codes are case-insensitive on the wire but canonically
 * uppercase, so this helper normalizes mixed case to uppercase and returns it
 * ready for `Asset`.
 *
 * Returns the trimmed, uppercased code on success and throws an `Error` with a
 * human-readable message on failure, mirroring the throw-based style used
 * elsewhere in the frontend. Remove-trustline (#3) and issuer UX beyond
 * existing StrKey checks are out of scope.
 *
 * @param {string} value
 * @param {string} label used in error messages
 * @returns {string} the validated, uppercased code
 */
export function validateAssetCode(value, label = "Asset code") {
  const text = String(value ?? "").trim();

  if (!text) {
    throw new AppError("LABEL_IS_REQUIRED", { label: String(label) });
  }

  if (!/^[A-Za-z0-9]{1,12}$/.test(text)) {
    throw new AppError("LABEL_MUST_BE_1_12_ALPHANUMERIC_CHARACTERS_A_Z_0_9", { label: String(label) });
  }

  return text.toUpperCase();
}
