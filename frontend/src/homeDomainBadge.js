/**
 * Pure presentation helpers for builder home-domain verification badges and
 * the self-builder guided check.
 *
 * The upstream stellar.toml is untrusted: only the validated plain-text domain
 * is ever returned here, never HTML or raw TOML fields.
 */

export const VERIFICATION_STATUSES = Object.freeze({
  VERIFIED: "verified",
  MISMATCHED: "mismatched",
  NO_HOME_DOMAIN: "no_home_domain",
  FETCH_FAILED: "fetch_failed",
  NOT_APPLICABLE: "not_applicable",
});

const SAFE_DOMAIN_RE = /^[a-z0-9.-]+$/i;

/**
 * Defense-in-depth domain sanitizer: ensures only a safe plain-text hostname
 * can be displayed (never HTML tags or scripts).
 *
 * @param {object | null | undefined} verification
 * @returns {string | null}
 */
export function safeDomainText(verification) {
  const raw = verification?.displayDomain ?? verification?.domain ?? null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return null;
  if (!SAFE_DOMAIN_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Format the verification check timestamp for tooltips and status captions.
 *
 * @param {string | number | null | undefined} checkedAt
 * @returns {string}
 */
export function formatCheckedTimestamp(checkedAt) {
  if (!checkedAt) return "unknown time";
  const ts = typeof checkedAt === "number" ? checkedAt : Date.parse(String(checkedAt));
  if (!Number.isFinite(ts)) return "unknown time";
  return new Date(ts).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

/**
 * Build the accessible badge label, tone, and hover/focus tooltip text for
 * one builder's verification result.
 *
 * @param {object | null | undefined} verification
 * @returns {{
 *   status: string,
 *   label: string,
 *   tone: "verified"|"warning"|"muted"|"neutral",
 *   domain: string|null,
 *   tooltip: string,
 *   checkedAtLabel: string,
 *   isIdn: boolean
 * }}
 */
export function describeVerificationBadge(verification) {
  const status = verification?.status ?? null;
  const domain = safeDomainText(verification);
  const checkedAtLabel = formatCheckedTimestamp(verification?.checkedAt);
  const isIdn = Boolean(verification?.isIdn || (domain && domain.includes("xn--")));

  if (status === VERIFICATION_STATUSES.VERIFIED && domain) {
    const idnNote = isIdn
      ? " Internationalised domain shown in ASCII punycode."
      : "";
    return {
      status,
      label: `Verified · ${domain}`,
      tone: "verified",
      domain,
      checkedAtLabel,
      isIdn,
      tooltip: `Verified two-way link: account home_domain is ${domain} and https://${domain}/.well-known/stellar.toml lists this address in ACCOUNTS.${idnNote} Checked ${checkedAtLabel}.`,
    };
  }

  if (status === VERIFICATION_STATUSES.NOT_APPLICABLE) {
    return {
      status,
      label: "Not applicable",
      tone: "neutral",
      domain: null,
      checkedAtLabel,
      isIdn: false,
      tooltip: `Contract accounts cannot set a home_domain on Stellar. Checked ${checkedAtLabel}.`,
    };
  }

  if (status === VERIFICATION_STATUSES.MISMATCHED) {
    const target = domain ? `${domain}` : "its home domain";
    return {
      status,
      label: domain ? `Unmatched · ${domain}` : "Domain mismatch",
      tone: "warning",
      domain,
      checkedAtLabel,
      isIdn,
      tooltip: `Account sets home_domain to ${target}, but https://${target}/.well-known/stellar.toml ACCOUNTS does not list this builder. Checked ${checkedAtLabel}.`,
    };
  }

  if (status === VERIFICATION_STATUSES.NO_HOME_DOMAIN) {
    return {
      status,
      label: "No home domain",
      tone: "muted",
      domain: null,
      checkedAtLabel,
      isIdn: false,
      tooltip: `Account has no home_domain set on-chain. Checked ${checkedAtLabel}.`,
    };
  }

  if (status === VERIFICATION_STATUSES.FETCH_FAILED) {
    const detail =
      typeof verification?.reason === "string" && verification.reason.trim()
        ? verification.reason.trim()
        : "Could not fetch or parse stellar.toml.";
    return {
      status,
      label: "Check failed",
      tone: "warning",
      domain,
      checkedAtLabel,
      isIdn,
      tooltip: `${detail} Checked ${checkedAtLabel}.`,
    };
  }

  return {
    status: "unverified",
    label: "Not checked",
    tone: "muted",
    domain: null,
    checkedAtLabel: "not yet checked",
    isIdn: false,
    tooltip: "Home-domain verification has not been checked yet.",
  };
}

/**
 * Build guided verification instructions for a builder viewing their own entry.
 *
 * @param {string} address
 * @param {object | null | undefined} verification
 */
export function buildSelfVerificationGuide(address, verification) {
  const safeAddress = String(address ?? "").trim();
  const status = verification?.status ?? null;
  const domain = safeDomainText(verification);
  const exampleDomain = domain || "your-domain.example";

  let summary =
    "Prove ownership of a domain by linking your Stellar account and your domain's stellar.toml in both directions.";
  if (status === VERIFICATION_STATUSES.VERIFIED && domain) {
    summary = `Your builder entry is verified for ${domain}.`;
  } else if (status === VERIFICATION_STATUSES.NOT_APPLICABLE) {
    summary = "Contract accounts cannot set a home_domain on Stellar.";
  } else if (status === VERIFICATION_STATUSES.MISMATCHED && domain) {
    summary = `Your account points to ${domain}, but https://${domain}/.well-known/stellar.toml does not list your address in ACCOUNTS yet.`;
  } else if (status === VERIFICATION_STATUSES.NO_HOME_DOMAIN) {
    summary = "Your account has no home_domain set on-chain yet.";
  } else if (status === VERIFICATION_STATUSES.FETCH_FAILED) {
    summary =
      verification?.reason ||
      `Could not fetch a valid stellar.toml from https://${exampleDomain}/.well-known/stellar.toml.`;
  }

  return {
    address: safeAddress,
    status,
    isVerified: status === VERIFICATION_STATUSES.VERIFIED,
    notApplicable: status === VERIFICATION_STATUSES.NOT_APPLICABLE,
    domain,
    summary,
    setOptionsInstruction: `Use setOptions (Account options below) to set homeDomain to "${exampleDomain}" (bare hostname, no https:// or path).`,
    tomlPath: `https://${exampleDomain}/.well-known/stellar.toml`,
    tomlSnippet: `ACCOUNTS = [\n  "${safeAddress}"\n]`,
  };
}
