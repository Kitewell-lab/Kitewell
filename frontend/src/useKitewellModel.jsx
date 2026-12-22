import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { messageRef } from "./i18n/core.js";
import {
  handleBuildMuxed as featureHandleBuildMuxed,
  handleSplitMuxed as featureHandleSplitMuxed,
} from "./features/muxed/actions.js";
import { handleInspect as featureHandleInspect } from "./features/inspect/actions.js";
import {
  loadFeeStats as featureLoadFeeStats,
  applyFeePreset as featureApplyFeePreset,
  handleCustomFee as featureHandleCustomFee,
} from "./features/fees/actions.js";
import { handleWatchOffer as featureHandleWatchOffer } from "./features/offers/actions.js";
import {
  handleIssuerLookup as featureHandleIssuerLookup,
  refreshIssuerPanel as featureRefreshIssuerPanel,
  handleSetIssuerOptions as featureHandleSetIssuerOptions,
  handleAllowTrust as featureHandleAllowTrust,
} from "./features/issuer/actions.js";
import { handleWebAuth as featureHandleWebAuth } from "./features/web-auth/actions.js";
import {
  handleHistory as featureHandleHistory,
  handleLoadNext as featureHandleLoadNext,
  handleLoadPrevious as featureHandleLoadPrevious,
} from "./features/history/actions.js";
import { handleLiquidity as featureHandleLiquidity } from "./features/liquidity/actions.js";
import {
  handleSacTransfer as featureHandleSacTransfer,
  handleInspectInnerEnvelope as featureHandleInspectInnerEnvelope,
  handleFeeBump as featureHandleFeeBump,
  handleDecodeEnvelope as featureHandleDecodeEnvelope,
} from "./features/decode/actions.js";
import {
  handleOrderBook as featureHandleOrderBook,
  handleListOffers as featureHandleListOffers,
  handlePlaceOffer as featureHandlePlaceOffer,
  handleCancelOffer as featureHandleCancelOffer,
} from "./features/order/actions.js";
import {
  handleFund as featureHandleFund,
  handleCreateAccount as featureHandleCreateAccount,
} from "./features/fund/actions.js";
import {
  handleTrades as featureHandleTrades,
  handleLoadMoreTrades as featureHandleLoadMoreTrades,
} from "./features/trades/actions.js";
import {
  handleClawbackClaimable as featureHandleClawbackClaimable,
  handleClaimClaimable as featureHandleClaimClaimable,
  handleTrust as featureHandleTrust,
  handleChangeLimit as featureHandleChangeLimit,
  handleRemoveTrust as featureHandleRemoveTrust,
  handleRevokeSponsorship as featureHandleRevokeSponsorship,
} from "./features/assets/actions.js";
import {
  updatePathForm as featureUpdatePathForm,
  handlePathQuote as featureHandlePathQuote,
  handleUsePath as featureHandleUsePath,
  handlePathPayment as featureHandlePathPayment,
} from "./features/path/actions.js";
import {
  handleDownloadAccountSnapshot as featureHandleDownloadAccountSnapshot,
  handleMergeAccount as featureHandleMergeAccount,
  handleConnect as featureHandleConnect,
  handleDisconnect as featureHandleDisconnect,
  copyDataValue as featureCopyDataValue,
} from "./features/wallet/actions.js";
import {
  handleDownloadFailedSubmits as featureHandleDownloadFailedSubmits,
  loadLabInfo as featureLoadLabInfo,
  handleBuilderLookup as featureHandleBuilderLookup,
  handleRegister as featureHandleRegister,
  handleSignerWeightChange as featureHandleSignerWeightChange,
  handleRemoveSigner as featureHandleRemoveSigner,
  handleAddSigner as featureHandleAddSigner,
  handleSetOptions as featureHandleSetOptions,
  refreshTtlInfo as featureRefreshTtlInfo,
  handleExtendCodeTtl as featureHandleExtendCodeTtl,
  handleExtendTtl as featureHandleExtendTtl,
  handleReplayEvents as featureHandleReplayEvents,
  handleBuildSponsorDraft as featureHandleBuildSponsorDraft,
  handleSponsorAccount as featureHandleSponsorAccount,
  handleReviewEndSponsorship as featureHandleReviewEndSponsorship,
  handleEndSponsorship as featureHandleEndSponsorship,
  copyContractId as featureCopyContractId,
  handleDeploy as featureHandleDeploy,
  handleProposeAdmin as featureHandleProposeAdmin,
  handleAcceptAdmin as featureHandleAcceptAdmin,
  handleSimulateRegister as featureHandleSimulateRegister,
} from "./features/lab/actions.js";
import {
  updateSendForm as featureUpdateSendForm,
  handlePreviewEnvelope as featureHandlePreviewEnvelope,
  handleSend as featureHandleSend,
  handleConfirmedSend as featureHandleConfirmedSend,
  handleConfirmSend as featureHandleConfirmSend,
  handleClearSendFormMemory as featureHandleClearSendFormMemory,
  handleSep7UriChange as featureHandleSep7UriChange,
} from "./features/send/actions.js";
import { parseSep7PayUri } from "./sep7Pay.js";
import { useMuxedState } from "./features/muxed/state.js";
import { useDecodeState } from "./features/decode/state.js";
import { useLabState } from "./features/lab/state.js";
import { useFundState } from "./features/fund/state.js";
import { useSendState } from "./features/send/state.js";
import { useHistoryState } from "./features/history/state.js";
import { useBookState } from "./features/book/state.js";
import { useFeesState } from "./features/fees/state.js";
import { useWalletState } from "./features/wallet/state.js";
import { useAssetsState } from "./features/assets/state.js";
import { useLiquidityState } from "./features/liquidity/state.js";
import { useTradesState } from "./features/trades/state.js";
import { usePathState } from "./features/path/state.js";
import { useOrderState } from "./features/order/state.js";
import { useInspectState } from "./features/inspect/state.js";
import { useWebAuthState } from "./features/web-auth/state.js";
import { useIssuerState } from "./features/issuer/state.js";
import { useOffersState } from "./features/offers/state.js";
import { buildMuxedAddress, splitMuxedAddress } from "./addressFormat.js";
import { useHashTab } from "./tabRouting.js";
import { useWalletField } from "./walletStore.jsx";
import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import {
  EVENT_POLL_MS,
  MAX_COMPOSED_OPERATIONS,
  MEMO_FIELDS,
  PATH_MODE_FIELDS,
  PENDING_REFRESH_MS,
  StellarSdk,
  TABS,
  TRANSACTION_FEE_STROOPS,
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
  changeTrustWithFreighter,
  checkFreighterInstalled,
  checkPathPaymentDestination,
  claimClaimableBalanceWithFreighter,
  clawbackClaimableBalanceWithFreighter,
  clawbackWithFreighter,
  clearSendFormMemory,
  completeWebAuthChallenge,
  confirmPaymentWithFreighter,
  connectFreighterWallet,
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
  downloadFailedSubmitLog,
  endSponsorshipWithFreighter,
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
  formatDataValue,
  formatPathHops,
  fundWithFriendbot,
  generateAddressQrCode,
  getAccountAuthConfig,
  getAccountBalances,
  getAccountDetails,
  getAccountMergeBlockers,
  getAccountOffers,
  getAccountTrades,
  getActiveNetwork,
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
  inspectInnerEnvelope,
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
  submitComposedOperations,
  submitEnvelopeWithFreighter,
  submitFailureResult,
  txStatusPresentation,
  validateAssetCode,
  validatePaymentAmount,
  validatePositivePrice,
  validateStrictReceiveCap,
  watchOfferUntilGone,
  watchTransactionStatus,
  withOfferOriginalAmounts,
} from "./appSupport.jsx";
export function useKitewellModel() {
  const {
    muxedBuildForm,
    setMuxedBuildForm,
    muxedBuildResult,
    setMuxedBuildResult,
    muxedSplitForm,
    setMuxedSplitForm,
    muxedSplitResult,
    setMuxedSplitResult,
    muxedError,
    setMuxedError,
  } = useMuxedState();
  const {
    envelopeXdr,
    setEnvelopeXdr,
    decodedEnvelope,
    setDecodedEnvelope,
    decodeError,
    setDecodeError,
    sacForm,
    setSacForm,
    feeBumpForm,
    setFeeBumpForm,
    innerEnvelopeInfo,
    setInnerEnvelopeInfo,
    feeBumpResult,
    setFeeBumpResult,
  } = useDecodeState();
  const {
    codeTtl,
    setCodeTtl,
    codeTtlError,
    setCodeTtlError,
    lowThreshold,
    setLowThreshold,
    medThreshold,
    setMedThreshold,
    highThreshold,
    setHighThreshold,
    signerInput,
    setSignerInput,
    signers,
    setSigners,
    signerWeights,
    setSignerWeights,
    labInfo,
    setLabInfo,
    labError,
    setLabError,
    simulationFees,
    setSimulationFees,
    simulatedRegisterKey,
    setSimulatedRegisterKey,
    labState,
    setLabState,
    labStateError,
    setLabStateError,
    builderAddress,
    setBuilderAddress,
    builderLookupResult,
    setBuilderLookupResult,
    builderLookupError,
    setBuilderLookupError,
    adminState,
    setAdminState,
    proposeAdminForm,
    setProposeAdminForm,
    registerForm,
    setRegisterForm,
    sessionContractId,
    setSessionContractId,
    deployedContracts,
    setDeployedContracts,
    wasmFile,
    setWasmFile,
    confirmRedeploy,
    setConfirmRedeploy,
    deployError,
    setDeployError,
    failedSubmits,
    setFailedSubmits,
    ttlInfo,
    setTtlInfo,
    ttlError,
    setTtlError,
    ttlForm,
    setTtlForm,
    ttlResult,
    setTtlResult,
    labEvents,
    setLabEvents,
    labEventsError,
    setLabEventsError,
    replayForm,
    setReplayForm,
    replayEvents,
    setReplayEvents,
    replayError,
    setReplayError,
    builderList,
    setBuilderList,
    builderListError,
    setBuilderListError,
    sponsorForm,
    setSponsorForm,
    sponsorDraft,
    setSponsorDraft,
    sponsorResult,
    setSponsorResult,
    endSponsorForm,
    setEndSponsorForm,
    endSponsorConfirmation,
    setEndSponsorConfirmation,
    endSponsorResult,
    setEndSponsorResult,
  } = useLabState();
  const {
    createAccountResult,
    setCreateAccountResult,
    createAccountForm,
    setCreateAccountForm,
    friendbotResult,
    setFriendbotResult,
  } = useFundState();
  const {
    sep7Uri,
    setSep7Uri,
    sep7Request,
    setSep7Request,
    sendForm,
    setSendForm,
    sendPrepared,
    setSendPrepared,
    unsignedEnvelope,
    setUnsignedEnvelope,
    signingConfirmationOpen,
    setSigningConfirmationOpen,
  } = useSendState();
  const {
    selectedTxHash,
    setSelectedTxHash,
    nextCursor,
    setNextCursor,
    pageCursors,
    setPageCursors,
    historyFilters,
    setHistoryFilters,
    historyError,
    setHistoryError,
    streamState,
    setStreamState,
  } = useHistoryState();
  const [activeTab, setActiveTab] = useHashTab();
  const { bookPair, setBookPair } = useBookState();
  const [bookResult, setBookResult] = useState(null);
  const bookClearGenerationRef = useRef(0);
  const submitGuardRef = useRef(createSubmitGuard());
  const [, setResolvedFederation] = useState(null);
  const [rpcHealth, setRpcHealth] = useState({
    ok: false,
    description: "Checking",
  });
  const {
    feeSetting,
    setFeeSetting,
    customFee,
    setCustomFee,
    feeStats,
    setFeeStats,
    feeStatsError,
    setFeeStatsError,
  } = useFeesState();
  const [customNetworkChecking, setCustomNetworkChecking] = useState(false);
  const [composeForm, setComposeForm] = useState({
    type: "payment",
    destination: "",
    amount: "",
    assetKey: "native",
    code: "",
    issuer: "",
    limit: "",
    name: "",
    value: "",
  });
  const [composeOps, setComposeOps] = useState([]);
  const [composeResult, setComposeResult] = useState(null);
  const [composeError, setComposeError] = useState(null);
  const composeId = useRef(0);
  const [publicKey, setPublicKey] = useWalletField("publicKey");
  const [networkId, setNetworkId] = useWalletField("networkId");
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState(null);
  const [customNetworkForm, setCustomNetworkForm] = useState({
    name: "",
    horizonUrl: "",
    rpcUrl: "",
    passphrase: "",
  });
  const {
    freighterInstalled,
    setFreighterInstalled,
    mergeForm,
    setMergeForm,
    mergeBlockers,
    setMergeBlockers,
    outgoingSponsorships,
    setOutgoingSponsorships,
    sponsorshipsError,
    setSponsorshipsError,
  } = useWalletState();
  const [balances, setBalances] = useWalletField("balances");
  const {
    sponsoredTrustlines,
    setSponsoredTrustlines,
    sponsoredTrustlinesLoading,
    setSponsoredTrustlinesLoading,
    sponsoredTrustlinesError,
    setSponsoredTrustlinesError,
    hideZeroCreditAssets,
    setHideZeroCreditAssets,
    claimableBalances,
    setClaimableBalances,
    trustForm,
    setTrustForm,
    baseReserveInStroops,
    setBaseReserveInStroops,
    reserveError,
    setReserveError,
    reserveSubentryCount,
    setReserveSubentryCount,
    limitChangeForm,
    setLimitChangeForm,
    claimableToClaim,
    setClaimableToClaim,
  } = useAssetsState();
  const [sponsoredTrustlineRefresh, setSponsoredTrustlineRefresh] = useState(0);
  const [liquidityPools, setLiquidityPools] = useState({});
  const { liquidityForm, setLiquidityForm } = useLiquidityState();
  const [transactions, setTransactions] = useState([]);
  const [pendingTransactions, setPendingTransactions] = useState([]);
  const { trades, setTrades, tradesNextCursor, setTradesNextCursor } =
    useTradesState();
  const [pendingError, setPendingError] = useState(null);
  const [loading, setLoading] = useWalletField("loading");
  const [toast, setToast] = useWalletField("toast");
  const [transactionFailure, setTransactionFailure] = useState(null);
  const restoredAssetCheckedRef = useRef(false);
  const updateSendForm = (...args) =>
    featureUpdateSendForm(
      {
        setSendForm,
        setSendPrepared,
        setSigningConfirmationOpen,
        setUnsignedEnvelope,
      },
      ...args,
    );
  useEffect(() => {
    if (!publicKey) {
      setMergeBlockers([]);
      return;
    }
    let cancelled = false;
    getAccountMergeBlockers(publicKey)
      .then((blockers) => {
        if (!cancelled) setMergeBlockers(blockers);
      })
      .catch(() => {
        if (!cancelled) setMergeBlockers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [publicKey]);
  const [openOffers, setOpenOffers] = useState([]);
  const [offerPrices, setOfferPrices] = useState({});
  const [offerError, setOfferError] = useState(null);
  const [offerLoading, setOfferLoading] = useState(false);
  const [offerRefresh, setOfferRefresh] = useState(0);
  const [offerResult, setOfferResult] = useState(null);
  const {
    pathForm,
    setPathForm,
    pathResult,
    setPathResult,
    pathQuote,
    setPathQuote,
  } = usePathState();
  const {
    offerForm,
    setOfferForm,
    offerList,
    setOfferList,
    orderBook,
    setOrderBook,
    orderBookError,
    setOrderBookError,
    loadingOffers,
    setLoadingOffers,
  } = useOrderState();
  const [lastRegisterTx, setLastRegisterTx] = useState(null);
  const [renameForm, setRenameForm] = useState({
    name: "",
  });
  const {
    inspectForm,
    setInspectForm,
    inspectResult,
    setInspectResult,
    inspectError,
    setInspectError,
  } = useInspectState();
  const [localWasmHash, setLocalWasmHash] = useState(null);
  const [onChainWasmHash, setOnChainWasmHash] = useState(null);
  const [wasmCompareResult, setWasmCompareResult] = useState(null);
  const [registrationPaused, setRegistrationPaused] = useState(null);
  const [pausedReadError, setPausedReadError] = useState(null);
  const [builderFilterInput, setBuilderFilterInput] = useState("");
  const [activeBuilderFilter, setActiveBuilderFilter] = useState("");
  const [builderFilterError, setBuilderFilterError] = useState(null);
  const [accountFiguresTimestamp, setAccountFiguresTimestamp] = useState(null);
  const [accountFiguresStale, setAccountFiguresStale] = useState(false);
  const tabRefs = useRef([]);
  const horizonAbortRef = useRef(null);
  const [accountDetails, setAccountDetails] = useWalletField("accountDetails");
  const [clawbackAssets, setClawbackAssets] = useState([]);
  const [clawbackForm, setClawbackForm] = useState({
    assetKey: "",
    holder: "",
    amount: "",
  });
  const [claimableForm, setClaimableForm] = useState({
    claimant: "",
    amount: "",
    assetKey: "native",
    predicateMode: "unconditional",
    ledgerTime: "",
  });
  const [claimableResult, setClaimableResult] = useState(null);
  const [selectedSigners, setSelectedSigners] = useState([]);
  const [horizonNotice, setHorizonNotice] = useState(null);
  const [submitted, setSubmitted] = useState([]);
  const {
    webAuthForm,
    setWebAuthForm,
    webAuthResult,
    setWebAuthResult,
    webAuthError,
    setWebAuthError,
  } = useWebAuthState();
  const {
    issuerInput,
    setIssuerInput,
    issuerResult,
    setIssuerResult,
    issuerError,
    setIssuerError,
    issuerConfig,
    setIssuerConfig,
    issuerConfigError,
    setIssuerConfigError,
    issuerForm,
    setIssuerForm,
    issuedTrustlines,
    setIssuedTrustlines,
    issuedTrustlinesError,
    setIssuedTrustlinesError,
  } = useIssuerState();
  const [streamedPayments, setStreamedPayments] = useState([]);
  const [txWatch, setTxWatch] = useState(null);
  const [txWatchError, setTxWatchError] = useState(null);
  const [hashForm, setHashForm] = useState("");
  const [hashError, setHashError] = useState(null);
  const streamSessionRef = useRef(null);
  const watchTokenRef = useRef(0);

  // Issue #512: the controller owns the streamed payments and their paging
  // tokens, so a duplicate event can never reach the list twice; this only
  // mirrors its state into React.
  const paymentStream = useMemo(
    () =>
      createPaymentStreamController({
        onChange: (records, state) => {
          setStreamedPayments(records);
          setStreamState(state);
        },
      }),
    [],
  );

  // Issuer auth flags + trustlines the connected account issued.

  // Contract instance TTL + event tail in the Lab tab.

  const eventCursorRef = useRef(null);
  const eventStartLedgerRef = useRef(null);

  // Replay read: one shot from a chosen ledger, separate from the live tail.

  // Paged list of registered builders (contract index).

  // Sponsored account creation: draft XDR for the new account to co-sign.

  // Issue #668: ending one sponsorship from the list.

  // One offer watch at a time; aborting the controller only stops polling.
  const {
    offerWatchId,
    setOfferWatchId,
    offerWatch,
    setOfferWatch,
    offerWatchError,
    setOfferWatchError,
  } = useOffersState();
  const offerWatchRef = useRef(null);
  const offerWatchTokenRef = useRef(0);
  const showToast = (message, type = "success", explorerUrl = null) => {
    setToast({
      message,
      type,
      explorerUrl,
    });
    setTimeout(() => setToast(null), 4200);
  };
  const beginHorizonRead = () => {
    horizonAbortRef.current?.abort();
    const controller = new AbortController();
    horizonAbortRef.current = controller;
    return controller.signal;
  };
  const cancelHorizonReads = () => {
    horizonAbortRef.current?.abort();
    horizonAbortRef.current = null;
  };
  const historyKey = publicKey ? networkId + ":" + publicKey : null;
  useEffect(() => {
    const refresh = () => {
      setFailedSubmits(
        historyKey
          ? (persistentStore.snapshot("failed", historyKey) ?? [])
          : [],
      );
      setSubmitted(
        historyKey
          ? (persistentStore.snapshot("submitted", historyKey) ?? [])
          : [],
      );
      setHideZeroCreditAssets(readHideZeroAssetsPreference());
      const pair = readStoredOrderBookPair();
      setBookPair((previous) =>
        previous.selling === pair.selling && previous.buying === pair.buying
          ? previous
          : pair,
      );
      setFeeSetting(loadFeeSetting());
    };
    refresh();
    return persistentStore.subscribe(refresh);
  }, [historyKey]);
  const trackFailedSubmit = (operationType, error) => {
    if (!historyKey) return;
    const codes =
      error?.transactionFailure?.operations?.map(
        (operation) => operation.code,
      ) ??
      error?.response?.data?.extras?.result_codes?.operations ??
      [];
    const safeCodes = (Array.isArray(codes) ? codes : [])
      .filter((code) => typeof code === "string" && /^op_[a-z_]+$/.test(code))
      .slice(0, 3);
    const result =
      submitFailureResult(error) === "cancelled"
        ? "cancelled"
        : safeCodes.length
          ? "failed: " + safeCodes.join(", ")
          : "failed";
    void persistentStore
      .append("failed", historyKey, {
        operationType,
        network: networkId,
        result,
        time: new Date().toISOString(),
      })
      .catch(() => {});
  };
  const trackSubmission = (hash, operationType) => {
    if (
      !historyKey ||
      typeof hash !== "string" ||
      !/^[0-9a-f]{64}$/i.test(hash)
    )
      return;
    void persistentStore
      .append("submitted", historyKey, {
        hash,
        operationType,
        network: networkId,
        time: new Date().toISOString(),
      })
      .catch(() => {});
  };
  const handleDownloadFailedSubmits = (...args) =>
    featureHandleDownloadFailedSubmits(
      {
        failedSubmits,
      },
      ...args,
    );
  const handleDownloadAccountSnapshot = (...args) =>
    featureHandleDownloadAccountSnapshot(
      {
        publicKey,
        setLoading,
        showToast,
      },
      ...args,
    );
  const nativeBalance = balances.find((b) => b.isNative);
  const xlmBalance = nativeBalance?.balance ?? null;
  const trustlineAlreadyExists = balances.some(
    (item) => item.code === trustForm.code && item.issuer === trustForm.issuer,
  );
  let trustlineMinimum = null;
  let trustlineCheckError = null;
  let trustlineAffordable = false;
  if (baseReserveInStroops != null && accountDetails && nativeBalance) {
    try {
      trustlineMinimum = minimumBalanceInStroops(
        baseReserveInStroops,
        Number(accountDetails.subentryCount) + (trustlineAlreadyExists ? 0 : 1),
      );
      trustlineAffordable =
        parseXlmToStroops(nativeBalance.balance) -
          parseXlmToStroops(nativeBalance.sellingLiabilities ?? "0") >=
        trustlineMinimum + BigInt(TRANSACTION_FEE_STROOPS);
    } catch (error) {
      trustlineCheckError = error.message;
    }
  }
  const assetBalances = balances.filter((b) => !b.isPoolShare);
  const sellableAssets = assetBalances.filter(
    (asset) => Number(asset.balance) > 0,
  );
  const visibleAssetBalances = filterVisibleBalances(
    assetBalances,
    hideZeroCreditAssets,
  );
  const poolShares = poolShareRows(balances, liquidityPools);
  const memoField = MEMO_FIELDS[sendForm.memoType];
  const activeNetwork = getActiveNetwork();
  const friendbotAvailable = isFriendbotAvailable();
  const pathModeField = PATH_MODE_FIELDS[pathForm.mode];
  const pathSendAsset = {
    isNative: pathForm.sendAssetType === "native",
    code: pathForm.sendCode,
    issuer: pathForm.sendIssuer,
  };
  const pathDestAsset = {
    isNative: pathForm.destAssetType === "native",
    code: pathForm.destCode,
    issuer: pathForm.destIssuer,
  };
  const updatePathForm = (...args) =>
    featureUpdatePathForm(
      {
        setPathForm,
        setPathQuote,
      },
      ...args,
    );
  const updateOfferForm = (changes) =>
    setOfferForm((prev) => ({
      ...prev,
      ...changes,
    }));
  const selectedSendAsset = balances.find((b) => b.key === sendForm.assetKey);
  const selectedSendAssetAvailable = selectedSendAsset
    ? Number(selectedSendAsset.balance)
    : null;
  const muxedSendBase = StellarSdk.StrKey.isValidMed25519PublicKey(
    sendForm.destination,
  )
    ? StellarSdk.extractBaseAddress(sendForm.destination)
    : null;
  const selectedComposeAsset = balances.find(
    (b) => b.key === composeForm.assetKey,
  );
  const configuredContractId = labInfo?.network?.contract?.kitewell;
  const activeContractId = sessionContractId || configuredContractId;
  // The Lab must know whether the instance entry is live or archived before it
  // offers an RPC call: an archived instance fails every invocation.
  const contractStatus = resolveContractStatus({
    contractId: configuredContractId,
    state: labState,
    error: labStateError,
  });
  const contractCallBlock = rpcCallBlockReason(contractStatus);
  const parsedBookPair = parseOrderBookPair(bookPair);
  const bookKey = JSON.stringify([
    networkId,
    bookPair.selling,
    bookPair.buying,
  ]);
  const currentBookResult = bookResult?.key === bookKey ? bookResult : null;
  useEffect(() => {
    if (activeTab !== "Book") return;
    const pair = parseOrderBookPair(bookPair);
    if (!pair) return;
    let cancelled = false;
    const clearGeneration = bookClearGenerationRef.current;
    getOrderBook(pair.selling, pair.buying)
      .then((result) => {
        if (cancelled || clearGeneration !== bookClearGenerationRef.current)
          return;
        setBookResult({
          key: bookKey,
          data: result,
        });
        saveOrderBookPair(bookPair);
      })
      .catch((error) => {
        if (cancelled || clearGeneration !== bookClearGenerationRef.current)
          return;
        setBookResult({
          key: bookKey,
          error: error.message || "Could not load the order book.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, bookPair, bookKey]);

  /** The offer form's selected balance descriptor, or null when unset. */
  const offerAsset = (side) =>
    balances.find((b) => b.key === offerForm[`${side}AssetKey`]) ?? null;
  const fillOfferPrice = (row) => {
    const { numerator, denominator } = offerPriceFractionFromRow(row);
    updateOfferForm({
      priceNumerator: numerator,
      priceDenominator: denominator,
    });
  };
  useEffect(() => {
    checkFreighterInstalled().then(setFreighterInstalled);
  }, []);
  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setSponsoredTrustlines([]);
        setSponsoredTrustlinesError(null);
        setSponsoredTrustlinesLoading(true);
        return getSponsoredTrustlines(publicKey, {
          signal: controller.signal,
        });
      })
      .then((trustlines) => {
        if (!cancelled && trustlines) setSponsoredTrustlines(trustlines);
      })
      .catch((error) => {
        if (cancelled || error?.name === "AbortError") return;
        setSponsoredTrustlines([]);
        setSponsoredTrustlinesError(
          error.message || "Could not load sponsored trustlines.",
        );
      })
      .finally(() => {
        if (!cancelled) setSponsoredTrustlinesLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [publicKey, networkId, sponsoredTrustlineRefresh]);
  useEffect(() => () => cancelHorizonReads(), []);

  // Outgoing sponsorships are a read-only Horizon view. Reload them when the
  // connected account or the selected network changes.
  useEffect(() => {
    if (!publicKey) {
      setOutgoingSponsorships([]);
      setSponsorshipsError(null);
      return undefined;
    }
    let cancelled = false;
    setOutgoingSponsorships(null);
    setSponsorshipsError(null);
    getOutgoingSponsorships(publicKey)
      .then((rows) => {
        if (!cancelled) setOutgoingSponsorships(rows);
      })
      .catch((err) => {
        if (cancelled) return;
        setOutgoingSponsorships([]);
        setSponsorshipsError(
          err.message || "Could not read sponsorships from Horizon.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [publicKey, networkId]);
  useEffect(() => {
    if (activeTab !== "Offers" || !publicKey) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setOfferLoading(true);
        setOfferError(null);
        return getOpenOffers(publicKey);
      })
      .then((offers) => {
        if (!cancelled && offers) setOpenOffers(offers);
      })
      .catch((error) => {
        if (!cancelled) {
          setOpenOffers([]);
          setOfferError(error.message || "Could not load open offers.");
        }
      })
      .finally(() => {
        if (!cancelled) setOfferLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, publicKey, networkId, offerRefresh]);

  // A pool-share balance only says how many shares the account holds. Load
  // each pool so the panel can also show both reserves and the total shares.
  useEffect(() => {
    const poolIds = [
      ...new Set(
        balances.filter((b) => b.isPoolShare && b.poolId).map((b) => b.poolId),
      ),
    ];
    if (poolIds.length === 0) return;
    let cancelled = false;
    for (const poolId of poolIds) {
      getLiquidityPool(poolId)
        .then((pool) => {
          if (!cancelled) {
            setLiquidityPools((previous) => ({
              ...previous,
              [poolId]: pool,
            }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLiquidityPools((previous) => ({
              ...previous,
              [poolId]: null,
            }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [balances]);

  // Keep signerWeights in sync with signers
  useEffect(() => {
    if (signers.length !== signerWeights.length) {
      // Initialize or trim weights to match signers count
      const newWeights = signers.map(() => 0);
      setSignerWeights(newWeights);
    }
  }, [signers.length, signerWeights.length]);

  // Balances arrive after the restored form is rendered. Reconcile the
  // remembered asset once they do: an asset no longer held is left blank and
  // dropped from storage, while the remembered destination stays.
  useEffect(() => {
    if (restoredAssetCheckedRef.current || balances.length === 0) return;
    restoredAssetCheckedRef.current = true;
    const stored = readStoredSendForm(balances);
    setSendForm((previous) =>
      previous.assetKey === stored.assetKey
        ? previous
        : {
            ...previous,
            assetKey: stored.assetKey,
          },
    );
  }, [balances]);
  async function refreshReserve() {
    try {
      const reserve = await getLatestBaseReserve();
      setBaseReserveInStroops(reserve);
      setReserveError(null);
    } catch (error) {
      setReserveError(
        error.message || "Could not load the current base reserve.",
      );
    }
  }
  const refreshBalances = useCallback(async () => {
    if (!publicKey) return;
    setLoading("balance");
    const signal = beginHorizonRead();
    try {
      const next = await getAccountBalances(publicKey, {
        signal,
      });
      setBalances(next);
      setHorizonNotice(null);
      const claimables = await getSponsoredClaimableBalances(publicKey).catch(
        () => [],
      );
      setClaimableBalances(claimables);
      getClaimableBalancesForClaimant(publicKey)
        .then((rows) => setClaimableToClaim(rows))
        .catch(() => setClaimableToClaim([]));
      try {
        const details = await getAccountDetails(publicKey, {
          signal,
        });
        const latestLedger = await fetchLatestHorizonLedger(
          activeNetwork.horizonUrl,
        ).catch(() => null);
        setAccountDetails({
          ...details,
          ledgerStatus: accountLedgerStatus(
            details.lastModifiedLedger,
            latestLedger,
          ),
        });
      } catch (detailsError) {
        if (detailsError?.name === "AbortError") return;
        if (isHorizonSlowdownError(detailsError)) {
          setHorizonNotice(messageRef("errors.NETWORK_SLOWDOWN"));
          showToast(messageRef("errors.NETWORK_SLOWDOWN"), "info");
        } else {
          setAccountDetails(null);
        }
      }
      await refreshReserve();
    } catch (error) {
      setBalances([]);
      setClaimableBalances([]);
      if (isHorizonSlowdownError(error)) {
        setHorizonNotice(messageRef("errors.NETWORK_SLOWDOWN"));
        showToast(messageRef("errors.NETWORK_SLOWDOWN"), "info");
      } else {
        setHorizonNotice(null);
        showToast(
          messageRef("activity.accountNotFoundOnTestnetYetFundItWithFriendbot"),
          "error",
        );
      }
    } finally {
      setLoading("");
    }
  }, [activeNetwork, publicKey]);
  const handleClawbackClaimable = (...args) =>
    featureHandleClawbackClaimable(
      {
        publicKey,
        setClaimableBalances,
        setLoading,
        showToast,
        trackFailedSubmit,
      },
      ...args,
    );
  const refreshAccountDetails = async () => {
    if (!publicKey) return;
    try {
      setAccountDetails(await getAccountDetails(publicKey));
    } catch {
      setAccountDetails(null);
    }
  };
  const handleClearData = async (name) => {
    if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
    setLoading(`data-clear-${name}`);
    try {
      await manageDataWithFreighter(publicKey, name, null);
      await refreshAccountDetails();
      showToast(messageRef("activity.clearedAccountData", { name }));
    } catch (err) {
      showToast(err?.message ? err : messageRef("activity.failedClearAccountData", { name }), "error");
    } finally {
      setLoading("");
    }
  };
  const handleMergeAccount = (...args) =>
    featureHandleMergeAccount(
      {
        mergeForm,
        publicKey,
        setAccountDetails,
        setBalances,
        setLoading,
        setMergeForm,
        setPublicKey,
        setTransactions,
        showToast,
      },
      ...args,
    );
  const handleClaimableRefresh = useCallback(async () => {
    if (!publicKey) return;
    setLoading("claimable-list");
    try {
      setClaimableBalances(await getSponsoredClaimableBalances(publicKey));
    } catch (err) {
      setClaimableBalances([]);
      showToast(err?.message ? err : messageRef("activity.loadClaimableFailed"), "error");
    } finally {
      setLoading("");
    }
  }, [publicKey]);
  const handleSubmitFailure = async (error, existingMessage) => {
    trackFailedSubmit(loading || "submit", error);
    if (!isTxBadSeqFailure(error)) {
      showToast(
        (existingMessage || error.message || messageRef("activity.transactionFailed")),
        "error",
      );
      return;
    }
    try {
      const details = await getAccountDetails(publicKey);
      setAccountDetails(details);
      showToast(
        messageRef("activity.sequenceWasStaleReloadedNextTryWillUseSequenceSequence", { sequence: String(details.sequence) }),
        "info",
      );
    } catch {
      showToast(
        messageRef("activity.sequenceWasStaleButTheNewSequenceCouldNotBeRead"),
        "error",
      );
    }
  };
  const handleCreateClaimable = async (e) => {
    e.preventDefault();
    if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
    if (!claimableForm.claimant) {
      return showToast(messageRef("activity.claimantRequired"), "error");
    }
    const selected = balances.find((b) => b.key === claimableForm.assetKey);
    if (!selected) return showToast(messageRef("activity.chooseHeldAsset"), "error");
    if (parseFloat(claimableForm.amount) > parseFloat(selected.balance)) {
      return showToast(
        messageRef("activity.insufficientCodeBalanceAvailableBalance", { code: String(selected.code), balance: String(selected.balance) }),
        "error",
      );
    }
    setLoading("claimable-create");
    setClaimableResult(null);
    try {
      const asset = selected.isNative
        ? {
            isNative: true,
          }
        : {
            isNative: false,
            code: selected.code,
            issuer: selected.issuer,
          };
      const result = await createClaimableBalanceWithFreighter({
        publicKey,
        claimant: claimableForm.claimant,
        amount: claimableForm.amount,
        asset,
        predicateMode: claimableForm.predicateMode,
        ledgerTime: claimableForm.ledgerTime,
      });
      setClaimableResult({
        type: "created",
        hash: result.hash,
      });
      setClaimableForm({
        claimant: "",
        amount: "",
        assetKey: "native",
        predicateMode: "unconditional",
        ledgerTime: "",
      });
      try {
        setBalances(await getAccountBalances(publicKey));
      } catch {
        /* balances refresh separately */
      }
      showToast(
        messageRef("activity.claimableBalanceCreatedValue1", { value1: String(result.hash.slice(0, 12)) }),
        "success",
        explorerTxUrl(result.hash),
      );
    } catch (err) {
      showToast(err?.message ? err : messageRef("activity.createClaimableFailed"), "error");
    } finally {
      setLoading("");
    }
  };
  const handleClaimClaimable = (...args) =>
    featureHandleClaimClaimable(
      {
        handleClaimableRefresh,
        publicKey,
        setBalances,
        setClaimableResult,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleConnect = (...args) =>
    featureHandleConnect(
      {
        setAccountDetails,
        setBalances,
        setClaimableBalances,
        setHistoryError,
        setLoading,
        setNextCursor,
        setOfferPrices,
        setOfferResult,
        setOpenOffers,
        setPageCursors,
        setPendingError,
        setPendingTransactions,
        setPublicKey,
        setQrCodeDataUrl,
        setSimulatedRegisterKey,
        setSimulationFees,
        setSponsoredTrustlines,
        setSponsoredTrustlinesError,
        setSponsoredTrustlinesLoading,
        setTransactions,
        showToast,
        submitGuardRef,
      },
      ...args,
    );
  const handleDisconnect = (...args) =>
    featureHandleDisconnect(
      {
        setAccountDetails,
        setBalances,
        setFailedSubmits,
        setHistoryError,
        setIssuedTrustlines,
        setIssuerConfig,
        setNextCursor,
        setOfferPrices,
        setOfferResult,
        setOpenOffers,
        setPageCursors,
        setPendingError,
        setPendingTransactions,
        setPublicKey,
        setQrCodeDataUrl,
        setSelectedSigners,
        setSimulatedRegisterKey,
        setSimulationFees,
        setSponsoredTrustlines,
        setSponsoredTrustlinesError,
        setSponsoredTrustlinesLoading,
        setTrades,
        setTradesNextCursor,
        setTransactions,
        showToast,
      },
      ...args,
    );
  const handleNetworkChange = (id, { persist = true } = {}) => {
    try {
      cancelHorizonReads();
      // The watched offer id belongs to the old network's book.
      offerWatchRef.current?.controller.abort();
      offerWatchRef.current = null;
      setOfferWatch(null);
      setOfferWatchError(null);
      setHorizonNotice(null);
      const next = persist ? setActiveNetwork(id) : getActiveNetwork();
      submitGuardRef.current.reset();
      setNetworkId(id);
      setBalances([]);
      setSponsoredTrustlines([]);
      setSponsoredTrustlinesError(null);
      setSponsoredTrustlinesLoading(false);
      setOpenOffers([]);
      setOfferPrices({});
      setOfferResult(null);
      setTransactions([]);
      setTrades([]);
      setTradesNextCursor(null);
      setNextCursor(null);
      setPageCursors([null]);
      setHistoryError(null);
      setPendingTransactions([]);
      setSimulationFees(null);
      setSimulatedRegisterKey(null);
      setPendingError(null);
      setAccountDetails(null);
      setUnsignedEnvelope(null);
      setSigningConfirmationOpen(false);
      setInspectResult(null);
      setInspectError(null);
      setBaseReserveInStroops(null);
      setReserveError(null);
      setReserveSubentryCount("0");
      showToast(messageRef("activity.switchedNetwork", { network: next.label }), "info");
      if (publicKey) refreshBalances();
      else if (activeTab === "Assets") refreshReserve();
      if (activeTab === "Lab") loadLabInfo();
    } catch (e) {
      showToast(e?.message ? e : messageRef("activity.switchFailed"), "error");
    }
  };
  const switchFromStorage = useRef(handleNetworkChange);
  useEffect(() => {
    switchFromStorage.current = handleNetworkChange;
  });
  useEffect(
    () =>
      persistentStore.subscribe(() => {
        const stored = reloadNetworkPreferences();
        if (stored !== networkId)
          switchFromStorage.current(stored, {
            persist: false,
          });
      }),
    [networkId],
  );
  const handleSaveCustomNetwork = async (event) => {
    event.preventDefault();
    setCustomNetworkChecking(true);
    try {
      // The Horizon root must answer like Horizon before anything is saved.
      const network = await saveVerifiedCustomNetwork(customNetworkForm);
      handleNetworkChange(network.id);
      showToast(messageRef("activity.savedNetwork", { network: network.label }), "info");
    } catch (error) {
      showToast(error?.message ? error : messageRef("activity.saveNetworkFailed"), "error");
    } finally {
      setCustomNetworkChecking(false);
    }
  };
  const handleRemoveCustomNetwork = () => {
    const network = removeCustomNetwork();
    setNetworkId(network.id);
    setCustomNetworkForm({
      name: "",
      horizonUrl: "",
      rpcUrl: "",
      passphrase: "",
    });
    showToast(messageRef("activity.removedNetwork"), "info");
    if (activeTab === "Lab") loadLabInfo();
  };
  const loadTrades = async (cursor) => {
    const page = await getAccountTrades(
      publicKey,
      cursor
        ? {
            cursor,
          }
        : {},
    );
    setTrades((previous) =>
      cursor ? [...previous, ...page.records] : page.records,
    );
    setTradesNextCursor(page.nextCursor);
  };
  const handleTrades = (...args) =>
    featureHandleTrades(
      {
        loadTrades,
        publicKey,
        setLoading,
        setTrades,
        setTradesNextCursor,
        showToast,
      },
      ...args,
    );
  const handleLoadMoreTrades = (...args) =>
    featureHandleLoadMoreTrades(
      {
        loadTrades,
        publicKey,
        setLoading,
        showToast,
        tradesNextCursor,
      },
      ...args,
    );
  const refreshPending = useCallback(async () => {
    if (!publicKey) {
      setPendingTransactions([]);
      setPendingError(null);
      return;
    }
    try {
      const rows = await getPendingTransactions(publicKey);
      setPendingTransactions(rows);
      setPendingError(null);
      setHorizonNotice(null);
    } catch (e) {
      if (isHorizonSlowdownError(e)) {
        setHorizonNotice(messageRef("errors.NETWORK_SLOWDOWN"));
        setPendingError(null);
        return;
      }
      setPendingError(e.message || "Could not load pending transactions.");
    }
  }, [publicKey]);
  useEffect(() => {
    if (activeTab !== "Pending" || !publicKey) {
      return undefined;
    }
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      await refreshPending();
    };
    tick();
    const timer = setInterval(tick, PENDING_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeTab, publicKey, networkId, refreshPending]);
  const handleFund = (...args) =>
    featureHandleFund(
      {
        publicKey,
        setBalances,
        setFriendbotResult,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleCreateAccount = (...args) =>
    featureHandleCreateAccount(
      {
        createAccountForm,
        publicKey,
        refreshBalances,
        setCreateAccountResult,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleTrust = (...args) =>
    featureHandleTrust(
      {
        handleSubmitFailure,
        publicKey,
        setBalances,
        setLoading,
        setTransactionFailure,
        setTrustForm,
        showToast,
        startTxWatch,
        submitGuardRef,
        trackSubmission,
        trustForm,
      },
      ...args,
    );
  const handleChangeLimit = (...args) =>
    featureHandleChangeLimit(
      {
        limitChangeForm,
        publicKey,
        setBalances,
        setLimitChangeForm,
        setLoading,
        showToast,
        startTxWatch,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );
  const handleRemoveTrust = (...args) =>
    featureHandleRemoveTrust(
      {
        handleSubmitFailure,
        publicKey,
        setBalances,
        setLoading,
        setTransactionFailure,
        showToast,
        startTxWatch,
        trackSubmission,
      },
      ...args,
    );
  const handleRevokeSponsorship = (...args) =>
    featureHandleRevokeSponsorship(
      {
        publicKey,
        setBalances,
        setLoading,
        setSponsoredTrustlineRefresh,
        showToast,
        trackFailedSubmit,
      },
      ...args,
    );

  /** Validate the send form and return the args shared by preview and send. */
  const sendFormArgs = () => {
    if (!publicKey) {
      showToast(messageRef("shell.connectFirst"), "error");
      return null;
    }
    if (!sendForm.destination) {
      showToast(messageRef("activity.destinationRequired"), "error");
      return null;
    }
    let amount;
    try {
      amount = validatePaymentAmount(sendForm.amount);
    } catch (err) {
      showToast(err.message, "error");
      return null;
    }
    if (
      sendForm.memoType === "text" &&
      new TextEncoder().encode(sendForm.memo).length > 28
    ) {
      showToast(messageRef("errors.TEXT_MEMO_LENGTH"), "error");
      return null;
    }
    if (sendForm.memoType === "hash") {
      const normalizedHash = sendForm.memo.replace(/\s/g, "");
      if (!normalizedHash) {
        return showToast(messageRef("errors.HASH_MEMO"), "error");
      }
      if (!/^[0-9a-fA-F]{64}$/.test(normalizedHash)) {
        return showToast(
          messageRef("errors.HASH_MEMO_LENGTH"),
          "error",
        );
      }
    }
    const selected = balances.find((b) => b.key === sendForm.assetKey);
    if (!selected) {
      showToast(messageRef("activity.chooseTrustline"), "error");
      return null;
    }
    if (!selected.isNative && selected.isAuthorized === false) {
      showToast(
        messageRef("activity.codeIsUnauthorizedByItsIssuerAndCannotBeSent", { code: String(selected.code) }),
        "error",
      );
      return null;
    }
    const available = parseFloat(selected.available || selected.balance);
    if (parseFloat(amount) > available) {
      showToast(
        messageRef("activity.insufficientCodeBalanceAvailableValue2AfterReservesAndLiabilities", { code: String(selected.code), value2: String(available.toFixed(7)) }),
        "error",
      );
      return null;
    }
    return {
      destination: sendForm.destination,
      amount,
      asset: selected.isNative
        ? {
            isNative: true,
          }
        : {
            isNative: false,
            code: selected.code,
            issuer: selected.issuer,
          },
      memoType: sendForm.memoType,
      memo: sendForm.memo,
    };
  };
  const buildSendEnvelope = async () => {
    const args = sendFormArgs();
    if (!args) return null;
    return buildPaymentEnvelope(
      publicKey,
      args.destination,
      args.amount,
      args.asset,
      args.memoType,
      args.memo,
    );
  };

  /** Build the unsigned envelope only: never signs and never submits. */
  const handlePreviewEnvelope = (...args) =>
    featureHandlePreviewEnvelope(
      {
        buildSendEnvelope,
        setLoading,
        setUnsignedEnvelope,
        showToast,
      },
      ...args,
    );
  const handleSend = (...args) =>
    featureHandleSend(
      {
        buildSendEnvelope,
        sendFormArgs,
        setSigningConfirmationOpen,
        setUnsignedEnvelope,
        showToast,
        unsignedEnvelope,
      },
      ...args,
    );
  const handleConfirmedSend = (...args) =>
    featureHandleConfirmedSend(
      {
        balances,
        handleSubmitFailure,
        publicKey,
        refreshBalances,
        sendForm,
        setLoading,
        setSigningConfirmationOpen,
        setUnsignedEnvelope,
        showToast,
        startTxWatch,
        trackSubmission,
        unsignedEnvelope,
      },
      ...args,
    );
  const handleConfirmSend = (...args) =>
    featureHandleConfirmSend(
      {
        handleSubmitFailure,
        publicKey,
        sendForm,
        sendPrepared,
        setBalances,
        setLoading,
        setSendForm,
        setSendPrepared,
        showToast,
        startTxWatch,
        submitGuardRef,
        trackSubmission,
      },
      ...args,
    );
  const handlePathQuote = (...args) =>
    featureHandlePathQuote(
      {
        pathDestAsset,
        pathForm,
        pathSendAsset,
        setLoading,
        setPathQuote,
        showToast,
      },
      ...args,
    );
  const handleUsePath = (...args) =>
    featureHandleUsePath(
      {
        setPathForm,
        showToast,
      },
      ...args,
    );
  const handleClearSendFormMemory = (...args) =>
    featureHandleClearSendFormMemory(
      {
        showToast,
        updateSendForm,
      },
      ...args,
    );
  const handlePathPayment = (...args) =>
    featureHandlePathPayment(
      {
        handleSubmitFailure,
        pathDestAsset,
        pathForm,
        pathQuote,
        pathSendAsset,
        publicKey,
        setBalances,
        setLoading,
        setPathResult,
        setTransactionFailure,
        showToast,
        startTxWatch,
        submitGuardRef,
        trackSubmission,
      },
      ...args,
    );
  const handleClawback = async (e) => {
    e.preventDefault();
    if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
    const asset = clawbackAssets.find(
      (candidate) => candidate.key === clawbackForm.assetKey,
    );
    if (!asset) {
      return showToast(
        messageRef("activity.chooseAnAssetYouIssueWithClawbackEnabled"),
        "error",
      );
    }
    if (!clawbackForm.holder || !clawbackForm.amount) {
      return showToast(messageRef("activity.holderAndAmountRequired"), "error");
    }
    const gate = submitGuardRef.current.begin(
      "clawback",
      `${asset.key}|${clawbackForm.holder}|${clawbackForm.amount}`,
    );
    if (!gate.allowed) return;
    setLoading("clawback");
    try {
      const result = await clawbackWithFreighter(
        publicKey,
        clawbackForm.holder,
        asset.code,
        asset.issuer,
        clawbackForm.amount,
      );
      trackSubmission(result.hash, "clawback");
      setClawbackForm((previous) => ({
        ...previous,
        holder: "",
        amount: "",
      }));
      showToast(
        messageRef("activity.clawbackSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }),
        "success",
        explorerTxUrl(result.hash),
      );
    } catch (err) {
      showToast(err?.message ? err : messageRef("activity.clawbackFailed"), "error");
    } finally {
      submitGuardRef.current.end("clawback");
      setLoading("");
    }
  };
  const handleSponsor = async (e) => {
    e.preventDefault();
    if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
    if (!sponsorForm.sponsoredAccount) {
      return showToast(messageRef("activity.sponsoredAccountRequired"), "error");
    }
    if (!sponsorForm.code || !sponsorForm.issuer) {
      return showToast(messageRef("activity.codeAndIssuerRequired"), "error");
    }
    const gate = submitGuardRef.current.begin(
      "sponsor",
      `${sponsorForm.sponsoredAccount}|${sponsorForm.code}|${sponsorForm.issuer}`,
    );
    if (!gate.allowed) return;
    setLoading("sponsor");
    try {
      const result = await sponsorTrustlineWithFreighter({
        publicKey,
        sponsoredAccount: sponsorForm.sponsoredAccount,
        assetCode: sponsorForm.code,
        assetIssuer: sponsorForm.issuer,
      });
      trackSubmission(result.hash, "sponsorTrustline");
      setSponsorForm({
        sponsoredAccount: "",
        code: "",
        issuer: "",
      });
      showToast(
        messageRef("activity.sponsoredTrustlineSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }),
        "success",
        explorerTxUrl(result.hash),
      );
    } catch (err) {
      showToast(err?.message ? err : messageRef("activity.sponsorTrustlineFailed"), "error");
    } finally {
      submitGuardRef.current.end("sponsor");
      setLoading("");
    }
  };
  const handleOrderBook = (...args) =>
    featureHandleOrderBook(
      {
        offerAsset,
        setLoading,
        setOrderBook,
        setOrderBookError,
      },
      ...args,
    );
  const refreshOfferData = async () => {
    const [nextBalances, nextOffers] = await Promise.all([
      getAccountBalances(publicKey),
      getAccountOffers(publicKey).then((offers) =>
        withOfferOriginalAmounts(offers),
      ),
    ]);
    setBalances(nextBalances);
    setOfferList(nextOffers);
  };
  const handleListOffers = (...args) =>
    featureHandleListOffers(
      {
        publicKey,
        setLoadingOffers,
        setOfferList,
        showToast,
      },
      ...args,
    );
  const handlePlaceOffer = (...args) =>
    featureHandlePlaceOffer(
      {
        assetBalances,
        offerForm,
        publicKey,
        refreshOfferData,
        setLoading,
        setOfferForm,
        showToast,
        startTxWatch,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );
  const handleSacTransfer = (...args) =>
    featureHandleSacTransfer(
      {
        balances,
        handleSubmitFailure,
        publicKey,
        refreshBalances,
        sacForm,
        setLoading,
        setSacForm,
        showToast,
      },
      ...args,
    );
  const handleInspectInnerEnvelope = (...args) =>
    featureHandleInspectInnerEnvelope(
      {
        feeBumpForm,
        setFeeBumpResult,
        setInnerEnvelopeInfo,
        showToast,
      },
      ...args,
    );
  const handleFeeBump = (...args) =>
    featureHandleFeeBump(
      {
        feeBumpForm,
        handleSubmitFailure,
        publicKey,
        setFeeBumpResult,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleCancelOffer = (...args) =>
    featureHandleCancelOffer(
      {
        publicKey,
        refreshOfferData,
        setLoading,
        showToast,
        startTxWatch,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );
  const handleLiquidity = (...args) =>
    featureHandleLiquidity(
      {
        liquidityForm,
        publicKey,
        setBalances,
        setLoading,
        showToast,
        startTxWatch,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );
  const handleHistory = (...args) =>
    featureHandleHistory(
      {
        beginHorizonRead,
        publicKey,
        setHistoryError,
        setHorizonNotice,
        setLoading,
        setNextCursor,
        setPageCursors,
        setTransactions,
        showToast,
      },
      ...args,
    );
  const handleLoadNext = (...args) =>
    featureHandleLoadNext(
      {
        beginHorizonRead,
        nextCursor,
        publicKey,
        setHistoryError,
        setHorizonNotice,
        setLoading,
        setNextCursor,
        setPageCursors,
        setTransactions,
        showToast,
      },
      ...args,
    );
  const handleLoadPrevious = (...args) =>
    featureHandleLoadPrevious(
      {
        beginHorizonRead,
        pageCursors,
        publicKey,
        setHistoryError,
        setHorizonNotice,
        setLoading,
        setNextCursor,
        setPageCursors,
        setTransactions,
        showToast,
      },
      ...args,
    );

  // Issue #513: one watch runs at a time, so a token makes an older watch's
  // remaining polls invisible instead of letting two hashes fight over the box.
  const startTxWatch = useCallback(
    (hash) => {
      const token = watchTokenRef.current + 1;
      watchTokenRef.current = token;
      setTxWatchError(null);
      setTxWatch({
        hash,
        attempts: 0,
        ...txStatusPresentation({
          status: "pending",
          explorerUrl: buildTransactionExplorerUrl(networkId, hash),
        }),
      });
      watchTransactionStatus({
        hash,
        networkId,
        onUpdate: (snapshot) => {
          if (watchTokenRef.current !== token) return;
          setTxWatch({
            ...snapshot,
            ...txStatusPresentation(snapshot),
          });
        },
      }).catch((err) => {
        if (watchTokenRef.current !== token) return;
        setTxWatch(null);
        setTxWatchError(
          err.message || "The transaction watch could not read this hash.",
        );
      });
    },
    [networkId],
  );

  // Issue #513: the same watch that follows a submit also serves a pasted hash,
  // so the hash is validated before it reaches Horizon.
  const handleWatchHash = (e) => {
    e.preventDefault();
    setHashError(null);
    let hash;
    try {
      hash = normaliseTxHash(hashForm);
    } catch (err) {
      return setHashError(
        err.message || "Enter the 64-character transaction hash.",
      );
    }
    setHashForm("");
    startTxWatch(hash);
  };

  // Issue #510: the panel sends the challenge to Freighter to sign and holds
  // the returned JWT only as long as this render needs it.
  const handleWebAuth = (...args) =>
    featureHandleWebAuth(
      {
        publicKey,
        setLoading,
        setWebAuthError,
        setWebAuthResult,
        showToast,
        webAuthForm,
      },
      ...args,
    );

  // Issue #511: an issuer account resolves to its home domain first, so the
  // same form accepts either an account or a domain.
  const handleIssuerLookup = (...args) =>
    featureHandleIssuerLookup(
      {
        issuerInput,
        setIssuerError,
        setIssuerResult,
        setLoading,
      },
      ...args,
    );
  const requireWallet = !publicKey;
  const visibleTransactions = mergeStreamedPayments(
    streamedPayments,
    transactions,
  );
  const currentRegisterSimulationKey = JSON.stringify([
    publicKey,
    networkId,
    labInfo?.network?.contract?.kitewell,
    registerForm.name.trim(),
  ]);
  const registerSimulationReady = isSimulationReady(
    simulationFees,
    simulatedRegisterKey,
    currentRegisterSimulationKey,
  );
  const historyAssets = [
    ...new Set(
      visibleTransactions
        .map((tx) => (tx.asset_type === "native" ? "XLM" : tx.asset_code))
        .filter(Boolean)
        .concat(historyFilters.asset ? [historyFilters.asset] : []),
    ),
  ].sort();
  const filteredTransactions = filterTransactionHistory(visibleTransactions, {
    asset: historyFilters.asset || null,
    direction: publicKey ? historyFilters.direction || null : null,
    publicKey,
  });
  const currentHistoryCursor = pageCursors[pageCursors.length - 1];
  const loadLabInfo = (...args) =>
    featureLoadLabInfo(
      {
        refreshLabState,
        sessionContractId,
        setAdminState,
        setLabError,
        setLabInfo,
        setLabState,
        setLabStateError,
        setLoading,
      },
      ...args,
    );
  const checkRpc = useCallback(async () => {
    setRpcHealth((prev) => ({
      ...prev,
      description: "checking",
    }));
    try {
      const health = await new StellarSdk.rpc.Server(
        getActiveNetwork().rpcUrl,
      ).getHealth();
      const result = {
        ok: health.status === "healthy",
        description: health.status,
        latestLedger: health.latestLedger,
      };
      setRpcHealth(result);
    } catch (error) {
      setRpcHealth((prev) => ({
        ...prev,
        ok: false,
        description: "unreachable",
        latestLedger: null,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }, []);

  // Recheck whenever the user switches networks: the new Horizon/Soroban RPC
  // may be up while the old one is down.
  useEffect(() => {
    checkRpc();
  }, [checkRpc, networkId]);
  const refreshLabState = useCallback(
    async (explicitContractId) => {
      const contractId =
        explicitContractId !== undefined
          ? explicitContractId
          : sessionContractId || labInfo?.network?.contract?.kitewell;
      if (!contractId) {
        setLabState(null);
        setLabStateError(null);
        setAdminState(null);
        return;
      }
      setLoading("labstate");
      setLabStateError(null);
      setAdminState(null);
      try {
        // Always read builder state
        const state = await readKitewellState(contractId, publicKey);
        setLabState(state);

        // Try to read admin state, but don't fail if the contract doesn't have
        // get_pending_admin yet (it's new in this PR and may not be deployed)
        try {
          const admin = await readAdminState(contractId);
          setAdminState(admin);
        } catch {
          // Admin read failed (probably because get_pending_admin doesn't exist
          // on the deployed contract yet), but keep the builder state
          setAdminState(null);
        }
      } catch (e) {
        setLabState(null);
        setLabStateError(
          e.message || "Could not load the lab name from the contract.",
        );
      } finally {
        setLoading("");
      }
    },
    [labInfo, publicKey, sessionContractId],
  );
  const handleBuilderLookup = (...args) =>
    featureHandleBuilderLookup(
      {
        builderAddress,
        labInfo,
        setBuilderLookupError,
        setBuilderLookupResult,
        setLoading,
      },
      ...args,
    );
  const handleRegister = (...args) =>
    featureHandleRegister(
      {
        labInfo,
        networkId,
        publicKey,
        registerForm,
        rpcHealth,
        setLabState,
        setLastRegisterTx,
        setLoading,
        setRegisterForm,
        setSimulatedRegisterKey,
        setSimulationFees,
        setTransactionFailure,
        showToast,
        simulatedRegisterKey,
        simulationFees,
        startTxWatch,
        submitGuardRef,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );

  // Handle signer weight change
  const handleSignerWeightChange = (...args) =>
    featureHandleSignerWeightChange(
      {
        setSignerWeights,
        signerWeights,
      },
      ...args,
    );

  // Handle remove signer
  const handleRemoveSigner = (...args) =>
    featureHandleRemoveSigner(
      {
        highThreshold,
        setSignerWeights,
        setSigners,
        signerWeights,
        signers,
      },
      ...args,
    );

  // Handle add signer
  const handleAddSigner = (...args) =>
    featureHandleAddSigner(
      {
        setSignerWeights,
        setSigners,
        showToast,
        signerWeights,
        signers,
      },
      ...args,
    );

  // Handle setOptions transaction for signer weights and thresholds
  const handleSetOptions = (...args) =>
    featureHandleSetOptions(
      {
        highThreshold,
        lowThreshold,
        medThreshold,
        publicKey,
        setLoading,
        setUnsignedEnvelope,
        showToast,
        signerWeights,
        signers,
        trackFailedSubmit,
      },
      ...args,
    );
  const refreshTtlInfo = (...args) =>
    featureRefreshTtlInfo(
      {
        configuredContractId,
        setLoading,
        setTtlError,
        setTtlForm,
        setTtlInfo,
      },
      ...args,
    );
  const refreshCodeTtl = useCallback(async () => {
    if (!configuredContractId) {
      setCodeTtl(null);
      setCodeTtlError(null);
      return;
    }
    setLoading("code-ttl");
    setCodeTtlError(null);
    try {
      const ttlData = await readContractTTL(configuredContractId);
      setCodeTtl(ttlData);
    } catch (err) {
      setCodeTtl(null);
      setCodeTtlError(err.message || "Could not read the contract code TTL.");
    } finally {
      setLoading("");
    }
  }, [configuredContractId]);
  const handleExtendCodeTtl = (...args) =>
    featureHandleExtendCodeTtl(
      {
        codeTtl,
        configuredContractId,
        publicKey,
        refreshCodeTtl,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleExtendTtl = (...args) =>
    featureHandleExtendTtl(
      {
        configuredContractId,
        publicKey,
        refreshTtlInfo,
        setLoading,
        setTtlResult,
        showToast,
        ttlForm,
        ttlInfo,
      },
      ...args,
    );
  const pollLabEvents = useCallback(async (contractId) => {
    if (!contractId) return;
    try {
      const result = await readKitewellEvents(contractId, {
        cursor: eventCursorRef.current || undefined,
        startLedger: eventStartLedgerRef.current || undefined,
      });
      if (eventStartLedgerRef.current === null && result.latestLedger) {
        eventStartLedgerRef.current = result.latestLedger;
      }
      if (result.cursor) eventCursorRef.current = result.cursor;
      setLabEvents((previous) => {
        const byId = new Map(previous.map((event) => [event.id, event]));
        result.events.forEach((event) => byId.set(event.id, event));
        return [...byId.values()];
      });
      setLabEventsError(null);
    } catch (err) {
      setLabEventsError(err.message || "Could not read contract events.");
    }
  }, []);

  // Start the tail at the ledger open when the Lab tab is first shown, and
  // poll for new register / pause events while it stays open.
  useEffect(() => {
    if (activeTab !== "Lab" || !configuredContractId) {
      if (activeTab !== "Lab") {
        eventCursorRef.current = null;
        eventStartLedgerRef.current = null;
      }
      return undefined;
    }
    eventCursorRef.current = null;
    eventStartLedgerRef.current = null;
    pollLabEvents(configuredContractId);
    const timer = setInterval(
      () => pollLabEvents(configuredContractId),
      EVENT_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [activeTab, configuredContractId, pollLabEvents]);

  // Issue #570: a replay read is one shot from the user's start ledger. It
  // never moves the live tail's cursor or opening ledger.
  const handleReplayEvents = (...args) =>
    featureHandleReplayEvents(
      {
        configuredContractId,
        replayForm,
        setLoading,
        setReplayError,
        setReplayEvents,
      },
      ...args,
    );

  // Issue #643: append fixed-size pages from the contract's builder index.
  const loadBuilderPage = useCallback(
    async (start = 0, explicitContractId, append = false) => {
      const contractId = explicitContractId ?? configuredContractId;
      if (!contractId) {
        setBuilderList(null);
        setBuilderListError(null);
        return;
      }
      setLoading("builders");
      setBuilderListError(null);
      try {
        const page = await listKitewellBuilders(contractId, {
          start,
        });
        setBuilderList((previous) =>
          appendBuilderPage(
            previous,
            {
              ...page,
              start,
            },
            contractId,
          ),
        );
      } catch (err) {
        if (!append) setBuilderList(null);
        setBuilderListError(err.message || "Could not read the builder index.");
      } finally {
        setLoading("");
      }
    },
    [configuredContractId],
  );

  // Issue #572: the draft is the unsigned three-op envelope that only the new
  // account's owner can co-sign. Nothing is submitted until both signatures
  // are present.
  const handleBuildSponsorDraft = (...args) =>
    featureHandleBuildSponsorDraft(
      {
        publicKey,
        setLoading,
        setSponsorDraft,
        setSponsorResult,
        showToast,
        sponsorForm,
      },
      ...args,
    );
  const handleSponsorAccount = (...args) =>
    featureHandleSponsorAccount(
      {
        publicKey,
        setLoading,
        setSponsorDraft,
        setSponsorForm,
        setSponsorResult,
        showToast,
        sponsorForm,
        startTxWatch,
        trackFailedSubmit,
        trackSubmission,
      },
      ...args,
    );

  // Issue #668: the confirmation names the sponsored account and the entry,
  // and only then does Freighter open. Cancelling signs nothing.
  const handleReviewEndSponsorship = (...args) =>
    featureHandleReviewEndSponsorship(
      {
        endSponsorForm,
        setEndSponsorConfirmation,
        setEndSponsorResult,
        showToast,
      },
      ...args,
    );
  const handleEndSponsorship = (...args) =>
    featureHandleEndSponsorship(
      {
        endSponsorConfirmation,
        publicKey,
        setEndSponsorConfirmation,
        setEndSponsorForm,
        setEndSponsorResult,
        setLoading,
        showToast,
        trackFailedSubmit,
      },
      ...args,
    );

  // Issue #541: stopping the watch aborts only the polling loop.
  const stopOfferWatch = useCallback(() => {
    offerWatchRef.current?.controller.abort();
    offerWatchRef.current = null;
  }, []);
  const handleWatchOffer = (...args) =>
    featureHandleWatchOffer(
      {
        offerWatchId,
        offerWatchRef,
        offerWatchTokenRef,
        publicKey,
        setOfferWatch,
        setOfferWatchError,
        stopOfferWatch,
      },
      ...args,
    );
  const copyContractId = (...args) =>
    featureCopyContractId(
      {
        showToast,
      },
      ...args,
    );
  const copyDataValue = (...args) =>
    featureCopyDataValue(
      {
        showToast,
      },
      ...args,
    );
  const handleDeploy = (...args) =>
    featureHandleDeploy(
      {
        activeNetwork,
        confirmRedeploy,
        publicKey,
        refreshLabState,
        sessionContractId,
        setConfirmRedeploy,
        setDeployError,
        setDeployedContracts,
        setLoading,
        setSessionContractId,
        showToast,
        wasmFile,
      },
      ...args,
    );
  const handleComposeAdd = (event) => {
    event.preventDefault();
    if (composeOps.length >= MAX_COMPOSED_OPERATIONS) {
      return showToast(
        messageRef("activity.aTransactionCanContainAtMostMAXCOMPOSEDOPERATIONSOperations", { MAX_COMPOSED_OPERATIONS: String(MAX_COMPOSED_OPERATIONS) }),
        "error",
      );
    }
    const entry = {
      type: composeForm.type,
    };
    if (composeForm.type === "payment") {
      const selected = balances.find((b) => b.key === composeForm.assetKey);
      entry.destination = composeForm.destination.trim();
      entry.amount = composeForm.amount;
      entry.asset =
        selected && !selected.isNative
          ? {
              isNative: false,
              code: selected.code,
              issuer: selected.issuer,
            }
          : {
              isNative: true,
            };
    } else if (composeForm.type === "changeTrust") {
      entry.code = composeForm.code.trim();
      entry.issuer = composeForm.issuer.trim();
      entry.limit = composeForm.limit;
    } else {
      entry.name = composeForm.name.trim();
      entry.value = composeForm.value;
    }
    try {
      buildComposedOperation(entry);
    } catch (err) {
      return showToast(err.message, "error");
    }
    composeId.current += 1;
    setComposeOps((previous) => [
      ...previous,
      {
        ...entry,
        id: composeId.current,
      },
    ]);
    setComposeForm((previous) => ({
      ...previous,
      destination: "",
      amount: "",
      code: "",
      issuer: "",
      limit: "1000000",
      name: "",
      value: "",
    }));
    setComposeResult(null);
    setComposeError(null);
  };
  const moveComposeOperation = (index, offset) => {
    setComposeOps((previous) => {
      const target = index + offset;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setComposeResult(null);
    setComposeError(null);
  };
  const removeComposeOperation = (index) => {
    setComposeOps((previous) => previous.filter((_, i) => i !== index));
    setComposeResult(null);
    setComposeError(null);
  };
  const handleComposeSubmit = async () => {
    if (composeOps.length === 0) {
      setComposeError("Add at least one operation before signing.");
      return;
    }
    if (!publicKey) {
      return showToast(messageRef("shell.connectFirst"), "error");
    }
    setLoading("compose");
    setComposeError(null);
    setComposeResult(null);
    try {
      const result = await submitComposedOperations(publicKey, composeOps);
      setComposeResult({
        hash: result.hash,
        explorerUrl: explorerTxUrl(result.hash),
      });
      setComposeOps([]);
      showToast(
        messageRef("activity.composedTransactionSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }),
      );
      try {
        const next = await getAccountBalances(publicKey);
        setBalances(next);
      } catch {
        /* balance refresh is best-effort */
      }
    } catch (err) {
      setComposeError(err.message || "Composed transaction failed.");
      showToast(err?.message ? err : messageRef("activity.composeFailed"), "error");
    } finally {
      setLoading("");
    }
  };
  const loadFeeStats = (...args) =>
    featureLoadFeeStats(
      {
        setFeeStats,
        setFeeStatsError,
        setLoading,
      },
      ...args,
    );
  const applyFeePreset = (...args) =>
    featureApplyFeePreset(
      {
        feeStats,
        setFeeSetting,
        showToast,
      },
      ...args,
    );
  const handleCustomFee = (...args) =>
    featureHandleCustomFee(
      {
        customFee,
        setFeeSetting,
        showToast,
      },
      ...args,
    );
  const refreshClawbackAssets = async () => {
    if (!publicKey) {
      setClawbackAssets([]);
      return;
    }
    try {
      const next = await getAccountBalances(publicKey);
      setClawbackAssets(
        next.filter(
          (balance) => !balance.isNative && balance.issuer === publicKey,
        ),
      );
    } catch {
      setClawbackAssets([]);
    }
  };
  const refreshIssuerPanel = (...args) =>
    featureRefreshIssuerPanel(
      {
        publicKey,
        setIssuedTrustlines,
        setIssuedTrustlinesError,
        setIssuerConfig,
        setIssuerConfigError,
        setIssuerForm,
        setLoading,
      },
      ...args,
    );
  const handleSetIssuerOptions = (...args) =>
    featureHandleSetIssuerOptions(
      {
        issuerConfig,
        issuerForm,
        publicKey,
        refreshBalances,
        refreshIssuerPanel,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleAllowTrust = (...args) =>
    featureHandleAllowTrust(
      {
        publicKey,
        refreshIssuerPanel,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleInspect = (...args) =>
    featureHandleInspect(
      {
        activeNetwork,
        inspectForm,
        setInspectError,
        setInspectResult,
      },
      ...args,
    );
  const handleDecodeEnvelope = (...args) =>
    featureHandleDecodeEnvelope(
      {
        activeNetwork,
        envelopeXdr,
        setDecodeError,
        setDecodedEnvelope,
      },
      ...args,
    );
  const handleBuildMuxed = (...args) =>
    featureHandleBuildMuxed(
      {
        muxedBuildForm,
        setMuxedBuildResult,
        setMuxedError,
      },
      ...args,
    );
  const handleSplitMuxed = (...args) =>
    featureHandleSplitMuxed(
      {
        muxedSplitForm,
        setMuxedError,
        setMuxedSplitResult,
      },
      ...args,
    );
  const handleProposeAdmin = (...args) =>
    featureHandleProposeAdmin(
      {
        activeContractId,
        adminState,
        proposeAdminForm,
        publicKey,
        refreshLabState,
        setLoading,
        showToast,
      },
      ...args,
    );
  const handleAcceptAdmin = (...args) =>
    featureHandleAcceptAdmin(
      {
        activeContractId,
        adminState,
        publicKey,
        refreshLabState,
        setLoading,
        showToast,
      },
      ...args,
    );
  const activateTab = setActiveTab;
  const handleSimulateRegister = (...args) =>
    featureHandleSimulateRegister(
      {
        labInfo,
        networkId,
        publicKey,
        registerForm,
        setLoading,
        setSimulatedRegisterKey,
        setSimulationFees,
        showToast,
      },
      ...args,
    );
  const handleSep7UriChange = (...args) =>
    featureHandleSep7UriChange(
      {
        setSendForm,
        setSep7Request,
        setSep7Uri,
        showToast,
      },
      ...args,
    );
  const handleTabKeyDown = (event, index) => {
    let nextIndex;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    else return;
    event.preventDefault();
    activateTab(TABS[nextIndex]);
    tabRefs.current[nextIndex]?.focus();
  };
  useEffect(() => {
    const destination = sendForm.destination.trim();
    if (!destination || !destination.includes("*")) {
      setResolvedFederation(null);
      return;
    }
    let cancelled = false;
    setLoading("resolve");
    setResolvedFederation(null);
    resolveFederationAddress(destination)
      .then((account) => {
        if (!cancelled) setResolvedFederation(account);
      })
      .catch((err) => {
        if (!cancelled)
          showToast((err.message ? err : messageRef("activity.federationLookupFailed")), "error");
      })
      .finally(() => {
        if (!cancelled) setLoading("");
      });
    return () => {
      cancelled = true;
    };
  }, [sendForm.destination]);
  const txWatchPanel = (
    <div className="section">
      <h2><LocalizedMessage id="ui.transactionStatus" /></h2>
      <p className="muted"><LocalizedMessage id="ui.aTransactionSubmittedHereIsFollowedUntilItReachesTheLedger" /></p>

      {txWatch && (
        <div
          className={
            txWatch.status === "failed" || txWatch.status === "expired"
              ? "info-box info-box--warning"
              : "info-box"
          }
          role="status"
          aria-live="polite"
        >
          <span className="eyebrow">
            <code>{txWatch.hash}</code> · {txWatch.status}
          </span>
          <p className="muted">{txWatch.text}</p>
          <a
            className="text-link"
            href={txWatch.explorerUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              marginTop: 6,
              display: "inline-block",
            }}
          ><LocalizedMessage id="shell.explorer" /></a>
        </div>
      )}
      {txWatchError && (
        <div className="info-box info-box--warning">
          <span className="eyebrow"><LocalizedMessage id="ui.transactionWatch" /></span>
          <p className="muted">{txWatchError}</p>
        </div>
      )}

      <form className="form" onSubmit={handleWatchHash}>
        <label className="label" htmlFor="watch-tx-hash"><LocalizedMessage id="ui.watchATransactionHash" /></label>
        <input
          id="watch-tx-hash"
          className="input"
          type="text"
          placeholder="64 hexadecimal characters"
          maxLength={64}
          value={hashForm}
          onChange={(e) => setHashForm(e.target.value)}
          aria-describedby="watch-tx-hash-help"
          required
        />
        <p
          className="muted"
          id="watch-tx-hash-help"
          role={hashError ? "alert" : undefined}
        >
          {hashError ||
            "Paste any transaction hash from this network to follow it."}
        </p>
        <button
          className="btn btn--primary"
          type="submit"
          disabled={loading === "issue"}
        ><LocalizedMessage id="ui.watchStatus" /></button>
      </form>
    </div>
  );
  return {
    accountDetails,
    activateTab,
    activeContractId,
    activeNetwork,
    activeTab,
    adminState,
    applyFeePreset,
    assetBalances,
    balances,
    baseReserveInStroops,
    bookClearGenerationRef,
    bookPair,
    builderAddress,
    builderList,
    builderListError,
    builderLookupError,
    builderLookupResult,
    claimableBalances,
    claimableToClaim,
    codeTtl,
    codeTtlError,
    configuredContractId,
    confirmRedeploy,
    contractCallBlock,
    contractStatus,
    copyContractId,
    copyDataValue,
    createAccountForm,
    createAccountResult,
    currentBookResult,
    currentHistoryCursor,
    customFee,
    customNetworkChecking,
    customNetworkForm,
    decodeError,
    decodedEnvelope,
    deployError,
    deployedContracts,
    endSponsorConfirmation,
    endSponsorForm,
    endSponsorResult,
    envelopeXdr,
    failedSubmits,
    feeBumpForm,
    feeBumpResult,
    feeSetting,
    feeStats,
    feeStatsError,
    fillOfferPrice,
    filteredTransactions,
    freighterInstalled,
    friendbotAvailable,
    friendbotResult,
    handleAcceptAdmin,
    handleAddSigner,
    handleAllowTrust,
    handleBuildMuxed,
    handleBuildSponsorDraft,
    handleBuilderLookup,
    handleCancelOffer,
    handleChangeLimit,
    handleClaimClaimable,
    handleClawbackClaimable,
    handleClearSendFormMemory,
    handleConfirmSend,
    handleConfirmedSend,
    handleConnect,
    handleCreateAccount,
    handleCustomFee,
    handleDecodeEnvelope,
    handleDeploy,
    handleDisconnect,
    handleDownloadAccountSnapshot,
    handleDownloadFailedSubmits,
    handleEndSponsorship,
    handleExtendCodeTtl,
    handleExtendTtl,
    handleFeeBump,
    handleFund,
    handleHistory,
    handleInspect,
    handleInspectInnerEnvelope,
    handleIssuerLookup,
    handleLiquidity,
    handleListOffers,
    handleLoadMoreTrades,
    handleLoadNext,
    handleLoadPrevious,
    handleMergeAccount,
    handleNetworkChange,
    handleOrderBook,
    handlePathPayment,
    handlePathQuote,
    handlePlaceOffer,
    handlePreviewEnvelope,
    handleProposeAdmin,
    handleRegister,
    handleRemoveCustomNetwork,
    handleRemoveSigner,
    handleRemoveTrust,
    handleReplayEvents,
    handleReviewEndSponsorship,
    handleRevokeSponsorship,
    handleSacTransfer,
    handleSaveCustomNetwork,
    handleSend,
    handleSep7UriChange,
    handleSetIssuerOptions,
    handleSetOptions,
    handleSignerWeightChange,
    handleSimulateRegister,
    handleSplitMuxed,
    handleSponsorAccount,
    handleTabKeyDown,
    handleTrades,
    handleTrust,
    handleUsePath,
    handleWatchOffer,
    handleWebAuth,
    hideZeroCreditAssets,
    highThreshold,
    historyAssets,
    historyError,
    historyFilters,
    horizonNotice,
    innerEnvelopeInfo,
    inspectError,
    inspectForm,
    inspectResult,
    issuedTrustlines,
    issuedTrustlinesError,
    issuerConfig,
    issuerConfigError,
    issuerError,
    issuerForm,
    issuerInput,
    issuerResult,
    labError,
    labEvents,
    labEventsError,
    labInfo,
    labState,
    labStateError,
    lastRegisterTx,
    limitChangeForm,
    liquidityForm,
    loadBuilderPage,
    loadFeeStats,
    loadLabInfo,
    loading,
    loadingOffers,
    lowThreshold,
    medThreshold,
    memoField,
    mergeBlockers,
    mergeForm,
    muxedBuildForm,
    muxedBuildResult,
    muxedError,
    muxedSendBase,
    muxedSplitForm,
    muxedSplitResult,
    networkId,
    nextCursor,
    offerForm,
    offerList,
    offerWatch,
    offerWatchError,
    offerWatchId,
    orderBook,
    orderBookError,
    outgoingSponsorships,
    pageCursors,
    parsedBookPair,
    pathForm,
    pathModeField,
    pathQuote,
    pathResult,
    pollLabEvents,
    poolShares,
    proposeAdminForm,
    publicKey,
    qrCodeDataUrl,
    refreshBalances,
    refreshClawbackAssets,
    refreshCodeTtl,
    refreshIssuerPanel,
    refreshLabState,
    refreshReserve,
    refreshTtlInfo,
    registerForm,
    registerSimulationReady,
    replayError,
    replayEvents,
    replayForm,
    requireWallet,
    reserveError,
    reserveSubentryCount,
    sacForm,
    selectedSendAsset,
    selectedSendAssetAvailable,
    selectedTxHash,
    sellableAssets,
    sendForm,
    sendPrepared,
    sep7Request,
    sep7Uri,
    sessionContractId,
    setBookPair,
    setBuilderAddress,
    setConfirmRedeploy,
    setCreateAccountForm,
    setCustomFee,
    setCustomNetworkForm,
    setDeployError,
    setEndSponsorConfirmation,
    setEndSponsorForm,
    setEnvelopeXdr,
    setFeeBumpForm,
    setHideZeroCreditAssets,
    setHighThreshold,
    setHistoryFilters,
    setInnerEnvelopeInfo,
    setInspectForm,
    setIssuerForm,
    setIssuerInput,
    setLimitChangeForm,
    setLiquidityForm,
    setLowThreshold,
    setMedThreshold,
    setMergeForm,
    setMuxedBuildForm,
    setMuxedSplitForm,
    setOfferForm,
    setOfferWatchId,
    setProposeAdminForm,
    setRegisterForm,
    setReplayForm,
    setReserveSubentryCount,
    setSacForm,
    setSelectedTxHash,
    setSendPrepared,
    setSignerInput,
    setSigningConfirmationOpen,
    setSimulatedRegisterKey,
    setSimulationFees,
    setSponsorDraft,
    setSponsorForm,
    setTrustForm,
    setTtlForm,
    setWasmFile,
    setWebAuthForm,
    showToast,
    signerInput,
    signerWeights,
    signers,
    signingConfirmationOpen,
    simulationFees,
    sponsorDraft,
    sponsorForm,
    sponsorResult,
    sponsoredTrustlines,
    sponsoredTrustlinesError,
    sponsoredTrustlinesLoading,
    sponsorshipsError,
    stopOfferWatch,
    streamState,
    submitted,
    tabRefs,
    toast,
    trades,
    tradesNextCursor,
    transactionFailure,
    trustForm,
    trustlineAffordable,
    trustlineAlreadyExists,
    trustlineCheckError,
    trustlineMinimum,
    ttlError,
    ttlForm,
    ttlInfo,
    ttlResult,
    txWatchPanel,
    unsignedEnvelope,
    updatePathForm,
    updateSendForm,
    visibleAssetBalances,
    visibleTransactions,
    wasmFile,
    webAuthError,
    webAuthForm,
    webAuthResult,
    xlmBalance,
  };
}
