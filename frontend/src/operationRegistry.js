import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { DEFAULT_NETWORK_ID, NETWORKS } from "./network";
import { formatTrustlineLimit } from "./trustlineLimitFormat";

/**
 * Classic-operation registry for the multi-operation composer.
 *
 * Every entry describes one classic Stellar operation:
 *   - `type`     SDK operation type (also the composer/JSON discriminator)
 *   - `label`    UI heading
 *   - `fields`   field schema the composer UI is generated from
 *   - `build`    validates the entry and returns an SDK operation
 *   - `describe` one-line summary used in the composer list
 *
 * An entry may also carry `source`; every operation passes it to the SDK so
 * per-operation source accounts work everywhere.
 */

export const MAX_COMPOSED_OPERATIONS = 100;
const MAX_ASSET_CODE_LENGTH = 12;
const MAX_DATA_NAME_BYTES = 64;
const MAX_DATA_VALUE_BYTES = 64;
const MAX_HOME_DOMAIN_BYTES = 32;
const MAX_MEMO_TEXT_BYTES = 28;

const ACCOUNT = "account";
const ASSET = "asset";
const AMOUNT = "amount";
const TEXT = "text";
const NUMBER = "number";
const CHECKBOX = "checkbox";
const SELECT = "select";
const PRICE = "price";
const BALANCE_ID = "balanceId";
const POOL_ID = "poolId";

const field = (name, label, kind, extra = {}) => ({
  name,
  label,
  kind,
  ...extra,
});

/** Optional operation-level source, accepted by every operation. */
export const SOURCE_FIELD = field("source", "Source account (optional)", ACCOUNT, {
  required: false,
  placeholder: "G… (defaults to the transaction source)",
  sourceField: true,
});

function isPublicKey(value) {
  return StellarSdk.StrKey.isValidEd25519PublicKey(value);
}

function isMuxedKey(value) {
  return StellarSdk.StrKey.isValidMed25519PublicKey(value);
}

function isAccountAddress(value) {
  return isPublicKey(value) || isMuxedKey(value);
}

function trim(value) {
  return value == null ? "" : String(value).trim();
}

function assertAccount(value, label, { muxed = false } = {}) {
  const text = trim(value);
  if (!text) throw new Error(`${label} is required.`);
  const valid = muxed ? isAccountAddress(text) : isPublicKey(text);
  if (!valid) {
    throw new Error(
      muxed
        ? `${label} must be a valid Stellar public key (G…). A muxed address (M…) is also accepted.`
        : `${label} must be a valid Stellar public key (G…).`
    );
  }
  return text;
}

function assertSource(value) {
  if (value === undefined || value === null || trim(value) === "") return undefined;
  return assertAccount(value, "Source account", { muxed: true });
}

export function normalizeStellarAmount(value, label = "Amount", { allowZero = false } = {}) {
  const text = trim(value);
  if (!text) throw new Error(`${label} is required.`);
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    throw new Error(`${label} must be a positive number with up to 7 decimals.`);
  }
  const [whole, fraction = ""] = text.split(".");
  if (!allowZero && !/[1-9]/.test(whole) && !/[1-9]/.test(fraction)) {
    throw new Error(`${label} must be greater than zero.`);
  }
  return text;
}

function parseAssetString(text, label = "Asset") {
  const value = trim(text);
  if (!value) throw new Error(`${label} is required.`);
  if (/^(xlm|native)$/i.test(value)) return { isNative: true };
  const [code, issuer, ...rest] = value.split(":");
  if (!issuer || rest.length) {
    throw new Error(`${label} must be XLM or CODE:ISSUER.`);
  }
  return parseAsset({ isNative: false, code, issuer }, label);
}

/** Normalize an asset descriptor or "CODE:ISSUER"/"XLM" string. */
export function parseAsset(value, label = "Asset") {
  if (typeof value === "string") return parseAssetString(value, label);
  if (!value || typeof value !== "object") {
    throw new Error(`${label} is required.`);
  }
  if (typeof value.isNative === "function") {
    if (value.isNative()) return { isNative: true };
    return parseAsset(
      { isNative: false, code: value.getCode?.() ?? value.code, issuer: value.getIssuer?.() ?? value.issuer },
      label
    );
  }
  if (value.isNative) return { isNative: true };

  const code = trim(value.code).toUpperCase();
  if (!code) throw new Error(`${label} code is required.`);
  if (code.length > MAX_ASSET_CODE_LENGTH) {
    throw new Error(
      `${label} code must be ${MAX_ASSET_CODE_LENGTH} characters or fewer.`
    );
  }
  const issuer = trim(value.issuer);
  if (!issuer) {
    if (code === "XLM") return { isNative: true };
    throw new Error(`${label} issuer must be a valid Stellar public key (G…).`);
  }
  if (!isPublicKey(issuer)) {
    throw new Error(`${label} issuer must be a valid Stellar public key (G…).`);
  }
  return { isNative: false, code, issuer };
}

function assetDescriptor(value, label = "Asset") {
  return parseAsset(value, label);
}

function toSdkAsset(descriptor) {
  return descriptor.isNative
    ? StellarSdk.Asset.native()
    : new StellarSdk.Asset(descriptor.code, descriptor.issuer);
}

function assetToDescriptor(asset) {
  if (!asset) return { isNative: true };
  if (typeof asset.isNative === "function" && asset.isNative()) {
    return { isNative: true };
  }
  if (asset.isNative === true) return { isNative: true };
  return {
    isNative: false,
    code: String(asset.code ?? asset.getCode?.() ?? "").toUpperCase(),
    issuer: asset.issuer ?? asset.getIssuer?.(),
  };
}

function withSource(params, source) {
  return source ? { ...params, source } : params;
}

function parsePath(value) {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) {
    return value.map((entry, index) => toSdkAsset(parseAsset(entry, `Path asset ${index + 1}`)));
  }
  return String(value)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry, index) => toSdkAsset(parseAsset(entry, `Path asset ${index + 1}`)));
}

function positivePricePart(value, label) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be a positive integer.`);
  }
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number > 2147483647) {
    throw new Error(`${label} exceeds the Stellar price limit.`);
  }
  if (number < 1) throw new Error(`${label} must be a positive integer.`);
  return number;
}

function parsePrice(value, label = "Price") {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const isFractionLabel = label === "Price";
    const n = positivePricePart(
      value.n,
      isFractionLabel ? "Price numerator" : `${label} numerator`
    );
    const d = positivePricePart(
      value.d,
      isFractionLabel ? "Price denominator" : `${label} denominator`
    );
    return { n, d };
  }
  const text = trim(value);
  if (!text) throw new Error(`${label} is required.`);
  if (/^\d+\/\d+$/.test(text)) {
    const [n, d] = text.split("/").map(Number);
    if (n <= 0 || d <= 0 || n > 2147483647 || d > 2147483647) {
      throw new Error(`${label} must be greater than zero.`);
    }
    return { n, d };
  }
  if (!/^\d+(\.\d+)?$/.test(text) || !/[1-9]/.test(text)) {
    throw new Error(`${label} must be greater than zero.`);
  }
  if (Number(text) > 2147483647) {
    throw new Error(`${label} exceeds the Stellar price limit.`);
  }
  return text;
}

function parseInteger(value, label, { min = 0, max = 2147483647 } = {}) {
  const text = trim(value);
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be a whole number.`);
  }
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${label} must be between ${min} and ${max}.`);
  }
  return number;
}

function parseOptionalInteger(value, label, limits) {
  if (value === undefined || value === null || trim(value) === "") return undefined;
  return parseInteger(value, label, limits);
}

function normalizePoolId(value) {
  const id = trim(value).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(id)) {
    throw new Error("Pool ID must be 64 hexadecimal characters.");
  }
  return id;
}

export function normalizeBalanceId(value) {
  const id = trim(value);
  if (!/^([0-9a-fA-F]{72}|B[1-9A-HJ-NP-Za-km-z]{55})$/.test(id)) {
    throw new Error("A valid claimable balance ID is required.");
  }
  return id.startsWith("B")
    ? StellarSdk.StrKey.decodeClaimableBalance(id).toString("hex")
    : id.toLowerCase();
}

function buildClaimPredicate(mode = "unconditional", ledgerTime = "") {
  if (!mode || mode === "unconditional") {
    return StellarSdk.Claimant.predicateUnconditional();
  }
  const normalized = trim(ledgerTime);
  if (!/^\d+$/.test(normalized)) {
    throw new Error("Ledger time must be a non-negative Unix timestamp.");
  }
  const before = StellarSdk.Claimant.predicateBeforeAbsoluteTime(normalized);
  if (mode === "notBefore") return StellarSdk.Claimant.predicateNot(before);
  if (mode === "notAfter") return before;
  throw new Error(`Unsupported claim predicate: ${mode}`);
}

function predicateToFields(predicate) {
  if (!predicate) return { predicateMode: "unconditional" };
  const name = predicate._switch?.name ?? predicate.switch?.()?.name;
  if (name === "claimPredicateUnconditional") {
    return { predicateMode: "unconditional" };
  }
  const valueOf = (node) => {
    const v = node?._value;
    return v == null ? "" : String(v);
  };
  const beforeTime = (node) => {
    const time = node?._value ?? node?.absBefore?.();
    return time == null ? "" : time.toString();
  };
  if (name === "claimPredicateBeforeAbsoluteTime") {
    return { predicateMode: "notAfter", ledgerTime: beforeTime(predicate) };
  }
  if (name === "claimPredicateNot") {
    const inner = predicate._value;
    const innerName = inner?._switch?.name;
    if (innerName === "claimPredicateBeforeAbsoluteTime") {
      return { predicateMode: "notBefore", ledgerTime: beforeTime(inner) };
    }
  }
  // Fall back to a best-effort representation; builder will reject unknown modes.
  return { predicateMode: valueOf(predicate) || "unsupported" };
}

function buildClaimants(entry) {
  if (Array.isArray(entry.claimants) && entry.claimants.length > 0) {
    return entry.claimants.map((claimant, index) => {
      const destination = assertAccount(
        claimant.destination ?? claimant.claimant,
        `Claimant ${index + 1}`,
        { muxed: false }
      );
      return new StellarSdk.Claimant(
        destination,
        buildClaimPredicate(claimant.predicateMode ?? claimant.mode, claimant.ledgerTime)
      );
    });
  }
  const destination = assertAccount(entry.claimant, "Claimant");
  return [
    new StellarSdk.Claimant(
      destination,
      buildClaimPredicate(entry.predicateMode, entry.ledgerTime)
    ),
  ];
}

function validateManageDataValue(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    if (value.length > MAX_DATA_VALUE_BYTES) {
      throw new Error("Data entry value must be 64 UTF-8 bytes or fewer.");
    }
    return Buffer.from(value);
  }
  const text = String(value);
  if (new TextEncoder().encode(text).length > MAX_DATA_VALUE_BYTES) {
    throw new Error("Data entry value must be 64 UTF-8 bytes or fewer.");
  }
  return text;
}

function buildChangeTrust(entry, source) {
  const limit = formatTrustlineLimit(entry.limit).formatted;
  if (entry.poolAssetA || entry.poolAssetB || entry.liquidityPoolId) {
    const assetA = assetDescriptor(entry.poolAssetA ?? entry.assetA, "Pool asset A");
    const assetB = assetDescriptor(entry.poolAssetB ?? entry.assetB, "Pool asset B");
    const fee = parseInteger(entry.poolFee ?? 30, "Pool fee", { min: 1, max: 2147483647 });
    const line = new StellarSdk.LiquidityPoolAsset(
      toSdkAsset(assetA),
      toSdkAsset(assetB),
      fee
    );
    return StellarSdk.Operation.changeTrust(
      withSource({ asset: line, limit }, source)
    );
  }
  const code = trim(entry.code).toUpperCase();
  if (!code) throw new Error("Asset code is required.");
  if (code.length > MAX_ASSET_CODE_LENGTH) {
    throw new Error("Asset code must be 1–12 characters.");
  }
  const issuer = assertAccount(entry.issuer, "Issuer");
  return StellarSdk.Operation.changeTrust(
    withSource({ asset: new StellarSdk.Asset(code, issuer), limit }, source)
  );
}

function buildSetOptions(entry, source) {
  const params = {};
  if (entry.homeDomain !== undefined && entry.homeDomain !== null) {
    const domain = trim(entry.homeDomain);
    if (new TextEncoder().encode(domain).length > MAX_HOME_DOMAIN_BYTES) {
      throw new Error(`Home domain must be ${MAX_HOME_DOMAIN_BYTES} bytes or fewer.`);
    }
    params.homeDomain = domain;
  }
  if (entry.inflationDest !== undefined && trim(entry.inflationDest)) {
    params.inflationDest = assertAccount(entry.inflationDest, "Inflation destination");
  }
  const masterWeight = parseOptionalInteger(entry.masterWeight, "Master weight", { min: 0, max: 255 });
  const lowThreshold = parseOptionalInteger(entry.lowThreshold, "Low threshold", { min: 0, max: 255 });
  const medThreshold = parseOptionalInteger(entry.medThreshold, "Medium threshold", { min: 0, max: 255 });
  const highThreshold = parseOptionalInteger(entry.highThreshold, "High threshold", { min: 0, max: 255 });
  const clearFlags = parseOptionalInteger(entry.clearFlags, "Clear flags", { min: 0, max: 7 });
  const setFlags = parseOptionalInteger(entry.setFlags, "Set flags", { min: 0, max: 7 });
  if (masterWeight !== undefined) params.masterWeight = masterWeight;
  if (lowThreshold !== undefined) params.lowThreshold = lowThreshold;
  if (medThreshold !== undefined) params.medThreshold = medThreshold;
  if (highThreshold !== undefined) params.highThreshold = highThreshold;
  if (clearFlags !== undefined) params.clearFlags = clearFlags;
  if (setFlags !== undefined) params.setFlags = setFlags;

  if (entry.signerAddress !== undefined && trim(entry.signerAddress)) {
    const address = assertAccount(entry.signerAddress, "Signer");
    const weight = parseOptionalInteger(entry.signerWeight ?? 0, "Signer weight", { min: 0, max: 255 });
    params.signer = { ed25519PublicKey: address, weight: weight ?? 0 };
  } else if (entry.signer && typeof entry.signer === "object") {
    const address = entry.signer.ed25519PublicKey ?? entry.signer.address;
    if (address) {
      params.signer = {
        ed25519PublicKey: assertAccount(address, "Signer"),
        weight: parseOptionalInteger(entry.signer.weight ?? 0, "Signer weight", { min: 0, max: 255 }),
      };
    }
  }

  if (Object.keys(params).length === 0) {
    throw new Error("Choose at least one setOptions field to change.");
  }
  return StellarSdk.Operation.setOptions(withSource(params, source));
}

function buildAllowTrust(entry, source) {
  const trustor = assertAccount(entry.trustor, "Trustor");
  const code = trim(entry.assetCode ?? entry.code).toUpperCase();
  if (!code || code.length > MAX_ASSET_CODE_LENGTH) {
    throw new Error("Asset code must be 1–12 characters.");
  }
  const authorize = Boolean(entry.authorize);
  return StellarSdk.Operation.allowTrust(
    withSource({ trustor, assetCode: code, authorize }, source)
  );
}

function buildSetTrustLineFlags(entry, source) {
  const trustor = assertAccount(entry.trustor, "Trustor");
  const asset = toSdkAsset(assetDescriptor(entry.asset, "Asset"));
  const rawFlags = entry.flags && typeof entry.flags === "object" ? entry.flags : {};
  const flags = {};
  const keys = ["authorized", "authorizedToMaintainLiabilities", "clawbackEnabled"];
  for (const key of keys) {
    if (rawFlags[key] !== undefined) flags[key] = Boolean(rawFlags[key]);
  }
  // Also accept boolean field names directly.
  for (const key of keys) {
    if (entry[key] !== undefined && rawFlags[key] === undefined) {
      flags[key] = Boolean(entry[key]);
    }
  }
  if (Object.keys(flags).length === 0) {
    throw new Error("Choose at least one trustline flag.");
  }
  return StellarSdk.Operation.setTrustLineFlags(
    withSource({ trustor, asset, flags }, source)
  );
}

function buildRevokeSponsorship(entry, source) {
  const entryType = entry.entryType ?? inferRevokeEntryType(entry);
  if (entryType === "account") {
    return StellarSdk.Operation.revokeAccountSponsorship(
      withSource({ account: assertAccount(entry.account, "Account") }, source)
    );
  }
  if (entryType === "trustline") {
    return StellarSdk.Operation.revokeTrustlineSponsorship(
      withSource(
        {
          account: assertAccount(entry.account, "Account"),
          asset: toSdkAsset(assetDescriptor(entry.asset, "Asset")),
        },
        source
      )
    );
  }
  if (entryType === "offer") {
    return StellarSdk.Operation.revokeOfferSponsorship(
      withSource(
        {
          seller: assertAccount(entry.seller ?? entry.account, "Seller"),
          offerId: trim(entry.offerId),
        },
        source
      )
    );
  }
  if (entryType === "data") {
    const name = trim(entry.name);
    if (!name) throw new Error("Data entry name is required.");
    return StellarSdk.Operation.revokeDataSponsorship(
      withSource(
        { account: assertAccount(entry.account, "Account"), name },
        source
      )
    );
  }
  if (entryType === "claimableBalance") {
    return StellarSdk.Operation.revokeClaimableBalanceSponsorship(
      withSource({ balanceId: normalizeBalanceId(entry.balanceId) }, source)
    );
  }
  if (entryType === "liquidityPool") {
    return StellarSdk.Operation.revokeLiquidityPoolSponsorship(
      withSource({ liquidityPoolId: normalizePoolId(entry.liquidityPoolId) }, source)
    );
  }
  if (entryType === "signer") {
    const signer = normalizeSignerAddress(entry.signer);
    return StellarSdk.Operation.revokeSignerSponsorship(
      withSource(
        {
          account: assertAccount(entry.account, "Account"),
          signer: { ed25519PublicKey: signer },
        },
        source
      )
    );
  }
  throw new Error(`Unsupported sponsorship entry type: ${entryType ?? "(missing)"}`);
}

function inferRevokeEntryType(entry) {
  if (entry.entryType) return entry.entryType;
  if (entry.asset) return "trustline";
  if (entry.offerId) return "offer";
  if (entry.balanceId) return "claimableBalance";
  if (entry.liquidityPoolId) return "liquidityPool";
  if (entry.signer) return "signer";
  if (entry.name) return "data";
  if (entry.account) return "account";
  return undefined;
}

function normalizeSignerAddress(signer) {
  if (typeof signer === "string") {
    const text = trim(signer);
    if (isPublicKey(text)) return text;
    try {
      const parsed = JSON.parse(text);
      const key = parsed?.ed25519PublicKey ?? parsed?.address;
      if (key) return assertAccount(key, "Signer");
    } catch {
      /* fall through */
    }
  }
  if (signer && typeof signer === "object") {
    const key = signer.ed25519PublicKey ?? signer.address;
    if (key) return assertAccount(key, "Signer");
  }
  throw new Error("Signer must be a valid Stellar public key (G…).");
}

const CLAIM_PREDICATE_OPTIONS = [
  { value: "unconditional", label: "Unconditional" },
  { value: "notBefore", label: "Not before (ledger time)" },
  { value: "notAfter", label: "Not after (ledger time)" },
];

const REVOKE_ENTRY_OPTIONS = [
  { value: "trustline", label: "Trustline" },
  { value: "account", label: "Account" },
  { value: "offer", label: "Offer" },
  { value: "data", label: "Data entry" },
  { value: "claimableBalance", label: "Claimable balance" },
  { value: "liquidityPool", label: "Liquidity pool" },
  { value: "signer", label: "Signer" },
];

export const OPERATION_DEFINITIONS = {
  createAccount: {
    type: "createAccount",
    label: "Create account",
    fields: [
      field("destination", "Destination", ACCOUNT, { required: true, placeholder: "G…" }),
      field("startingBalance", "Starting balance (XLM)", AMOUNT, {
        required: true,
        placeholder: "e.g. 1",
      }),
    ],
    build(entry, source) {
      const destination = assertAccount(entry.destination, "Destination");
      const startingBalance = normalizeStellarAmount(
        entry.startingBalance,
        "Starting balance",
        { allowZero: true }
      );
      return StellarSdk.Operation.createAccount(
        withSource({ destination, startingBalance }, source)
      );
    },
    describe(entry) {
      return `Create account · ${entry.destination} · ${entry.startingBalance} XLM`;
    },
  },

  payment: {
    type: "payment",
    label: "Payment",
    fields: [
      field("destination", "Destination", ACCOUNT, {
        required: true,
        placeholder: "G… or M…",
      }),
      field("asset", "Asset", ASSET, { required: true, placeholder: "XLM or CODE:ISSUER" }),
      field("amount", "Amount", AMOUNT, { required: true, placeholder: "e.g. 10" }),
    ],
    build(entry, source) {
      const destination = assertAccount(entry.destination, "Destination", { muxed: true });
      const asset = toSdkAsset(assetDescriptor(entry.asset ?? { isNative: true }, "Asset"));
      const amount = normalizeStellarAmount(entry.amount);
      return StellarSdk.Operation.payment(
        withSource({ destination, asset, amount }, source)
      );
    },
    describe(entry) {
      const asset = assetLabel(entry.asset);
      return `Payment · ${entry.amount} ${asset} to ${shorten(entry.destination)}`;
    },
  },

  pathPaymentStrictSend: {
    type: "pathPaymentStrictSend",
    label: "Path payment (strict send)",
    fields: [
      field("sendAsset", "Send asset", ASSET, { required: true, placeholder: "XLM or CODE:ISSUER" }),
      field("sendAmount", "Send amount", AMOUNT, { required: true }),
      field("destination", "Destination", ACCOUNT, { required: true, placeholder: "G… or M…" }),
      field("destAsset", "Destination asset", ASSET, { required: true }),
      field("destMin", "Minimum received", AMOUNT, { required: true }),
      field("path", "Intermediate path (optional)", TEXT, {
        required: false,
        placeholder: "XLM, USDC:G…",
      }),
    ],
    build(entry, source) {
      const sendAsset = toSdkAsset(assetDescriptor(entry.sendAsset, "Send asset"));
      const sendAmount = normalizeStellarAmount(entry.sendAmount, "Send amount");
      const destination = assertAccount(entry.destination, "Destination", { muxed: true });
      const destAsset = toSdkAsset(assetDescriptor(entry.destAsset, "Destination asset"));
      const destMin = normalizeStellarAmount(entry.destMin, "Minimum received");
      return StellarSdk.Operation.pathPaymentStrictSend(
        withSource(
          {
            sendAsset,
            sendAmount,
            destination,
            destAsset,
            destMin,
            path: parsePath(entry.path),
          },
          source
        )
      );
    },
    describe(entry) {
      return `Path payment send · ${entry.sendAmount} ${assetLabel(entry.sendAsset)} → ${assetLabel(entry.destAsset)}`;
    },
  },

  pathPaymentStrictReceive: {
    type: "pathPaymentStrictReceive",
    label: "Path payment (strict receive)",
    fields: [
      field("sendAsset", "Send asset", ASSET, { required: true, placeholder: "XLM or CODE:ISSUER" }),
      field("sendMax", "Maximum sent", AMOUNT, { required: true }),
      field("destination", "Destination", ACCOUNT, { required: true, placeholder: "G… or M…" }),
      field("destAsset", "Destination asset", ASSET, { required: true }),
      field("destAmount", "Destination amount", AMOUNT, { required: true }),
      field("path", "Intermediate path (optional)", TEXT, {
        required: false,
        placeholder: "XLM, USDC:G…",
      }),
    ],
    build(entry, source) {
      const sendAsset = toSdkAsset(assetDescriptor(entry.sendAsset, "Send asset"));
      const sendMax = normalizeStellarAmount(entry.sendMax, "Maximum sent");
      const destination = assertAccount(entry.destination, "Destination", { muxed: true });
      const destAsset = toSdkAsset(assetDescriptor(entry.destAsset, "Destination asset"));
      const destAmount = normalizeStellarAmount(entry.destAmount, "Destination amount");
      return StellarSdk.Operation.pathPaymentStrictReceive(
        withSource(
          {
            sendAsset,
            sendMax,
            destination,
            destAsset,
            destAmount,
            path: parsePath(entry.path),
          },
          source
        )
      );
    },
    describe(entry) {
      return `Path payment receive · ${entry.destAmount} ${assetLabel(entry.destAsset)} from ${assetLabel(entry.sendAsset)}`;
    },
  },

  manageSellOffer: {
    type: "manageSellOffer",
    label: "Manage sell offer",
    fields: [
      field("selling", "Selling asset", ASSET, { required: true }),
      field("buying", "Buying asset", ASSET, { required: true }),
      field("amount", "Amount to sell (0 cancels)", AMOUNT, {
        required: true,
        allowZero: true,
      }),
      field("price", "Price", PRICE, { required: true, placeholder: "e.g. 0.5 or 1/2" }),
      field("offerId", "Offer ID (optional, 0 = new)", TEXT, {
        required: false,
        placeholder: "0",
        defaultValue: "0",
      }),
    ],
    build(entry, source) {
      const selling = toSdkAsset(assetDescriptor(entry.selling, "Selling asset"));
      const buying = toSdkAsset(assetDescriptor(entry.buying, "Buying asset"));
      if (selling.toString() === buying.toString()) {
        throw new Error("Selling and buying assets must be different.");
      }
      const amount = normalizeStellarAmount(entry.amount, "Amount", { allowZero: true });
      const price = parsePrice(entry.price);
      const offerId = trim(entry.offerId || "0");
      if (!/^\d+$/.test(offerId)) throw new Error("Offer ID must be a whole number.");
      return StellarSdk.Operation.manageSellOffer(
        withSource({ selling, buying, amount, price, offerId }, source)
      );
    },
    describe(entry) {
      return `Sell offer · ${entry.amount} ${assetLabel(entry.selling)} for ${assetLabel(entry.buying)} @ ${priceLabel(entry.price)}`;
    },
  },

  manageBuyOffer: {
    type: "manageBuyOffer",
    label: "Manage buy offer",
    fields: [
      field("selling", "Selling asset", ASSET, { required: true }),
      field("buying", "Buying asset", ASSET, { required: true }),
      field("buyAmount", "Amount to buy (0 cancels)", AMOUNT, {
        required: true,
        allowZero: true,
      }),
      field("price", "Price", PRICE, { required: true, placeholder: "e.g. 0.5 or 1/2" }),
      field("offerId", "Offer ID (optional, 0 = new)", TEXT, {
        required: false,
        placeholder: "0",
        defaultValue: "0",
      }),
    ],
    build(entry, source) {
      const selling = toSdkAsset(assetDescriptor(entry.selling, "Selling asset"));
      const buying = toSdkAsset(assetDescriptor(entry.buying, "Buying asset"));
      if (selling.toString() === buying.toString()) {
        throw new Error("Selling and buying assets must be different.");
      }
      const buyAmount = normalizeStellarAmount(entry.buyAmount, "Buy amount", { allowZero: true });
      const price = parsePrice(entry.price);
      const offerId = trim(entry.offerId || "0");
      if (!/^\d+$/.test(offerId)) throw new Error("Offer ID must be a whole number.");
      return StellarSdk.Operation.manageBuyOffer(
        withSource({ selling, buying, buyAmount, price, offerId }, source)
      );
    },
    describe(entry) {
      return `Buy offer · ${entry.buyAmount} ${assetLabel(entry.buying)} with ${assetLabel(entry.selling)} @ ${priceLabel(entry.price)}`;
    },
  },

  createPassiveSellOffer: {
    type: "createPassiveSellOffer",
    label: "Create passive sell offer",
    fields: [
      field("selling", "Selling asset", ASSET, { required: true }),
      field("buying", "Buying asset", ASSET, { required: true }),
      field("amount", "Amount to sell", AMOUNT, { required: true }),
      field("price", "Price", PRICE, { required: true, placeholder: "e.g. 0.5 or 1/2" }),
    ],
    build(entry, source) {
      const selling = toSdkAsset(assetDescriptor(entry.selling, "Selling asset"));
      const buying = toSdkAsset(assetDescriptor(entry.buying, "Buying asset"));
      if (selling.toString() === buying.toString()) {
        throw new Error("Selling and buying assets must be different.");
      }
      const amount = normalizeStellarAmount(entry.amount);
      const price = parsePrice(entry.price);
      return StellarSdk.Operation.createPassiveSellOffer(
        withSource({ selling, buying, amount, price }, source)
      );
    },
    describe(entry) {
      return `Passive sell offer · ${entry.amount} ${assetLabel(entry.selling)} for ${assetLabel(entry.buying)}`;
    },
  },

  setOptions: {
    type: "setOptions",
    label: "Set options",
    fields: [
      field("homeDomain", "Home domain (optional)", TEXT, { required: false, placeholder: "example.com" }),
      field("inflationDest", "Inflation destination (optional)", ACCOUNT, { required: false }),
      field("masterWeight", "Master weight (0–255)", NUMBER, { required: false }),
      field("lowThreshold", "Low threshold (0–255)", NUMBER, { required: false }),
      field("medThreshold", "Medium threshold (0–255)", NUMBER, { required: false }),
      field("highThreshold", "High threshold (0–255)", NUMBER, { required: false }),
      field("setFlags", "Set flags bitmask (0–7)", NUMBER, { required: false }),
      field("clearFlags", "Clear flags bitmask (0–7)", NUMBER, { required: false }),
      field("signerAddress", "Signer address (optional)", ACCOUNT, { required: false }),
      field("signerWeight", "Signer weight (0–255)", NUMBER, { required: false }),
    ],
    build(entry, source) {
      return buildSetOptions(entry, source);
    },
    describe(entry) {
      const changes = Object.entries(entry)
        .filter(([key, value]) =>
          !["type", "source", "id"].includes(key) && value !== "" && value != null
        )
        .map(([key, value]) => `${key}=${value}`);
      return `Set options · ${changes.join(", ") || "(none)"}`;
    },
  },

  changeTrust: {
    type: "changeTrust",
    label: "Change trust",
    fields: [
      field("code", "Asset code (asset trustline)", TEXT, {
        required: false,
        placeholder: "USDC",
      }),
      field("issuer", "Issuer (asset trustline)", ACCOUNT, { required: false }),
      field("poolAssetA", "Pool asset A (pool share)", ASSET, { required: false }),
      field("poolAssetB", "Pool asset B (pool share)", ASSET, { required: false }),
      field("poolFee", "Pool fee in bps (e.g. 30)", NUMBER, { required: false, placeholder: "30" }),
      field("limit", "Limit (0 removes the trustline)", TEXT, {
        required: false,
        placeholder: "1000000",
        defaultValue: "1000000",
      }),
    ],
    build(entry, source) {
      return buildChangeTrust(entry, source);
    },
    describe(entry) {
      if (entry.poolAssetA || entry.poolAssetB) {
        return `Change trust · pool ${assetLabel(entry.poolAssetA)}/${assetLabel(entry.poolAssetB)} · limit ${entry.limit ?? "default"}`;
      }
      return `Change trust · ${entry.code} · limit ${entry.limit ?? "default"}`;
    },
  },

  allowTrust: {
    type: "allowTrust",
    label: "Allow trust",
    fields: [
      field("trustor", "Holder account", ACCOUNT, { required: true }),
      field("assetCode", "Asset code", TEXT, { required: true, placeholder: "USDC" }),
      field("authorize", "Authorize this trustline", CHECKBOX, {
        required: false,
        defaultValue: true,
      }),
    ],
    build(entry, source) {
      return buildAllowTrust(entry, source);
    },
    describe(entry) {
      return `Allow trust · ${entry.assetCode} for ${shorten(entry.trustor)} · ${entry.authorize ? "authorize" : "revoke"}`;
    },
  },

  setTrustLineFlags: {
    type: "setTrustLineFlags",
    label: "Set trustline flags",
    fields: [
      field("trustor", "Holder account", ACCOUNT, { required: true }),
      field("asset", "Asset", ASSET, { required: true, placeholder: "CODE:ISSUER" }),
      field("authorized", "Authorized", CHECKBOX, { required: false }),
      field("authorizedToMaintainLiabilities", "Authorized to maintain liabilities", CHECKBOX, { required: false }),
      field("clawbackEnabled", "Clawback enabled", CHECKBOX, { required: false }),
    ],
    build(entry, source) {
      return buildSetTrustLineFlags(entry, source);
    },
    describe(entry) {
      return `Set trustline flags · ${shorten(entry.trustor)} · ${assetLabel(entry.asset)}`;
    },
  },

  accountMerge: {
    type: "accountMerge",
    label: "Account merge",
    fields: [
      field("destination", "Destination", ACCOUNT, { required: true, placeholder: "G…" }),
    ],
    build(entry, source) {
      const destination = assertAccount(entry.destination, "Destination");
      return StellarSdk.Operation.accountMerge(withSource({ destination }, source));
    },
    describe(entry) {
      return `Account merge → ${shorten(entry.destination)}`;
    },
  },

  manageData: {
    type: "manageData",
    label: "Manage data",
    fields: [
      field("name", "Data entry name", TEXT, { required: true, placeholder: "invoice" }),
      field("value", "Value (optional)", TEXT, { required: false }),
      field("delete", "Delete this data entry", CHECKBOX, { required: false }),
    ],
    build(entry, source) {
      const name = String(entry.name ?? "").trim();
      if (!name) throw new Error("Data entry name is required.");
      if (new TextEncoder().encode(name).length > MAX_DATA_NAME_BYTES) {
        throw new Error("Data entry name must be 64 UTF-8 bytes or fewer.");
      }
      let value;
      if (entry.delete === true) {
        value = null;
      } else if (entry.valueHex !== undefined) {
        const hex = trim(entry.valueHex);
        if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
          throw new Error("Data entry hex value must be an even number of hexadecimal characters.");
        }
        value = validateManageDataValue(Buffer.from(hex, "hex"));
      } else {
        value = validateManageDataValue(entry.value ?? null);
      }
      return StellarSdk.Operation.manageData(withSource({ name, value }, source));
    },
    describe(entry) {
      if (entry.delete) return `Manage data · ${entry.name} (delete)`;
      const value = entry.value ? ` = ${entry.value}` : entry.valueHex ? ` = 0x${entry.valueHex}` : " (delete)";
      return `Manage data · ${entry.name}${value}`;
    },
  },

  bumpSequence: {
    type: "bumpSequence",
    label: "Bump sequence",
    fields: [
      field("bumpTo", "Bump to sequence", TEXT, {
        required: true,
        placeholder: "Unsigned 64-bit integer",
      }),
    ],
    build(entry, source) {
      const bumpTo = trim(entry.bumpTo);
      if (!/^\d{1,20}$/.test(bumpTo) || BigInt(bumpTo) > 18446744073709551615n) {
        throw new Error("Bump-to sequence must be an unsigned 64-bit integer.");
      }
      return StellarSdk.Operation.bumpSequence(withSource({ bumpTo }, source));
    },
    describe(entry) {
      return `Bump sequence to ${entry.bumpTo}`;
    },
  },

  createClaimableBalance: {
    type: "createClaimableBalance",
    label: "Create claimable balance",
    fields: [
      field("asset", "Asset", ASSET, { required: true, placeholder: "XLM or CODE:ISSUER" }),
      field("amount", "Amount", AMOUNT, { required: true }),
      field("claimant", "Claimant", ACCOUNT, { required: true, placeholder: "G…" }),
      field("predicateMode", "Predicate", SELECT, {
        required: false,
        options: CLAIM_PREDICATE_OPTIONS,
        defaultValue: "unconditional",
      }),
      field("ledgerTime", "Ledger time (Unix seconds, for timed predicates)", TEXT, {
        required: false,
      }),
    ],
    build(entry, source) {
      const asset = toSdkAsset(assetDescriptor(entry.asset, "Asset"));
      const amount = normalizeStellarAmount(entry.amount);
      const claimants = buildClaimants(entry);
      return StellarSdk.Operation.createClaimableBalance(
        withSource({ asset, amount, claimants }, source)
      );
    },
    describe(entry) {
      return `Create claimable balance · ${entry.amount} ${assetLabel(entry.asset)} for ${shorten(entry.claimant)}`;
    },
  },

  claimClaimableBalance: {
    type: "claimClaimableBalance",
    label: "Claim claimable balance",
    fields: [
      field("balanceId", "Balance ID", BALANCE_ID, {
        required: true,
        placeholder: "72 hex characters or B…",
      }),
    ],
    build(entry, source) {
      return StellarSdk.Operation.claimClaimableBalance(
        withSource({ balanceId: normalizeBalanceId(entry.balanceId) }, source)
      );
    },
    describe(entry) {
      return `Claim claimable balance · ${shorten(entry.balanceId)}`;
    },
  },

  beginSponsoringFutureReserves: {
    type: "beginSponsoringFutureReserves",
    label: "Begin sponsoring future reserves",
    fields: [
      field("sponsoredId", "Sponsored account", ACCOUNT, { required: true, placeholder: "G…" }),
    ],
    build(entry, source) {
      const sponsoredId = assertAccount(entry.sponsoredId, "Sponsored account");
      return StellarSdk.Operation.beginSponsoringFutureReserves(
        withSource({ sponsoredId }, source)
      );
    },
    describe(entry) {
      return `Begin sponsoring · ${shorten(entry.sponsoredId)}`;
    },
  },

  endSponsoringFutureReserves: {
    type: "endSponsoringFutureReserves",
    label: "End sponsoring future reserves",
    fields: [],
    build(entry, source) {
      return StellarSdk.Operation.endSponsoringFutureReserves(withSource({}, source));
    },
    describe() {
      return "End sponsoring future reserves";
    },
  },

  revokeSponsorship: {
    type: "revokeSponsorship",
    label: "Revoke sponsorship",
    fields: [
      field("entryType", "Entry type", SELECT, {
        required: true,
        options: REVOKE_ENTRY_OPTIONS,
        defaultValue: "trustline",
      }),
      field("account", "Account (or trustline holder)", ACCOUNT, { required: false }),
      field("asset", "Asset (trustline)", ASSET, { required: false, placeholder: "CODE:ISSUER" }),
      field("seller", "Seller (offer)", ACCOUNT, { required: false }),
      field("offerId", "Offer ID", TEXT, { required: false }),
      field("name", "Data entry name", TEXT, { required: false }),
      field("balanceId", "Claimable balance ID", BALANCE_ID, { required: false }),
      field("liquidityPoolId", "Liquidity pool ID", POOL_ID, { required: false }),
      field("signer", "Signer account", ACCOUNT, { required: false }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship(entry, source);
    },
    describe(entry) {
      const entryType = entry.entryType ?? inferRevokeEntryType(entry);
      return `Revoke sponsorship · ${entryType ?? "entry"}`;
    },
  },

  revokeAccountSponsorship: {
    type: "revokeAccountSponsorship",
    label: "Revoke account sponsorship",
    ui: false,
    fields: [
      field("account", "Account", ACCOUNT, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "account" }, source);
    },
    describe(entry) {
      return `Revoke account sponsorship · ${shorten(entry.account)}`;
    },
  },

  revokeTrustlineSponsorship: {
    type: "revokeTrustlineSponsorship",
    label: "Revoke trustline sponsorship",
    ui: false,
    fields: [
      field("account", "Account", ACCOUNT, { required: true }),
      field("asset", "Asset", ASSET, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "trustline" }, source);
    },
    describe(entry) {
      return `Revoke trustline sponsorship · ${shorten(entry.account)}`;
    },
  },

  revokeOfferSponsorship: {
    type: "revokeOfferSponsorship",
    label: "Revoke offer sponsorship",
    ui: false,
    fields: [
      field("seller", "Seller", ACCOUNT, { required: true }),
      field("offerId", "Offer ID", TEXT, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "offer" }, source);
    },
    describe(entry) {
      return `Revoke offer sponsorship · ${entry.offerId}`;
    },
  },

  revokeDataSponsorship: {
    type: "revokeDataSponsorship",
    label: "Revoke data sponsorship",
    ui: false,
    fields: [
      field("account", "Account", ACCOUNT, { required: true }),
      field("name", "Data entry name", TEXT, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "data" }, source);
    },
    describe(entry) {
      return `Revoke data sponsorship · ${entry.name}`;
    },
  },

  revokeClaimableBalanceSponsorship: {
    type: "revokeClaimableBalanceSponsorship",
    label: "Revoke claimable balance sponsorship",
    ui: false,
    fields: [
      field("balanceId", "Balance ID", BALANCE_ID, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "claimableBalance" }, source);
    },
    describe(entry) {
      return `Revoke claimable balance sponsorship · ${shorten(entry.balanceId)}`;
    },
  },

  revokeLiquidityPoolSponsorship: {
    type: "revokeLiquidityPoolSponsorship",
    label: "Revoke liquidity pool sponsorship",
    ui: false,
    fields: [
      field("liquidityPoolId", "Liquidity pool ID", POOL_ID, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "liquidityPool" }, source);
    },
    describe(entry) {
      return `Revoke liquidity pool sponsorship · ${shorten(entry.liquidityPoolId)}`;
    },
  },

  revokeSignerSponsorship: {
    type: "revokeSignerSponsorship",
    label: "Revoke signer sponsorship",
    ui: false,
    fields: [
      field("account", "Account", ACCOUNT, { required: true }),
      field("signer", "Signer", ACCOUNT, { required: true }),
    ],
    build(entry, source) {
      return buildRevokeSponsorship({ ...entry, entryType: "signer" }, source);
    },
    describe(entry) {
      return `Revoke signer sponsorship · ${shorten(entry.account)}`;
    },
  },

  clawback: {
    type: "clawback",
    label: "Clawback",
    fields: [
      field("asset", "Asset", ASSET, { required: true, placeholder: "CODE:ISSUER" }),
      field("from", "Holder account", ACCOUNT, { required: true }),
      field("amount", "Amount", AMOUNT, { required: true }),
    ],
    build(entry, source) {
      const asset = toSdkAsset(assetDescriptor(entry.asset, "Asset"));
      const from = assertAccount(entry.from, "Holder account");
      const amount = normalizeStellarAmount(entry.amount, "Clawback amount");
      return StellarSdk.Operation.clawback(
        withSource({ asset, from, amount }, source)
      );
    },
    describe(entry) {
      return `Clawback · ${entry.amount} ${assetLabel(entry.asset)} from ${shorten(entry.from)}`;
    },
  },

  clawbackClaimableBalance: {
    type: "clawbackClaimableBalance",
    label: "Clawback claimable balance",
    fields: [
      field("balanceId", "Balance ID", BALANCE_ID, {
        required: true,
        placeholder: "72 hex characters or B…",
      }),
    ],
    build(entry, source) {
      return StellarSdk.Operation.clawbackClaimableBalance(
        withSource({ balanceId: normalizeBalanceId(entry.balanceId) }, source)
      );
    },
    describe(entry) {
      return `Clawback claimable balance · ${shorten(entry.balanceId)}`;
    },
  },

  liquidityPoolDeposit: {
    type: "liquidityPoolDeposit",
    label: "Liquidity pool deposit",
    fields: [
      field("liquidityPoolId", "Liquidity pool ID", POOL_ID, { required: true }),
      field("maxAmountA", "Maximum amount A", AMOUNT, { required: true }),
      field("maxAmountB", "Maximum amount B", AMOUNT, { required: true }),
      field("minPrice", "Minimum price", PRICE, { required: true, placeholder: "e.g. 0.5" }),
      field("maxPrice", "Maximum price", PRICE, { required: true, placeholder: "e.g. 2" }),
    ],
    build(entry, source) {
      const liquidityPoolId = normalizePoolId(entry.liquidityPoolId);
      const maxAmountA = normalizeStellarAmount(entry.maxAmountA, "Maximum amount A");
      const maxAmountB = normalizeStellarAmount(entry.maxAmountB, "Maximum amount B");
      const minPrice = parsePrice(entry.minPrice, "Minimum price");
      const maxPrice = parsePrice(entry.maxPrice, "Maximum price");
      return StellarSdk.Operation.liquidityPoolDeposit(
        withSource(
          { liquidityPoolId, maxAmountA, maxAmountB, minPrice, maxPrice },
          source
        )
      );
    },
    describe(entry) {
      return `Liquidity pool deposit · ${shorten(entry.liquidityPoolId)}`;
    },
  },

  liquidityPoolWithdraw: {
    type: "liquidityPoolWithdraw",
    label: "Liquidity pool withdraw",
    fields: [
      field("liquidityPoolId", "Liquidity pool ID", POOL_ID, { required: true }),
      field("amount", "Pool shares to burn", AMOUNT, { required: true }),
      field("minAmountA", "Minimum amount A", AMOUNT, { required: true }),
      field("minAmountB", "Minimum amount B", AMOUNT, { required: true }),
    ],
    build(entry, source) {
      const liquidityPoolId = normalizePoolId(entry.liquidityPoolId);
      const amount = normalizeStellarAmount(entry.amount, "Share amount");
      const minAmountA = normalizeStellarAmount(entry.minAmountA, "Minimum amount A");
      const minAmountB = normalizeStellarAmount(entry.minAmountB, "Minimum amount B");
      return StellarSdk.Operation.liquidityPoolWithdraw(
        withSource({ liquidityPoolId, amount, minAmountA, minAmountB }, source)
      );
    },
    describe(entry) {
      return `Liquidity pool withdraw · ${entry.amount} shares from ${shorten(entry.liquidityPoolId)}`;
    },
  },
};

// Older spellings used in the UI/issue text.
const TYPE_ALIASES = {
  setTrustlineFlags: "setTrustLineFlags",
  changeTrustPoolShare: "changeTrust",
  revokeSponsorshipOperation: "revokeSponsorship",
};

function resolveDefinition(type) {
  const normalized = TYPE_ALIASES[type] ?? type;
  if (normalized === "revokeSponsorship") {
    return OPERATION_DEFINITIONS.revokeSponsorship;
  }
  return OPERATION_DEFINITIONS[normalized];
}

export function listOperationDefinitions({ includeHidden = false } = {}) {
  return Object.values(OPERATION_DEFINITIONS).filter(
    (definition) => includeHidden || definition.ui !== false
  );
}

export function getOperationDefinition(type) {
  return resolveDefinition(type);
}

/** Default values for a freshly selected operation type (used by the UI). */
export function getOperationDefaults(type) {
  const definition = resolveDefinition(type);
  if (!definition) return {};
  const values = {};
  for (const schema of definition.fields) {
    if (schema.defaultValue !== undefined) values[schema.name] = schema.defaultValue;
  }
  return values;
}

/**
 * Validate one composer entry and build its SDK operation.
 * Every entry accepts an optional `source` account.
 */
export function buildOperationFromEntry(entry = {}) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error("Operation entry must be an object.");
  }
  const definition = resolveDefinition(entry.type);
  if (!definition) {
    throw new Error(`Unsupported operation type: ${entry.type}`);
  }
  const source = assertSource(entry.source);
  return definition.build(entry, source);
}

/** One-line summary for the composer's operation rows. */
export function describeOperationEntry(entry = {}) {
  const definition = resolveDefinition(entry.type);
  if (!definition) return `${entry.type ?? "Unknown"} operation`;
  try {
    return definition.describe(entry);
  } catch {
    return definition.label ?? String(entry.type);
  }
}

function normalizeBaseAccount(value) {
  if (!value) return null;
  if (isMuxedKey(value)) {
    try {
      return StellarSdk.extractBaseAddress(value);
    } catch {
      return value;
    }
  }
  return value;
}

function effectiveSource(entry, transactionSource) {
  return normalizeBaseAccount(trim(entry.source) || transactionSource || null);
}

/**
 * Structural rules checked before signing:
 *   - 1..100 operations, each valid
 *   - every begin-sponsoring block is closed by endSponsoringFutureReserves
 *     whose source is the sponsored account; blocks cannot nest
 *   - account merge is the last operation for its source account
 */
export function validateCompositionStructure(entries, { source: transactionSource } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("Add at least one operation before signing.");
  }
  if (entries.length > MAX_COMPOSED_OPERATIONS) {
    throw new Error(
      `A transaction can contain at most ${MAX_COMPOSED_OPERATIONS} operations.`
    );
  }

  entries.forEach((entry, index) => {
    try {
      buildOperationFromEntry(entry);
    } catch (error) {
      throw new Error(`Operation ${index + 1}: ${error.message}`, { cause: error });
    }
  });

  let activeSponsor = null;
  entries.forEach((entry, index) => {
    const type = TYPE_ALIASES[entry.type] ?? entry.type;
    if (type === "beginSponsoringFutureReserves") {
      if (activeSponsor) {
        throw new Error(
          `Operation ${index + 1}: sponsorship blocks cannot be nested (already sponsoring ${activeSponsor}).`
        );
      }
      activeSponsor = normalizeBaseAccount(trim(entry.sponsoredId));
      return;
    }
    if (type === "endSponsoringFutureReserves") {
      if (!activeSponsor) {
        throw new Error(
          `Operation ${index + 1}: endSponsoringFutureReserves has no matching beginSponsoringFutureReserves.`
        );
      }
      const endSource = effectiveSource(entry, transactionSource);
      if (!endSource || endSource !== activeSponsor) {
        throw new Error(
          `Operation ${index + 1}: endSponsoringFutureReserves must be signed by the sponsored account ${activeSponsor}.`
        );
      }
      activeSponsor = null;
      return;
    }
    if (type === "accountMerge") {
      const mergeSource = effectiveSource(entry, transactionSource);
      for (let later = index + 1; later < entries.length; later += 1) {
        if (effectiveSource(entries[later], transactionSource) === mergeSource) {
          throw new Error(
            `Operation ${index + 1}: account merge must be the last operation for ${mergeSource}.`
          );
        }
      }
    }
  });

  if (activeSponsor) {
    throw new Error(
      `Sponsorship started for ${activeSponsor} has no matching endSponsoringFutureReserves.`
    );
  }
}

/**
 * Accounts that must sign a composition: the transaction source, every
 * operation source, and every sponsored account in a sponsorship block.
 * Muxed addresses are reduced to their base G… account.
 */
export function deriveRequiredSigners(entries = [], transactionSource) {
  const signers = new Set();
  const add = (value) => {
    const base = normalizeBaseAccount(trim(value));
    if (base && isPublicKey(base)) signers.add(base);
  };

  add(transactionSource);
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== "object") continue;
    add(entry.source);
    const type = TYPE_ALIASES[entry.type] ?? entry.type;
    if (type === "beginSponsoringFutureReserves") add(entry.sponsoredId);
    if (type === "endSponsoringFutureReserves" && !trim(entry.source)) {
      add(transactionSource);
    }
  }
  return [...signers];
}

/** Export the composer operation list in the documented JSON envelope. */
export function exportCompositionJson(entries, { memo = null, network } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("Add at least one operation before exporting.");
  }
  const activeNetwork = network ?? NETWORKS[DEFAULT_NETWORK_ID];
  const operations = entries.map((entry) => {
    const copy = {};
    for (const [key, value] of Object.entries(entry)) {
      if (key === "id") continue;
      if (value === undefined) continue;
      copy[key] = value;
    }
    return copy;
  });
  return JSON.stringify(
    {
      format: "kitewell-composition",
      version: 1,
      network: activeNetwork.passphrase,
      networkId: activeNetwork.id,
      ...(memo ? { memo } : {}),
      operations,
    },
    null,
    2
  );
}

/**
 * Import a composition from JSON produced by {@link exportCompositionJson}.
 * A file exported for a different network passphrase is refused.
 */
export function importCompositionJson(
  text,
  { passphrase = NETWORKS[DEFAULT_NETWORK_ID].passphrase } = {}
) {
  let data;
  try {
    data = JSON.parse(String(text ?? ""));
  } catch {
    throw new Error("Composition JSON could not be read.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Composition JSON must contain an object.");
  }
  if (data.format && data.format !== "kitewell-composition") {
    throw new Error("Unsupported composition JSON format.");
  }
  if (data.version !== undefined && Number(data.version) !== 1) {
    throw new Error(`Unsupported composition JSON version: ${data.version}`);
  }
  if (data.network && data.network !== passphrase) {
    throw new Error(
      "Composition JSON was exported for a different network. Switch networks or use a matching file."
    );
  }
  if (!Array.isArray(data.operations) || data.operations.length === 0) {
    throw new Error("Composition JSON has no operations.");
  }
  if (data.operations.length > MAX_COMPOSED_OPERATIONS) {
    throw new Error(
      `A transaction can contain at most ${MAX_COMPOSED_OPERATIONS} operations.`
    );
  }

  return data.operations.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Operation ${index + 1}: entry must be an object.`);
    }
    const normalized = { ...entry };
    delete normalized.id;
    try {
      buildOperationFromEntry(normalized);
    } catch (error) {
      throw new Error(`Operation ${index + 1}: ${error.message}`, { cause: error });
    }
    return normalized;
  });
}

function operationToEntry(operation, index) {
  const type = operation.type;
  const entry = { type };
  if (operation.source) entry.source = operation.source;

  switch (type) {
    case "createAccount":
      entry.destination = operation.destination;
      entry.startingBalance = String(operation.startingBalance);
      break;
    case "payment":
      entry.destination = operation.destination;
      entry.asset = assetToDescriptor(operation.asset);
      entry.amount = String(operation.amount);
      break;
    case "pathPaymentStrictSend":
      entry.sendAsset = assetToDescriptor(operation.sendAsset);
      entry.sendAmount = String(operation.sendAmount);
      entry.destination = operation.destination;
      entry.destAsset = assetToDescriptor(operation.destAsset);
      entry.destMin = String(operation.destMin);
      entry.path = (operation.path || []).map((asset) => assetLabel(asset));
      break;
    case "pathPaymentStrictReceive":
      entry.sendAsset = assetToDescriptor(operation.sendAsset);
      entry.sendMax = String(operation.sendMax);
      entry.destination = operation.destination;
      entry.destAsset = assetToDescriptor(operation.destAsset);
      entry.destAmount = String(operation.destAmount);
      entry.path = (operation.path || []).map((asset) => assetLabel(asset));
      break;
    case "manageSellOffer":
      entry.selling = assetToDescriptor(operation.selling);
      entry.buying = assetToDescriptor(operation.buying);
      entry.amount = String(operation.amount);
      entry.price = operation.price;
      entry.offerId = String(operation.offerId ?? "0");
      break;
    case "manageBuyOffer":
      entry.selling = assetToDescriptor(operation.selling);
      entry.buying = assetToDescriptor(operation.buying);
      entry.buyAmount = String(operation.buyAmount);
      entry.price = operation.price;
      entry.offerId = String(operation.offerId ?? "0");
      break;
    case "createPassiveSellOffer":
      entry.selling = assetToDescriptor(operation.selling);
      entry.buying = assetToDescriptor(operation.buying);
      entry.amount = String(operation.amount);
      entry.price = operation.price;
      break;
    case "setOptions": {
      if (operation.homeDomain != null) entry.homeDomain = operation.homeDomain;
      if (operation.inflationDest) entry.inflationDest = operation.inflationDest;
      if (operation.masterWeight != null) entry.masterWeight = String(operation.masterWeight);
      if (operation.lowThreshold != null) entry.lowThreshold = String(operation.lowThreshold);
      if (operation.medThreshold != null) entry.medThreshold = String(operation.medThreshold);
      if (operation.highThreshold != null) entry.highThreshold = String(operation.highThreshold);
      if (operation.setFlags != null) entry.setFlags = String(operation.setFlags);
      if (operation.clearFlags != null) entry.clearFlags = String(operation.clearFlags);
      if (operation.signer) {
        const signer = normalizeSignerObject(operation.signer);
        if (signer.address) entry.signerAddress = signer.address;
        if (signer.weight != null) entry.signerWeight = String(signer.weight);
      }
      break;
    }
    case "changeTrust": {
      const line = operation.line;
      if (line && (line.assetA || line.assetB)) {
        entry.poolAssetA = assetToDescriptor(line.assetA);
        entry.poolAssetB = assetToDescriptor(line.assetB);
        entry.poolFee = String(line.fee);
      } else {
        const descriptor = assetToDescriptor(line);
        entry.code = descriptor.code;
        entry.issuer = descriptor.issuer;
      }
      entry.limit = String(operation.limit ?? "1000000");
      break;
    }
    case "allowTrust":
      entry.trustor = operation.trustor;
      entry.assetCode = operation.assetCode ?? operation.code;
      entry.authorize = Boolean(operation.authorize);
      break;
    case "setTrustLineFlags":
      entry.trustor = operation.trustor;
      entry.asset = assetToDescriptor(operation.asset);
      entry.flags = {};
      for (const key of [
        "authorized",
        "authorizedToMaintainLiabilities",
        "clawbackEnabled",
      ]) {
        if (operation.flags?.[key] !== undefined) {
          entry.flags[key] = Boolean(operation.flags[key]);
        }
      }
      break;
    case "accountMerge":
      entry.destination = operation.destination;
      break;
    case "manageData": {
      entry.name = operation.name;
      if (operation.value == null) {
        entry.delete = true;
      } else if (operation.value instanceof Uint8Array || Buffer.isBuffer(operation.value)) {
        const bytes = Buffer.from(operation.value);
        try {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          entry.value = text;
        } catch {
          entry.valueHex = bytes.toString("hex");
        }
      } else {
        entry.value = String(operation.value);
      }
      break;
    }
    case "bumpSequence":
      entry.bumpTo = String(operation.bumpTo);
      break;
    case "createClaimableBalance": {
      entry.asset = assetToDescriptor(operation.asset);
      entry.amount = String(operation.amount);
      const claimants = operation.claimants || [];
      if (claimants.length === 1) {
        const claimant = claimants[0];
        entry.claimant = claimant.destination;
        Object.assign(entry, predicateToFields(claimant.predicate));
      } else {
        entry.claimants = claimants.map((claimant) => ({
          destination: claimant.destination,
          ...predicateToFields(claimant.predicate),
        }));
      }
      break;
    }
    case "claimClaimableBalance":
    case "clawbackClaimableBalance":
      entry.balanceId = normalizeBalanceId(
        Array.isArray(operation.balanceId)
          ? Buffer.from(operation.balanceId).toString("hex")
          : String(operation.balanceId)
      );
      break;
    case "beginSponsoringFutureReserves":
      entry.sponsoredId = operation.sponsoredId;
      break;
    case "endSponsoringFutureReserves":
      break;
    case "revokeAccountSponsorship":
      entry.account = operation.account;
      break;
    case "revokeTrustlineSponsorship":
      entry.account = operation.account;
      entry.asset = assetToDescriptor(operation.asset);
      break;
    case "revokeOfferSponsorship":
      entry.seller = operation.seller;
      entry.offerId = String(operation.offerId);
      break;
    case "revokeDataSponsorship":
      entry.account = operation.account;
      entry.name = operation.name;
      break;
    case "revokeClaimableBalanceSponsorship":
      entry.balanceId = normalizeBalanceId(
        Array.isArray(operation.balanceId)
          ? Buffer.from(operation.balanceId).toString("hex")
          : String(operation.balanceId)
      );
      break;
    case "revokeLiquidityPoolSponsorship":
      entry.liquidityPoolId = Buffer.from(operation.liquidityPoolId).toString("hex");
      break;
    case "revokeSignerSponsorship":
      entry.account = operation.account;
      entry.signer = normalizeSignerObject(operation.signer).address;
      break;
    case "clawback":
      entry.asset = assetToDescriptor(operation.asset);
      entry.from = operation.from;
      entry.amount = String(operation.amount);
      break;
    case "liquidityPoolDeposit":
      entry.liquidityPoolId = Buffer.from(operation.liquidityPoolId).toString("hex");
      entry.maxAmountA = String(operation.maxAmountA);
      entry.maxAmountB = String(operation.maxAmountB);
      entry.minPrice = operation.minPrice;
      entry.maxPrice = operation.maxPrice;
      break;
    case "liquidityPoolWithdraw":
      entry.liquidityPoolId = Buffer.from(operation.liquidityPoolId).toString("hex");
      entry.amount = String(operation.amount);
      entry.minAmountA = String(operation.minAmountA);
      entry.minAmountB = String(operation.minAmountB);
      break;
    default:
      throw new Error(
        `Operation ${index + 1}: unsupported operation type: ${type ?? "(unknown)"}. Soroban operations cannot be imported into the composer.`
      );
  }

  // Validate the reconstructed entry through the same registry.
  try {
    buildOperationFromEntry(entry);
  } catch (error) {
    throw new Error(`Operation ${index + 1}: ${error.message}`, { cause: error });
  }
  return entry;
}

function normalizeSignerObject(signer) {
  if (typeof signer === "string") {
    const text = trim(signer);
    if (isPublicKey(text)) return { address: text };
    try {
      const parsed = JSON.parse(text);
      return {
        address: parsed?.ed25519PublicKey ?? parsed?.address ?? null,
        weight: parsed?.weight,
      };
    } catch {
      return { address: null };
    }
  }
  if (signer && typeof signer === "object") {
    const proto = signer._switch?.name;
    if (proto === "signerKeyEd25519") {
      return { address: signer._value?.toString?.() ?? null };
    }
    return {
      address:
        signer.ed25519PublicKey ?? signer.address ?? signer.signer ?? null,
      weight: signer.weight,
    };
  }
  return { address: null };
}

/**
 * Import operations from a pasted transaction envelope XDR by reversing the
 * registry. Unknown (e.g. Soroban host function) operation types are refused.
 */
export function importOperationsFromXdr(
  xdr,
  passphrase = NETWORKS[DEFAULT_NETWORK_ID].passphrase
) {
  const envelope = typeof xdr === "string" ? xdr.trim() : "";
  if (!envelope) throw new Error("Paste a transaction envelope XDR first.");

  let transaction;
  try {
    transaction = StellarSdk.TransactionBuilder.fromXDR(envelope, passphrase);
  } catch {
    throw new Error("XDR could not be read.");
  }
  const inner =
    transaction instanceof StellarSdk.FeeBumpTransaction
      ? transaction.innerTransaction
      : transaction;
  if (!inner?.operations?.length) {
    throw new Error("The transaction has no operations.");
  }
  if (inner.operations.length > MAX_COMPOSED_OPERATIONS) {
    throw new Error(
      `A transaction can contain at most ${MAX_COMPOSED_OPERATIONS} operations.`
    );
  }
  return inner.operations.map((operation, index) =>
    operationToEntry(operation, index)
  );
}

function assetLabel(asset) {
  try {
    const descriptor = assetDescriptor(asset);
    return descriptor.isNative
      ? "XLM"
      : `${descriptor.code}:${shorten(descriptor.issuer)}`;
  } catch {
    return "?";
  }
}

function priceLabel(price) {
  if (price && typeof price === "object") return `${price.n}/${price.d}`;
  return String(price ?? "");
}

function shorten(value) {
  const text = trim(value);
  if (!text) return "";
  return text.length <= 12 ? text : `${text.slice(0, 4)}…${text.slice(-4)}`;
}

/** SEP-7 transaction-request URI for any signed or unsigned envelope XDR. */
export function buildSep7TransactionUri(xdr, { msg = "" } = {}) {
  const envelope = typeof xdr === "string" ? xdr.trim() : "";
  if (!envelope) throw new Error("Build an unsigned envelope before creating a SEP-7 link.");
  const params = new URLSearchParams();
  params.set("xdr", envelope);
  if (msg) params.set("msg", msg);
  return `web+stellar:tx?${params.toString()}`;
}

// Keep reference to memo limit available for future JSON memo support.
export const MAX_COMPOSITION_MEMO_EXPORT_VALUES = MAX_MEMO_TEXT_BYTES;
