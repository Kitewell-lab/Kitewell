import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import {
  currencyRows,
  fetchIssuerToml,
  getOrgName,
  issuerInputKind,
  normaliseIssuerDomain,
  parseStellarToml,
  resolveIssuerHomeDomain,
} from "./issuerToml.js";

const VALID_KINDS = new Set(["deposit", "withdraw"]);
const ASSET_CODE_PATTERN = /^[A-Za-z0-9]{1,12}$/;
const HEX_HASH_PATTERN = /^[0-9a-fA-F]{64}$/;
const UINT64_PATTERN = /^\d{1,20}$/;
const MAX_UINT64 = 18446744073709551615n;

function trimHttpsUrl(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required.`);
  }
  const trimmed = value.trim();
  if (/\s/.test(trimmed)) {
    throw new Error(`${label} cannot contain spaces.`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https://.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} cannot embed credentials.`);
  }
  return parsed.toString().replace(/\/$/, "");
}

function safeHttpsOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function optionalHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return trimHttpsUrl(value, "URL");
  } catch {
    return null;
  }
}

function cleanErrorDetail(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return "";
  // Strip any JWT-like or secret-key-like fragments before surfacing to UI.
  return raw
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/\bS[A-Z2-7]{55}\b/g, "[redacted]")
    .slice(0, 280);
}

/**
 * Format an anchor HTTP error response into a plain-language message.
 *
 * @param {number} status HTTP status code.
 * @param {string|object|null} body Response body text or parsed JSON object.
 * @param {string} [fallback] Default explanation when body has no detail.
 * @returns {string}
 */
export function formatAnchorError(status, body, fallback = "The anchor rejected the request.") {
  let detail = "";
  if (typeof body === "string" && body.trim()) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object") {
        detail = cleanErrorDetail(parsed.error ?? parsed.message ?? parsed.detail ?? "");
      } else {
        detail = cleanErrorDetail(body);
      }
    } catch {
      detail = cleanErrorDetail(body);
    }
  } else if (body && typeof body === "object") {
    detail = cleanErrorDetail(body.error ?? body.message ?? body.detail ?? "");
  }

  const prefix = (() => {
    if (status === 401 || status === 403) {
      return `Anchor authentication required (${status})`;
    }
    if (status === 404) return `Anchor endpoint or transaction not found (${status})`;
    if (status === 429) return `Anchor rate limit reached (${status})`;
    if (status >= 500) return `Anchor server error (${status})`;
    if (status >= 400) return `Anchor rejected the request (${status})`;
    return fallback;
  })();

  return detail ? `${prefix}: ${detail}` : `${prefix}.`;
}

/**
 * Validate a SEP-24 interactive URL before opening a popup or new tab.
 *
 * The URL must use HTTPS, carry no embedded credentials, and match either the
 * transfer server origin or an HTTPS origin declared by the anchor.
 *
 * @param {string} interactiveUrl URL returned by the transfer server.
 * @param {object} options
 * @param {string} options.transferServerUrl SEP-24 transfer server base URL.
 * @param {string} [options.anchorDomain] Anchor's verified home domain.
 * @param {string[]} [options.declaredOrigins] Extra HTTPS origins declared in stellar.toml.
 * @returns {{ url: string, origin: string }}
 */
export function validateInteractiveUrl(
  interactiveUrl,
  { transferServerUrl, anchorDomain = "", declaredOrigins = [] } = {}
) {
  if (typeof interactiveUrl !== "string" || !interactiveUrl.trim()) {
    throw new Error("The anchor did not return an interactive URL.");
  }
  let parsed;
  try {
    parsed = new URL(interactiveUrl.trim());
  } catch {
    throw new Error("The anchor returned an unreadable interactive URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Refused: the anchor's interactive URL must use https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Refused: the anchor's interactive URL cannot embed credentials.");
  }

  const allowedOrigins = new Set();
  const transferOrigin = safeHttpsOrigin(transferServerUrl);
  if (transferOrigin) allowedOrigins.add(transferOrigin);
  if (anchorDomain && typeof anchorDomain === "string") {
    try {
      allowedOrigins.add(`https://${normaliseIssuerDomain(anchorDomain)}`);
    } catch {
      /* ignore non-hostname anchorDomain */
    }
  }
  for (const candidate of declaredOrigins) {
    const origin = safeHttpsOrigin(candidate);
    if (origin) allowedOrigins.add(origin);
  }

  if (allowedOrigins.size === 0 || !allowedOrigins.has(parsed.origin)) {
    throw new Error(
      `Refused: interactive URL origin ${parsed.origin} does not match the anchor's declared origins.`
    );
  }

  return { url: parsed.toString(), origin: parsed.origin };
}

/**
 * Normalise enabled SEP-24 assets from a transfer server `/info` response and
 * match each asset against published currencies and connected account balances.
 *
 * @param {object|null} info Parsed `/info` response.
 * @param {Array<{ code: string|null, issuer: string|null }>} [currencies]
 * @param {Array<{ code: string, issuer?: string|null, isNative?: boolean, balance?: string }>} [balances]
 * @returns {Array<object>}
 */
export function listEnabledTransferAssets(info, currencies = [], balances = []) {
  if (!info || typeof info !== "object") return [];
  const depositMap = info.deposit && typeof info.deposit === "object" ? info.deposit : {};
  const withdrawMap = info.withdraw && typeof info.withdraw === "object" ? info.withdraw : {};
  const codes = new Set([...Object.keys(depositMap), ...Object.keys(withdrawMap)]);

  const normalizeAction = (entry) => {
    if (!entry || typeof entry !== "object" || entry.enabled !== true) {
      return {
        enabled: false,
        minAmount: null,
        maxAmount: null,
        feeFixed: null,
        feePercent: null,
        authenticationRequired: true,
      };
    }
    return {
      enabled: true,
      minAmount: entry.min_amount ?? null,
      maxAmount: entry.max_amount ?? null,
      feeFixed: entry.fee_fixed ?? null,
      feePercent: entry.fee_percent ?? null,
      authenticationRequired: entry.authentication_required !== false,
    };
  };

  const results = [];
  for (const rawCode of codes) {
    const code = String(rawCode).trim();
    if (!code) continue;
    const deposit = normalizeAction(depositMap[rawCode]);
    const withdraw = normalizeAction(withdrawMap[rawCode]);
    if (!deposit.enabled && !withdraw.enabled) continue;

    const isNative = code.toLowerCase() === "native" || code.toUpperCase() === "XLM";
    const currency = currencies.find(
      (row) => row?.code && row.code.toUpperCase() === code.toUpperCase()
    );
    const assetIssuer = isNative
      ? null
      : (currency?.issuer ??
        depositMap[rawCode]?.issuer ??
        withdrawMap[rawCode]?.issuer ??
        null);

    const matchingBalance = balances.find((balance) => {
      if (isNative) return Boolean(balance.isNative || balance.code === "XLM");
      if (balance.isNative) return false;
      if (String(balance.code || "").toUpperCase() !== code.toUpperCase()) return false;
      return assetIssuer ? balance.issuer === assetIssuer : true;
    });

    results.push({
      code: isNative ? "XLM" : code,
      rawCode,
      isNative,
      assetIssuer,
      hasTrustline: isNative ? true : Boolean(matchingBalance),
      balance: matchingBalance?.balance ?? null,
      deposit,
      withdraw,
    });
  }

  return results.sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Load an anchor's `stellar.toml` and SEP-24 `/info` over HTTPS, checking
 * whether the anchor's declared network matches the active Lab network.
 *
 * @param {object} options
 * @param {string} options.domainOrIssuer Anchor home domain or issuer G-address.
 * @param {string} [options.networkPassphrase] Active Lab network passphrase.
 * @param {Function} [options.loadAccount] Optional Horizon account loader.
 * @param {typeof fetch} [options.fetchFn] Injectable fetch for tests.
 * @returns {Promise<object>}
 */
export async function loadAnchorConfiguration({
  domainOrIssuer,
  networkPassphrase = "",
  loadAccount,
  fetchFn = globalThis.fetch,
} = {}) {
  const entered = typeof domainOrIssuer === "string" ? domainOrIssuer.trim() : "";
  if (!entered) {
    throw new Error("Enter an anchor domain or issuer account.");
  }

  let homeDomain;
  if (issuerInputKind(entered) === "account") {
    const resolved = await resolveIssuerHomeDomain({ issuerAccount: entered, loadAccount });
    if (!resolved.homeDomain) {
      throw new Error(`The issuer account ${entered} publishes no home_domain.`);
    }
    homeDomain = resolved.homeDomain;
  } else {
    homeDomain = normaliseIssuerDomain(entered);
  }

  const { url: tomlUrl, text } = await fetchIssuerToml({ domain: homeDomain, fetchFn });
  const parsed = parseStellarToml(text);
  const values = parsed.values || {};
  const docs = parsed.tables?.DOCUMENTATION || {};

  const transferServerUrl = optionalHttpsUrl(
    values.TRANSFER_SERVER_SEP0024 || values.TRANSFER_SERVER
  );
  const webAuthEndpoint = optionalHttpsUrl(values.WEB_AUTH_ENDPOINT);
  const kycServer = optionalHttpsUrl(values.KYC_SERVER);
  const signingKey =
    typeof values.SIGNING_KEY === "string" &&
    StellarSdk.StrKey.isValidEd25519PublicKey(values.SIGNING_KEY.trim())
      ? values.SIGNING_KEY.trim()
      : null;
  const anchorPassphrase =
    typeof values.NETWORK_PASSPHRASE === "string" && values.NETWORK_PASSPHRASE.trim()
      ? values.NETWORK_PASSPHRASE.trim()
      : null;

  const networkMismatch = Boolean(
    anchorPassphrase && networkPassphrase && anchorPassphrase !== networkPassphrase
  );

  const declaredOrigins = Array.from(
    new Set(
      [
        `https://${homeDomain}`,
        safeHttpsOrigin(transferServerUrl),
        safeHttpsOrigin(webAuthEndpoint),
        safeHttpsOrigin(kycServer),
        safeHttpsOrigin(docs.ORG_URL),
      ].filter(Boolean)
    )
  );

  let info = null;
  let infoError = null;
  if (transferServerUrl) {
    const infoUrl = `${transferServerUrl}/info`;
    const response = await fetchFn(infoUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const bodyText = await response.text();
    if (!response.ok) {
      infoError = formatAnchorError(
        response.status,
        bodyText,
        "Could not read the anchor's transfer server info."
      );
    } else {
      try {
        const json = JSON.parse(bodyText);
        if (json && typeof json === "object" && !Array.isArray(json)) {
          info = json;
        } else {
          infoError = "The anchor's /info endpoint did not return a JSON object.";
        }
      } catch {
        infoError = "The anchor's /info endpoint did not return valid JSON.";
      }
    }
  }

  return {
    homeDomain,
    tomlUrl,
    orgName: getOrgName(parsed),
    networkPassphrase: anchorPassphrase,
    networkMismatch,
    transferServerUrl,
    transferServerOrigin: safeHttpsOrigin(transferServerUrl),
    webAuthEndpoint,
    signingKey,
    kycServer,
    declaredOrigins,
    currencies: currencyRows(parsed),
    info,
    infoError,
  };
}

/**
 * Call the anchor's SEP-24 interactive deposit or withdrawal endpoint using the
 * in-memory SEP-10 web-auth session.
 *
 * @param {object} options
 * @param {string} options.transferServerUrl Anchor SEP-24 transfer server URL.
 * @param {"deposit"|"withdraw"} options.kind Transfer kind.
 * @param {string} options.assetCode Asset code enabled in `/info`.
 * @param {string|null} [options.assetIssuer] Asset issuer for non-native assets.
 * @param {string} options.account Connected user Stellar account (G…).
 * @param {string} [options.amount] Optional amount hint.
 * @param {string} [options.lang] Optional BCP-47 language tag.
 * @param {object} options.session In-memory session from {@link authenticateWebAuthSession}.
 * @param {string} [options.anchorDomain] Anchor home domain for origin checks.
 * @param {string[]} [options.declaredOrigins] Extra declared HTTPS origins.
 * @param {boolean} [options.networkMismatch] Whether anchor network differs from Lab network.
 * @param {typeof fetch} [options.fetchFn] Injectable fetch for tests.
 * @param {number} [options.nowMs] Clock for expiry checks.
 * @returns {Promise<{ id: string, url: string, origin: string, type: string, kind: string, assetCode: string }>}
 */
export async function startInteractiveTransfer({
  transferServerUrl,
  kind,
  assetCode,
  assetIssuer = null,
  account,
  amount = "",
  lang = "en",
  session,
  anchorDomain = "",
  declaredOrigins = [],
  networkMismatch = false,
  fetchFn = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  if (networkMismatch) {
    throw new Error(
      "Refused: this anchor is configured for a different Stellar network than the one selected in the Lab."
    );
  }
  const base = trimHttpsUrl(transferServerUrl, "Transfer server URL");
  if (!VALID_KINDS.has(kind)) {
    throw new Error("Transfer kind must be deposit or withdraw.");
  }
  const code = typeof assetCode === "string" ? assetCode.trim() : "";
  if (!code || (code.toLowerCase() !== "native" && !ASSET_CODE_PATTERN.test(code))) {
    throw new Error("Enter a valid asset code.");
  }
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(account)) {
    throw new Error("Connect a valid Stellar account (G…) first.");
  }
  if (!session || typeof session.getAuthorizationHeader !== "function") {
    const error = new Error("Sign in to the anchor with web authentication first.");
    error.code = "WEB_AUTH_REQUIRED";
    throw error;
  }
  if (
    Object.prototype.hasOwnProperty.call(session, "transferServerUrl") &&
    optionalHttpsUrl(session.transferServerUrl) !== base
  ) {
    const error = new Error(
      "Refused: this web-auth session was issued for a different transfer server."
    );
    error.code = "WEB_AUTH_REQUIRED";
    throw error;
  }
  if (typeof fetchFn !== "function") {
    throw new Error("This session cannot make requests to the anchor.");
  }

  const authHeader = session.getAuthorizationHeader(nowMs);
  const body = {
    asset_code: code,
    account,
  };
  if (assetIssuer && StellarSdk.StrKey.isValidEd25519PublicKey(assetIssuer)) {
    body.asset_issuer = assetIssuer;
  }
  const trimmedAmount = String(amount ?? "").trim();
  if (trimmedAmount) {
    body.amount = trimmedAmount;
  }
  if (lang) {
    body.lang = lang;
  }

  const endpoint = `${base}/transactions/${kind}/interactive`;
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      session.clear?.();
      const error = new Error(
        formatAnchorError(
          response.status,
          text,
          "The anchor rejected your web-auth session. Sign in again."
        )
      );
      error.code = "WEB_AUTH_EXPIRED";
      error.status = response.status;
      throw error;
    }
    const error = new Error(formatAnchorError(response.status, text));
    error.status = response.status;
    throw error;
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("The anchor did not return a valid JSON response for the interactive transfer.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("The anchor returned an unexpected interactive transfer response.");
  }
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  if (!id) {
    throw new Error("The anchor did not return a transaction id.");
  }

  const validated = validateInteractiveUrl(payload.url, {
    transferServerUrl: base,
    anchorDomain,
    declaredOrigins,
  });

  return {
    id,
    url: validated.url,
    origin: validated.origin,
    type: typeof payload.type === "string" ? payload.type : "interactive_customer_info_needed",
    kind,
    assetCode: code,
  };
}

/**
 * Open a validated interactive anchor URL in a popup window.
 *
 * Returns `{ opened: false, blocked: true }` when the browser blocks popups so
 * the caller can present a safe manual link instead.
 */
export function openInteractivePopup({
  url,
  origin,
  openWindow = typeof globalThis.open === "function" ? globalThis.open.bind(globalThis) : null,
  windowName = "kitewell-sep24-interactive",
} = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || (origin && parsed.origin !== origin)) {
    throw new Error("Refused: popup URL did not pass origin validation.");
  }
  if (typeof openWindow !== "function") {
    return { opened: false, blocked: true, popup: null, url: parsed.toString(), origin: parsed.origin };
  }
  const popup = openWindow(
    parsed.toString(),
    windowName,
    "popup,width=520,height=720,resizable=yes,scrollbars=yes"
  );
  if (!popup || popup.closed) {
    return { opened: false, blocked: true, popup: null, url: parsed.toString(), origin: parsed.origin };
  }
  return { opened: true, blocked: false, popup, url: parsed.toString(), origin: parsed.origin };
}

/**
 * Parse a SEP-24 transaction object (from a postMessage payload or `/transaction` response).
 */
export function parseAnchorTransactionPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const tx = payload.transaction && typeof payload.transaction === "object"
    ? payload.transaction
    : payload;
  const id = typeof tx.id === "string" ? tx.id.trim() : "";
  if (!id) return null;

  const hash =
    typeof tx.stellar_transaction_id === "string" &&
    HEX_HASH_PATTERN.test(tx.stellar_transaction_id.trim())
      ? tx.stellar_transaction_id.trim().toLowerCase()
      : null;

  const withdrawAnchorAccount =
    typeof tx.withdraw_anchor_account === "string" &&
    (StellarSdk.StrKey.isValidEd25519PublicKey(tx.withdraw_anchor_account.trim()) ||
      StellarSdk.StrKey.isValidMed25519PublicKey(tx.withdraw_anchor_account.trim()))
      ? tx.withdraw_anchor_account.trim()
      : null;

  const rawMemoType = typeof tx.withdraw_memo_type === "string"
    ? tx.withdraw_memo_type.trim().toLowerCase()
    : null;
  const withdrawMemoType = ["text", "id", "hash"].includes(rawMemoType) ? rawMemoType : null;
  const withdrawMemo =
    tx.withdraw_memo !== undefined && tx.withdraw_memo !== null && String(tx.withdraw_memo).trim()
      ? String(tx.withdraw_memo).trim()
      : null;

  const amountIn =
    tx.amount_in !== undefined && tx.amount_in !== null && String(tx.amount_in).trim()
      ? String(tx.amount_in).trim()
      : null;

  return {
    id,
    kind: tx.kind === "deposit" || tx.kind === "withdraw" ? tx.kind : null,
    rawStatus: typeof tx.status === "string" && tx.status.trim() ? tx.status.trim() : "incomplete",
    stellarTransactionId: hash,
    withdrawAnchorAccount,
    withdrawMemo,
    withdrawMemoType,
    amountIn,
    moreInfoUrl: optionalHttpsUrl(tx.more_info_url),
    message: typeof tx.message === "string" && tx.message.trim() ? cleanErrorDetail(tx.message) : null,
  };
}

/**
 * Listen for the anchor interactive popup completion `postMessage`.
 *
 * Messages from any origin other than `expectedOrigin` are ignored.
 *
 * @param {object} options
 * @param {string} options.expectedOrigin Validated HTTPS origin of the interactive URL.
 * @param {string} [options.expectedId] Expected SEP-24 transaction id.
 * @param {Window} [options.targetWindow] Window to bind `message` listener on.
 * @param {(tx: object) => void} options.onComplete Callback when a matching completion arrives.
 * @returns {() => void} Cleanup function removing the listener.
 */
export function listenForInteractiveCompletion({
  expectedOrigin,
  expectedId = null,
  targetWindow = globalThis.window,
  onComplete,
} = {}) {
  if (!expectedOrigin || !expectedOrigin.startsWith("https://")) {
    throw new Error("A validated HTTPS origin is required to listen for popup completion.");
  }
  if (!targetWindow || typeof targetWindow.addEventListener !== "function") {
    return () => {};
  }

  const handler = (event) => {
    if (!event || event.origin !== expectedOrigin) return;
    const parsed = parseAnchorTransactionPayload(event.data);
    if (!parsed) return;
    if (expectedId && parsed.id !== String(expectedId)) return;
    onComplete?.(parsed);
  };

  targetWindow.addEventListener("message", handler);
  return () => {
    targetWindow.removeEventListener?.("message", handler);
  };
}

function normaliseWithdrawalMemo(memo, memoType) {
  if (memo === null || memo === undefined || String(memo).trim() === "") {
    return { memo: "", memoType: "text" };
  }
  const raw = String(memo).trim();
  const type = String(memoType || "text").trim().toLowerCase();
  if (type === "text") {
    return { memo: raw, memoType: "text" };
  }
  if (type === "id") {
    if (!UINT64_PATTERN.test(raw) || BigInt(raw) > MAX_UINT64) {
      throw new Error("The anchor's withdrawal ID memo is not a valid unsigned 64-bit integer.");
    }
    return { memo: raw, memoType: "id" };
  }
  if (type === "hash") {
    if (HEX_HASH_PATTERN.test(raw)) {
      return { memo: raw.toLowerCase(), memoType: "hash" };
    }
    // SEP-24 anchors commonly encode 32-byte hash memos as base64.
    const bytes = Buffer.from(raw, "base64");
    if (bytes.length === 32) {
      return { memo: bytes.toString("hex"), memoType: "hash" };
    }
    throw new Error("The anchor's withdrawal hash memo must be 32 bytes (hex or base64).");
  }
  throw new Error(`Unsupported withdrawal memo type: ${type}`);
}

/**
 * Prepare Send-form fields for a SEP-24 withdrawal once the anchor is waiting
 * for funds (`pending_user_transfer_start`).
 *
 * The returned draft feeds directly into the Lab's existing Send payment flow
 * and SEP-29 memo-required check.
 *
 * @param {object} transfer Transfer record or parsed transaction payload.
 * @param {object} [options]
 * @param {Array<object>} [options.balances] Connected account balances.
 * @returns {{ destination: string, amount: string, assetKey: string, memo: string,
 *   memoType: string, hasTrustline: boolean, missingTrustlineMessage: string|null }}
 */
export function prepareWithdrawalPayment(transfer, { balances = [] } = {}) {
  const destination = String(transfer?.withdrawAnchorAccount ?? "").trim();
  if (
    !StellarSdk.StrKey.isValidEd25519PublicKey(destination) &&
    !StellarSdk.StrKey.isValidMed25519PublicKey(destination)
  ) {
    throw new Error(
      "The anchor has not provided a valid Stellar withdrawal address yet."
    );
  }

  const { memo, memoType } = normaliseWithdrawalMemo(
    transfer?.withdrawMemo,
    transfer?.withdrawMemoType
  );

  const assetCode = String(transfer?.assetCode || "").trim();
  const isNative = !assetCode || assetCode.toLowerCase() === "native" || assetCode.toUpperCase() === "XLM";
  let assetKey = "native";
  let hasTrustline = true;
  let missingTrustlineMessage = null;

  if (!isNative) {
    const match = balances.find((balance) => {
      if (balance.isNative) return false;
      if (String(balance.code || "").toUpperCase() !== assetCode.toUpperCase()) return false;
      return transfer?.assetIssuer ? balance.issuer === transfer.assetIssuer : true;
    });
    if (match) {
      assetKey = match.key || `${match.code}:${match.issuer}`;
      hasTrustline = true;
    } else if (transfer?.assetIssuer && StellarSdk.StrKey.isValidEd25519PublicKey(transfer.assetIssuer)) {
      assetKey = `${assetCode}:${transfer.assetIssuer}`;
      hasTrustline = false;
      missingTrustlineMessage = `Add a trustline for ${assetCode} (${transfer.assetIssuer}) in the Assets tab before sending this withdrawal.`;
    } else {
      assetKey = "native";
      hasTrustline = false;
      missingTrustlineMessage = `Your connected account does not hold a trustline for ${assetCode}. Add the trustline in the Assets tab first.`;
    }
  }

  return {
    destination,
    amount: transfer?.amountIn ? String(transfer.amountIn) : "",
    assetKey,
    memo,
    memoType,
    hasTrustline,
    missingTrustlineMessage,
  };
}
