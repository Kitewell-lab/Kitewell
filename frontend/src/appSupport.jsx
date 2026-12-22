import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { AppError } from "./i18n/core.js";
import { persistentStore } from "./persistentStore.js";
import { createSubmitGuard } from "./submitGuard.js";
import { loadFeeSetting, saveFeeSetting } from "./feeSetting.js";
import { downloadTxLog } from "./txLog.js";
import TransactionFailureNotice from "./TransactionFailureNotice.jsx";
import * as StellarSdk from "@stellar/stellar-sdk";
import { describeFriendbotResult } from "./friendbotResult";
import {
  checkPathPaymentDestination,
  validateStrictReceiveCap,
} from "./pathPaymentGuards";
import {
  checkFreighterInstalled,
  createAccountWithFreighter,
  manageDataWithFreighter,
  mergeAccountWithFreighter,
  confirmPaymentWithFreighter,
  sponsorTrustlineWithFreighter,
  buildComposedOperation,
  submitComposedOperations,
  MAX_COMPOSED_OPERATIONS,
  TRANSACTION_FEE_STROOPS,
  connectFreighterWallet,
  buildPaymentEnvelope,
  buildUnsignedEnvelope,
  submitEnvelopeWithFreighter,
  pathPaymentWithFreighter,
  changeTrustWithFreighter,
  revokeTrustlineSponsorshipWithFreighter,
  createClaimableBalanceWithFreighter,
  claimClaimableBalanceWithFreighter,
  clawbackClaimableBalanceWithFreighter,
  clawbackWithFreighter,
  readKitewellState,
  registerBuilderWithFreighter,
  sendSacTransferWithFreighter,
  inspectInnerEnvelope,
  feeBumpInnerEnvelopeWithFreighter,
  isTxBadSeqFailure,
  readAdminState,
  proposeAdminWithFreighter,
  acceptAdminWithFreighter,
  setAccountOptionsWithFreighter,
  allowTrustWithFreighter,
  readContractInstanceTtl,
  extendContractTtlWithFreighter,
  readContractTTL,
  extendCodeTTL,
  readKitewellEvents,
  submitFailureResult,
  signChallengeWithFreighter,
  simulateRegisterBuilder,
  listKitewellBuilders,
  readKitewellBuilder,
  createSponsoredAccountDraft,
  sponsorAccountCreationWithFreighter,
  deployKitewellContract,
} from "./freighter";
import { appendBuilderPage, isBuilderCountMismatch } from "./builderDirectory";
import { downloadFailedSubmitLog } from "./failedSubmitLog";
import { copyToClipboardResult } from "./copyToClipboardResult";
import { shortenAddress } from "./addressFormat";
import { generateAddressQrCode } from "./addressQr";
import {
  fundWithFriendbot,
  filterVisibleBalances,
  getLatestBaseReserve,
  getFeeStats,
  getAccountOffers,
  buildManageSellOffer,
  watchOfferUntilGone,
  buildAsset,
  getAccountBalances,
  getAccountDetails,
  getOpenOffers,
  getPendingTransactions,
  getClaimableBalancesForClaimant,
  getSponsoredClaimableBalances,
  getAccountTrades,
  isHorizonSlowdownError,
  HORIZON_SLOWDOWN_MESSAGE,
  getSponsoredTrustlines,
  getOutgoingSponsorships,
  getOrderBook,
  getLiquidityPool,
  liquidityPoolDeposit,
  liquidityPoolWithdraw,
  getTransactions,
  resolveFederationAddress,
  explorerAccountUrl,
  explorerTxUrl,
  withOfferOriginalAmounts,
  describeOfferFill,
  downloadAccountSnapshot,
  getAccountAuthConfig,
  getIssuedAssetTrustlines,
  accountLedgerStatus,
  IMMUTABLE_CONFIRMATION,
  getAccountMergeBlockers,
  formatDataValue,
  isBinaryDataValue,
} from "./stellar";
import { downloadCsv } from "./csvExport";
import { buildersToCsv } from "./builderCsv";
import {
  clearStoredOrderBookPair,
  parseOrderBookPair,
  readStoredOrderBookPair,
  saveOrderBookPair,
} from "./orderBookPair";
import {
  assertTradablePair,
  offerPriceFractionFromRow,
  orderBookFailureMessage,
} from "./orderBook";
import { poolShareRows } from "./poolShare";
import {
  clearSendFormMemory,
  readStoredSendForm,
  saveSendFormMemory,
} from "./sendFormMemory";
import {
  calculateMinimumBalance,
  formatStroops,
  minimumBalanceInStroops,
  parseXlmToStroops,
} from "./accountReserve";
import { validatePaymentAmount } from "./validatePaymentAmount";
import { filterTransactionHistory } from "./txHistoryFilter";
import { fetchHealth, fetchNetworkInfo, fetchLatestHorizonLedger } from "./api";
import {
  describeEndSponsorship,
  endSponsorshipWithFreighter,
  hasEndSponsorshipAction,
} from "./sponsorshipRevoke";
import { decodeEnvelope, formatArgumentValue } from "./envelopeDecoder";
import { formatSimulationFee, isSimulationReady } from "./simulationFees";
import { mapPaymentMemo } from "./paymentMemo";
import {
  getActiveNetwork,
  getAvailableNetworks,
  isFriendbotAvailable,
  removeCustomNetwork,
  reloadNetworkPreferences,
  saveVerifiedCustomNetwork,
  setActiveNetwork,
} from "./network";
import { validateAssetCode } from "./validateAssetCode";
import { fetchPathQuote, formatPathHops } from "./paths";
import { decodeTransactionEnvelope } from "./txInspector";
import TransactionHashLookup from "./TransactionHashLookup";
import SigningPassphraseConfirmation from "./SigningPassphraseConfirmation";
import MultisigCosignPanel from "./MultisigCosignPanel";
import LabAdminPanel from "./LabAdminPanel";
import { completeWebAuthChallenge } from "./sep10WebAuth";
import { loadIssuerCurrencyList } from "./issuerToml";
import { createPaymentStreamController } from "./paymentStream";
import LabContractState from "./LabContractState";
import {
  normaliseTxHash,
  txStatusPresentation,
  watchTransactionStatus,
} from "./txStatusWatch";
import { buildTransactionExplorerUrl } from "./explorerLink";
import {
  canCallContract,
  contractStatusLabel,
  resolveContractStatus,
  rpcCallBlockReason,
} from "./contractStatus";
import { TABS, tabSlug } from "./tabRouting.js";
const PENDING_REFRESH_MS = 8000;
const EVENT_POLL_MS = 6000;
function readHideZeroAssetsPreference() {
  return persistentStore.snapshot("hideZeroAssets") ?? false;
}
const FEE_PERCENTILES = [
  {
    key: "mode",
    label: "Mode",
  },
  {
    key: "p10",
    label: "10th percentile",
  },
  {
    key: "p99",
    label: "99th percentile",
  },
];
const PATH_MODE_FIELDS = {
  strictSend: {
    amountLabel: "Amount to send",
    boundLabel: "Minimum received",
    boundHint: "Lowest amount of the destination asset you will accept.",
  },
  strictReceive: {
    amountLabel: "Amount to receive",
    boundLabel: "Maximum to send",
    boundHint: "Most of the send asset you are willing to spend.",
  },
};
const MEMO_FIELDS = {
  text: {
    maxLength: 28,
    placeholder: "Up to 28 UTF-8 bytes",
  },
  id: {
    maxLength: 20,
    pattern: "[0-9]{1,20}",
    placeholder: "Unsigned 64-bit integer",
    inputMode: "numeric",
  },
  hash: {
    maxLength: 128,
    placeholder: "64 hexadecimal characters",
  },
};
function validatePositivePrice(value, label) {
  const text = String(value ?? "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) {
    throw new AppError("LABEL_MUST_BE_A_POSITIVE_DECIMAL", { label: String(label) });
  }
  const price = Number(text);
  if (!Number.isFinite(price) || price <= 0) {
    throw new AppError("LABEL_MUST_BE_GREATER_THAN_ZERO", { label: String(label) });
  }
  return text;
}
function DecodedEnvelope({ decoded }) {
  const networkLabel = decoded.network?.label || decoded.network?.passphrase;
  const transaction = decoded.isFeeBump ? decoded.inner : decoded;
  return (
    <div className="inspect-result">
      <div className="info-box">
        <span className="eyebrow"><LocalizedMessage id="ui.decodedOn" /></span>
        <code>{networkLabel || "Selected network"}</code>
      </div>
      {decoded.isFeeBump && (
        <div className="info-box">
          <span className="eyebrow"><LocalizedMessage id="ui.feeBumpFeeSource" /></span>
          <code>{decoded.feeSource}</code>
          <p
            className="muted"
            style={{
              marginTop: 6,
            }}
          ><LocalizedMessage id="ui.outerFee" />{" "}{decoded.fee}{" "}<LocalizedMessage id="ui.stroops" /></p>
        </div>
      )}
      <div className="subhead">
        {decoded.isFeeBump ? <LocalizedMessage id="ui.innerTransaction" /> : <LocalizedMessage id="ui.transaction" />}
      </div>
      <TransactionDetails transaction={transaction} />
    </div>
  );
}
function TransactionDetails({ transaction }) {
  const memo = transaction.memo
    ? `${transaction.memo.type}: ${transaction.memo.value}`
    : "None";
  const timeBounds = transaction.timeBounds
    ? `${transaction.timeBounds.minTime} – ${transaction.timeBounds.maxTime}`
    : "None";
  return (
    <>
      <div className="info-box">
        <div className="metadata-grid">
          <div>
            <span className="metadata-label"><LocalizedMessage id="ui.source" /></span>
            <span className="metadata-value">{transaction.source}</span>
          </div>
          <div>
            <span className="metadata-label"><LocalizedMessage id="ui.fee" /></span>
            <span className="metadata-value">{transaction.fee}{" "}<LocalizedMessage id="ui.stroops" /></span>
          </div>
          <div>
            <span className="metadata-label"><LocalizedMessage id="ui.sequence2" /></span>
            <span className="metadata-value">{transaction.sequence}</span>
          </div>
          <div>
            <span className="metadata-label"><LocalizedMessage id="ui.memo" /></span>
            <span className="metadata-value">{memo}</span>
          </div>
          <div>
            <span className="metadata-label"><LocalizedMessage id="ui.timeBounds" /></span>
            <span className="metadata-value">{timeBounds}</span>
          </div>
        </div>
      </div>
      {transaction.operations.map((operation) => (
        <div className="info-box" key={operation.index}>
          <span className="eyebrow"><LocalizedMessage id="ui.operation" />{" "}{operation.index + 1} · {operation.type}
          </span>
          <div className="metadata-grid">
            {operation.fields.map((field) => (
              <div key={field.key}>
                <span className="metadata-label">{field.label}</span>
                <span className="metadata-value">{field.value}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Issue #512: a payment the stream already prepended stays at the top when a
 * manual refresh re-reads it, so the paged rows drop any id the stream showed.
 */
function mergeStreamedPayments(streamed, paged) {
  const streamedIds = new Set(streamed.map((tx) => tx.id));
  return [...streamed, ...paged.filter((tx) => !streamedIds.has(tx.id))];
}
const STREAM_CLOSED_LINES = {
  disconnect: "Payments stream closed: the wallet was disconnected.",
  "network-change": "Payments stream closed: the network changed.",
  "tab-hidden": "Payments stream closed: this tab was left.",
};

/** Issue #512: what the history tab says about its own stream. */
function streamStatusLabel(state) {
  if (!state)
    return "New payments appear at the top of this list as they arrive.";
  if (state.failure) return state.failure;
  if (state.status === "open")
    return "Streaming new payments into the top of the list.";
  if (state.status === "closed") {
    return STREAM_CLOSED_LINES[state.reason] ?? "Payments stream closed.";
  }
  return "Payments stream not running.";
}
function describeComposeOperation(operation) {
  if (operation.type === "payment") {
    const asset = operation.asset?.isNative
      ? "XLM"
      : `${operation.asset?.code}:${shortenAddress(operation.asset?.issuer)}`;
    return `Payment · ${operation.amount} ${asset} to ${shortenAddress(operation.destination)}`;
  }
  if (operation.type === "changeTrust") {
    return `Change trust · ${operation.code} · limit ${operation.limit}`;
  }
  const value = operation.value ? ` = ${operation.value}` : " (delete)";
  return `Manage data · ${operation.name}${value}`;
}
function formatCreatedAt(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}
function KitewellMark() {
  return (
    <svg
      className="mark"
      width="36"
      height="36"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden
    >
      <circle cx="18" cy="18" r="18" fill="#121826" />
      <circle cx="18" cy="18" r="7" fill="#F5C542" />
      <g stroke="#E8A317" strokeWidth="1.6" strokeLinecap="round">
        <path d="M18 3v4M18 29v4M3 18h4M29 18h4" />
        <path d="M7.8 7.8l2.8 2.8M25.4 25.4l2.8 2.8M7.8 28.2l2.8-2.8M25.4 10.6l2.8-2.8" />
      </g>
    </svg>
  );
}
function Spinner({ size = 16 }) {
  return (
    <svg
      className="spinner"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
    </svg>
  );
}
export {
  DecodedEnvelope,
  EVENT_POLL_MS,
  FEE_PERCENTILES,
  HORIZON_SLOWDOWN_MESSAGE,
  IMMUTABLE_CONFIRMATION,
  KitewellMark,
  LabAdminPanel,
  LabContractState,
  MAX_COMPOSED_OPERATIONS,
  MEMO_FIELDS,
  MultisigCosignPanel,
  PATH_MODE_FIELDS,
  PENDING_REFRESH_MS,
  SigningPassphraseConfirmation,
  Spinner,
  StellarSdk,
  TABS,
  TRANSACTION_FEE_STROOPS,
  TransactionFailureNotice,
  TransactionHashLookup,
  acceptAdminWithFreighter,
  accountLedgerStatus,
  allowTrustWithFreighter,
  appendBuilderPage,
  assertTradablePair,
  buildAsset,
  buildComposedOperation,
  buildManageSellOffer,
  buildPaymentEnvelope,
  buildTransactionExplorerUrl,
  buildUnsignedEnvelope,
  buildersToCsv,
  calculateMinimumBalance,
  canCallContract,
  changeTrustWithFreighter,
  checkFreighterInstalled,
  checkPathPaymentDestination,
  claimClaimableBalanceWithFreighter,
  clawbackClaimableBalanceWithFreighter,
  clawbackWithFreighter,
  clearSendFormMemory,
  clearStoredOrderBookPair,
  completeWebAuthChallenge,
  confirmPaymentWithFreighter,
  connectFreighterWallet,
  contractStatusLabel,
  copyToClipboardResult,
  createAccountWithFreighter,
  createClaimableBalanceWithFreighter,
  createPaymentStreamController,
  createSponsoredAccountDraft,
  createSubmitGuard,
  decodeEnvelope,
  decodeTransactionEnvelope,
  deployKitewellContract,
  describeEndSponsorship,
  describeFriendbotResult,
  describeOfferFill,
  downloadAccountSnapshot,
  downloadCsv,
  downloadFailedSubmitLog,
  downloadTxLog,
  endSponsorshipWithFreighter,
  explorerAccountUrl,
  explorerTxUrl,
  extendCodeTTL,
  extendContractTtlWithFreighter,
  feeBumpInnerEnvelopeWithFreighter,
  fetchHealth,
  fetchLatestHorizonLedger,
  fetchNetworkInfo,
  fetchPathQuote,
  filterTransactionHistory,
  filterVisibleBalances,
  formatArgumentValue,
  formatCreatedAt,
  formatDataValue,
  formatPathHops,
  formatSimulationFee,
  formatStroops,
  fundWithFriendbot,
  generateAddressQrCode,
  getAccountAuthConfig,
  getAccountBalances,
  getAccountDetails,
  getAccountMergeBlockers,
  getAccountOffers,
  getAccountTrades,
  getActiveNetwork,
  getAvailableNetworks,
  getClaimableBalancesForClaimant,
  getFeeStats,
  getIssuedAssetTrustlines,
  getLatestBaseReserve,
  getLiquidityPool,
  getOpenOffers,
  getOrderBook,
  getOutgoingSponsorships,
  getPendingTransactions,
  getSponsoredClaimableBalances,
  getSponsoredTrustlines,
  getTransactions,
  hasEndSponsorshipAction,
  inspectInnerEnvelope,
  isBinaryDataValue,
  isBuilderCountMismatch,
  isFriendbotAvailable,
  isHorizonSlowdownError,
  isSimulationReady,
  isTxBadSeqFailure,
  liquidityPoolDeposit,
  liquidityPoolWithdraw,
  listKitewellBuilders,
  loadFeeSetting,
  loadIssuerCurrencyList,
  manageDataWithFreighter,
  mapPaymentMemo,
  mergeAccountWithFreighter,
  mergeStreamedPayments,
  minimumBalanceInStroops,
  normaliseTxHash,
  offerPriceFractionFromRow,
  orderBookFailureMessage,
  parseOrderBookPair,
  parseXlmToStroops,
  pathPaymentWithFreighter,
  persistentStore,
  poolShareRows,
  proposeAdminWithFreighter,
  readAdminState,
  readContractInstanceTtl,
  readContractTTL,
  readHideZeroAssetsPreference,
  readKitewellBuilder,
  readKitewellEvents,
  readKitewellState,
  readStoredOrderBookPair,
  readStoredSendForm,
  registerBuilderWithFreighter,
  reloadNetworkPreferences,
  removeCustomNetwork,
  resolveContractStatus,
  resolveFederationAddress,
  revokeTrustlineSponsorshipWithFreighter,
  rpcCallBlockReason,
  saveFeeSetting,
  saveOrderBookPair,
  saveSendFormMemory,
  saveVerifiedCustomNetwork,
  sendSacTransferWithFreighter,
  setAccountOptionsWithFreighter,
  setActiveNetwork,
  shortenAddress,
  signChallengeWithFreighter,
  simulateRegisterBuilder,
  sponsorAccountCreationWithFreighter,
  sponsorTrustlineWithFreighter,
  streamStatusLabel,
  submitComposedOperations,
  submitEnvelopeWithFreighter,
  submitFailureResult,
  tabSlug,
  txStatusPresentation,
  validateAssetCode,
  validatePaymentAmount,
  validatePositivePrice,
  validateStrictReceiveCap,
  watchOfferUntilGone,
  watchTransactionStatus,
  withOfferOriginalAmounts,
};
