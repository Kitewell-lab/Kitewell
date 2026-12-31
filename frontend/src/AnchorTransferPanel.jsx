import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authenticateWebAuthSession } from "./sep10WebAuth.js";
import {
  listEnabledTransferAssets,
  listenForInteractiveCompletion,
  loadAnchorConfiguration,
  openInteractivePopup,
  prepareWithdrawalPayment,
  startInteractiveTransfer,
} from "./sep24Transfer.js";
import {
  ANCHOR_TRANSFER_STATUSES,
  anchorTransferExplorerUrl,
  buildTransferServerUrl,
  createAnchorTransferPoller,
  createAnchorTransferRecord,
  isTerminalAnchorStatus,
  loadAnchorTransfers,
  mergeAnchorTransferUpdate,
  removeAnchorTransfer,
  sessionMatchesTransferServer,
  transferServerUrlsMatch,
  upsertAnchorTransfer,
} from "./anchorTransferTracker.js";
import { persistentStore } from "./persistentStore.js";
import { signChallengeWithFreighter } from "./freighter.js";

function formatTimestamp(iso) {
  if (!iso) return "—";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return String(iso);
  return new Date(parsed).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function limitsLabel(action) {
  if (!action?.enabled) return "Not enabled";
  const parts = [];
  if (action.minAmount !== null && action.minAmount !== undefined) {
    parts.push(`min ${action.minAmount}`);
  }
  if (action.maxAmount !== null && action.maxAmount !== undefined) {
    parts.push(`max ${action.maxAmount}`);
  }
  if (action.feeFixed !== null && action.feeFixed !== undefined) {
    parts.push(`fixed fee ${action.feeFixed}`);
  }
  if (action.feePercent !== null && action.feePercent !== undefined) {
    parts.push(`fee ${action.feePercent}%`);
  }
  return parts.length ? parts.join(" · ") : "Enabled";
}

export default function AnchorTransferPanel({
  publicKey,
  networkId,
  networkContext,
  balances = [],
  walletName = "Freighter",
  onPrepareWithdrawalPayment,
  onNavigateToAssets,
  onToast,
  fetchFn = globalThis.fetch,
  openWindow = typeof globalThis.open === "function" ? globalThis.open.bind(globalThis) : null,
  signChallenge = (unsignedXdr, account) => signChallengeWithFreighter(unsignedXdr, account),
  store = persistentStore,
}) {
  const [anchorInput, setAnchorInput] = useState("");
  const [anchorConfig, setAnchorConfig] = useState(null);
  const [anchorLoading, setAnchorLoading] = useState(false);
  const [anchorError, setAnchorError] = useState("");

  // Session handles stay strictly in memory (ref), keyed by anchor domain.
  const sessionsRef = useRef(new Map());
  const [sessionMetaByDomain, setSessionMetaByDomain] = useState({});
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");

  const [amountInput, setAmountInput] = useState("");
  const [transferBusy, setTransferBusy] = useState("");
  const [transferError, setTransferError] = useState("");
  const [activePopup, setActivePopup] = useState(null);
  const completionCleanupRef = useRef(null);

  const [transfers, setTransfers] = useState([]);
  const [trackerError, setTrackerError] = useState("");
  const [authNeededById, setAuthNeededById] = useState({});
  const pollersRef = useRef(new Map());
  const scopeKey = `${networkId || ""}|${publicKey || ""}`;

  const clearAllSessions = useCallback(() => {
    for (const handle of sessionsRef.current.values()) {
      handle?.clear?.();
    }
    sessionsRef.current.clear();
    setSessionMetaByDomain({});
  }, []);

  const stopAllPollers = useCallback(() => {
    for (const poller of pollersRef.current.values()) {
      poller.stop();
    }
    pollersRef.current.clear();
  }, []);

  // Wipe in-memory sessions and active popup listeners when account or network changes or on unmount.
  useEffect(() => {
    return () => {
      clearAllSessions();
      stopAllPollers();
      completionCleanupRef.current?.();
      completionCleanupRef.current = null;
    };
  }, [scopeKey, clearAllSessions, stopAllPollers]);

  // Reload saved non-secret transfers from persistent storage whenever network or wallet changes.
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      if (!networkId || !publicKey) {
        if (!cancelled) {
          setTransfers([]);
          setAuthNeededById({});
        }
        return;
      }
      try {
        const saved = await loadAnchorTransfers(networkId, publicKey, store);
        if (!cancelled) {
          setTransfers(saved);
          setAuthNeededById({});
        }
      } catch (err) {
        if (!cancelled) {
          setTrackerError(err?.message || "Could not load saved anchor transfers.");
        }
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [networkId, publicKey, store]);

  const persistTransferUpdate = useCallback(
    async (nextRecord) => {
      if (!networkId || !publicKey) return;
      const updatedList = await upsertAnchorTransfer(networkId, publicKey, nextRecord, store);
      setTransfers(updatedList);
      setAuthNeededById((prev) => {
        if (!prev[nextRecord.id]) return prev;
        const copy = { ...prev };
        delete copy[nextRecord.id];
        return copy;
      });
    },
    [networkId, publicKey, store]
  );

  // Maintain pollers for unfinished transfers (stops on terminal status, auth required, or tab hide).
  useEffect(() => {
    const activeIds = new Set();
    for (const transfer of transfers) {
      if (isTerminalAnchorStatus(transfer.status) || authNeededById[transfer.id]) {
        const existing = pollersRef.current.get(transfer.id);
        if (existing) {
          existing.stop();
          pollersRef.current.delete(transfer.id);
        }
        continue;
      }
      activeIds.add(transfer.id);
      if (!pollersRef.current.has(transfer.id)) {
        const poller = createAnchorTransferPoller({
          transfer,
          getSession: (item) => sessionsRef.current.get(item.anchorDomain) ?? null,
          fetchFn,
          onUpdate: async (updated) => {
            await persistTransferUpdate(updated);
          },
          onAuthRequired: (item, err) => {
            pollersRef.current.delete(item.id);
            setAuthNeededById((prev) => ({
              ...prev,
              [item.id]: err?.message || `Sign in to ${item.anchorDomain} to refresh this transfer.`,
            }));
          },
          onError: (_item, err) => {
            setTrackerError(err?.message || "Could not refresh anchor transfer status.");
          },
        });
        pollersRef.current.set(transfer.id, poller);
        poller.start();
      }
    }
    for (const [id, poller] of pollersRef.current.entries()) {
      if (!activeIds.has(id)) {
        poller.stop();
        pollersRef.current.delete(id);
      }
    }
  }, [transfers, authNeededById, fetchFn, persistTransferUpdate]);

  const enabledAssets = useMemo(
    () =>
      anchorConfig?.info
        ? listEnabledTransferAssets(anchorConfig.info, anchorConfig.currencies, balances)
        : [],
    [anchorConfig, balances]
  );

  const currentDomain = anchorConfig?.homeDomain || "";
  const rawSessionMeta = currentDomain ? sessionMetaByDomain[currentDomain] ?? null : null;
  const currentSessionMeta =
    rawSessionMeta &&
    (!anchorConfig?.transferServerUrl ||
      transferServerUrlsMatch(rawSessionMeta.transferServerUrl, anchorConfig.transferServerUrl))
      ? rawSessionMeta
      : null;

  async function handleLoadAnchor(event) {
    event?.preventDefault?.();
    setAnchorLoading(true);
    setAnchorError("");
    setTransferError("");
    setAuthError("");
    try {
      const config = await loadAnchorConfiguration({
        domainOrIssuer: anchorInput,
        networkPassphrase: networkContext?.passphrase || "",
        fetchFn,
      });
      setAnchorConfig(config);
      if (config.infoError) {
        setAnchorError(config.infoError);
      }
    } catch (err) {
      setAnchorConfig(null);
      setAnchorError(err?.message || "Could not load anchor configuration.");
    } finally {
      setAnchorLoading(false);
    }
  }

  async function signInToAnchor(configOverride = null) {
    const config = configOverride || anchorConfig;
    if (!publicKey) {
      setAuthError("Connect a wallet before signing in to an anchor.");
      return null;
    }
    if (!config?.webAuthEndpoint || !config?.signingKey) {
      setAuthError("This anchor does not publish both WEB_AUTH_ENDPOINT and SIGNING_KEY.");
      return null;
    }
    if (config.networkMismatch) {
      setAuthError("This anchor is configured for a different Stellar network than the one selected in the Lab.");
      return null;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      const handle = await authenticateWebAuthSession({
        endpoint: config.webAuthEndpoint,
        account: publicKey,
        serverAccount: config.signingKey,
        homeDomains: [config.homeDomain],
        sign: (unsignedXdr) => signChallenge(unsignedXdr, publicKey),
        fetchFn,
        networkPassphrase: networkContext?.passphrase,
      });
      const boundSession = {
        ...handle,
        transferServerUrl: config.transferServerUrl || null,
      };
      sessionsRef.current.set(config.homeDomain, boundSession);
      setSessionMetaByDomain((prev) => ({
        ...prev,
        [config.homeDomain]: {
          subject: handle.session.subject,
          expiresAtMs: handle.session.expiresAtMs,
          expired: handle.session.expired,
          transferServerUrl: boundSession.transferServerUrl,
        },
      }));
      // Re-enable polling only for transfers whose stored server matches this anchor's declared transfer server.
      setAuthNeededById((prev) => {
        const next = { ...prev };
        for (const transfer of transfers) {
          if (
            transfer.anchorDomain === config.homeDomain &&
            sessionMatchesTransferServer(boundSession, transfer)
          ) {
            delete next[transfer.id];
          }
        }
        return next;
      });
      onToast?.(`Signed in to ${config.homeDomain} (in memory only).`);
      return boundSession;
    } catch (err) {
      setAuthError(err?.message || "Anchor web authentication failed.");
      return null;
    } finally {
      setAuthLoading(false);
    }
  }

  function handleSignOutAnchor() {
    if (!currentDomain) return;
    sessionsRef.current.get(currentDomain)?.clear?.();
    sessionsRef.current.delete(currentDomain);
    setSessionMetaByDomain((prev) => {
      const copy = { ...prev };
      delete copy[currentDomain];
      return copy;
    });
    onToast?.(`Signed out of ${currentDomain}.`);
  }

  async function handleStartTransfer(asset, kind) {
    if (!publicKey) {
      setTransferError("Connect a wallet first.");
      return;
    }
    if (!anchorConfig?.transferServerUrl) {
      setTransferError("This anchor does not publish a SEP-24 transfer server.");
      return;
    }
    setTransferBusy(`${kind}:${asset.code}`);
    setTransferError("");
    setActivePopup(null);
    try {
      const existing = sessionsRef.current.get(anchorConfig.homeDomain) ?? null;
      const session =
        existing && transferServerUrlsMatch(existing.transferServerUrl, anchorConfig.transferServerUrl)
          ? existing
          : null;
      const started = await startInteractiveTransfer({
        transferServerUrl: anchorConfig.transferServerUrl,
        kind,
        assetCode: asset.rawCode,
        assetIssuer: asset.assetIssuer,
        account: publicKey,
        amount: amountInput,
        session,
        anchorDomain: anchorConfig.homeDomain,
        declaredOrigins: anchorConfig.declaredOrigins,
        networkMismatch: anchorConfig.networkMismatch,
        fetchFn,
      });

      const initialRecord = createAnchorTransferRecord({
        id: started.id,
        anchorDomain: anchorConfig.homeDomain,
        transferServerUrl: anchorConfig.transferServerUrl,
        kind,
        assetCode: asset.code,
        assetIssuer: asset.assetIssuer,
        rawStatus: "incomplete",
      });
      await persistTransferUpdate(initialRecord);

      completionCleanupRef.current?.();
      completionCleanupRef.current = listenForInteractiveCompletion({
        expectedOrigin: started.origin,
        expectedId: started.id,
        onComplete: async (payload) => {
          const current =
            transfers.find((item) => item.id === payload.id) || initialRecord;
          const merged = mergeAnchorTransferUpdate(current, payload);
          await persistTransferUpdate(merged);
          setActivePopup((prev) => (prev && prev.id === payload.id ? { ...prev, completed: true } : prev));
          onToast?.(`Anchor reported status "${merged.rawStatus}" for transfer ${payload.id}.`);
        },
      });

      const popupResult = openInteractivePopup({
        url: started.url,
        origin: started.origin,
        openWindow,
      });
      setActivePopup({
        id: started.id,
        kind,
        assetCode: asset.code,
        url: started.url,
        origin: started.origin,
        blocked: popupResult.blocked,
        completed: false,
      });
    } catch (err) {
      if (err?.code === "WEB_AUTH_EXPIRED") {
        sessionsRef.current.delete(anchorConfig.homeDomain);
        setSessionMetaByDomain((prev) => {
          const copy = { ...prev };
          delete copy[anchorConfig.homeDomain];
          return copy;
        });
      }
      setTransferError(err?.message || `Could not start interactive ${kind}.`);
    } finally {
      setTransferBusy("");
    }
  }

  async function handleRefreshForTransfer(transfer) {
    setTrackerError("");
    if (authNeededById[transfer.id]) {
      try {
        const transferUrl = buildTransferServerUrl(transfer);
        const config =
          anchorConfig?.homeDomain === transfer.anchorDomain &&
          transferServerUrlsMatch(anchorConfig.transferServerUrl, transferUrl)
            ? anchorConfig
            : await loadAnchorConfiguration({
                domainOrIssuer: transfer.anchorDomain,
                networkPassphrase: networkContext?.passphrase || "",
                fetchFn,
              });
        if (!transferServerUrlsMatch(config?.transferServerUrl, transferUrl)) {
          const declared = config?.transferServerUrl || "none";
          const message = `Refused: ${transfer.anchorDomain} declares transfer server ${declared}, which does not match this transfer's server (${transferUrl}).`;
          setAuthNeededById((prev) => ({ ...prev, [transfer.id]: message }));
          setTrackerError(message);
          return;
        }
        const handle = await signInToAnchor(config);
        if (!handle) return;
      } catch (err) {
        setTrackerError(err?.message || "Could not sign in to refresh transfer.");
        return;
      }
    }
    const poller = pollersRef.current.get(transfer.id);
    if (poller) {
      await poller.pollOnce({ force: true });
    } else {
      setAuthNeededById((prev) => {
        const copy = { ...prev };
        delete copy[transfer.id];
        return copy;
      });
    }
  }

  function handlePrepareWithdrawal(transfer) {
    setTrackerError("");
    try {
      const draft = prepareWithdrawalPayment(transfer, { balances });
      if (!draft.hasTrustline && draft.missingTrustlineMessage) {
        setTrackerError(draft.missingTrustlineMessage);
        return;
      }
      onPrepareWithdrawalPayment?.(draft, transfer);
    } catch (err) {
      setTrackerError(err?.message || "Could not prepare withdrawal payment.");
    }
  }

  async function handleRemoveTransfer(transfer) {
    setTrackerError("");
    try {
      const updated = await removeAnchorTransfer(networkId, publicKey, transfer.id, { store });
      setTransfers(updated);
    } catch (err) {
      setTrackerError(err?.message || "Could not remove transfer.");
    }
  }

  return (
    <section className="section" aria-labelledby="anchor-panel-title">
      <h2 id="anchor-panel-title">Anchor transfers (SEP-24)</h2>
      <p className="muted">
        Look up an anchor&apos;s <code>stellar.toml</code> and SEP-24 transfer server info, sign in
        with {walletName} (token held in memory only), and start interactive deposits or
        withdrawals.
      </p>

      <form className="form" onSubmit={handleLoadAnchor}>
        <label className="label" htmlFor="anchor-domain-input">
          Anchor domain or issuer account
        </label>
        <input
          id="anchor-domain-input"
          className="input"
          type="text"
          placeholder="testanchor.stellar.org or G…"
          value={anchorInput}
          onChange={(event) => setAnchorInput(event.target.value)}
          required
        />
        <button className="btn btn--primary" type="submit" disabled={anchorLoading}>
          {anchorLoading ? "Loading anchor…" : "Load anchor"}
        </button>
      </form>

      {anchorError && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Anchor lookup</span>
          <p className="muted">{anchorError}</p>
        </div>
      )}

      {anchorConfig && (
        <div className="info-box">
          <span className="eyebrow">Anchor · {anchorConfig.homeDomain}</span>
          <div className="metadata-grid">
            <div>
              <span className="metadata-label">Organisation</span>
              <span className="metadata-value">{anchorConfig.orgName || "Not published"}</span>
            </div>
            <div>
              <span className="metadata-label">Transfer server</span>
              <span className="metadata-value">
                {anchorConfig.transferServerUrl || "Not published"}
              </span>
            </div>
            <div>
              <span className="metadata-label">Web auth</span>
              <span className="metadata-value">
                {anchorConfig.webAuthEndpoint || "Not published"}
              </span>
            </div>
          </div>

          {anchorConfig.networkMismatch && (
            <p className="info-box info-box--warning" role="alert">
              Network mismatch: this anchor declares{" "}
              <code>{anchorConfig.networkPassphrase}</code>, which differs from the Lab&apos;s
              active network. Interactive transfers are disabled.
            </p>
          )}

          <div className="subhead">Web-auth session (in memory only)</div>
          {currentSessionMeta ? (
            <div className="section__row" role="status" aria-live="polite">
              <span className="muted">
                Signed in as {currentSessionMeta.subject} · expires{" "}
                {formatTimestamp(new Date(currentSessionMeta.expiresAtMs).toISOString())}
              </span>
              <button
                className="btn btn--secondary btn--sm"
                type="button"
                onClick={handleSignOutAnchor}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="section__row">
              <button
                className="btn btn--primary btn--sm"
                type="button"
                disabled={
                  authLoading ||
                  !publicKey ||
                  !anchorConfig.webAuthEndpoint ||
                  !anchorConfig.signingKey ||
                  anchorConfig.networkMismatch
                }
                onClick={() => void signInToAnchor()}
              >
                {authLoading ? `Signing in with ${walletName}…` : "Sign in to anchor"}
              </button>
              {!publicKey && <span className="muted">Connect a wallet to authenticate.</span>}
            </div>
          )}
          {authError && (
            <p className="muted" role="alert">
              {authError}
            </p>
          )}

          <div className="subhead">Enabled SEP-24 assets</div>
          <label className="label" htmlFor="anchor-amount-input">
            Optional amount hint (anchors may also collect fields or KYC in the interactive window)
          </label>
          <input
            id="anchor-amount-input"
            className="input"
            type="text"
            inputMode="decimal"
            placeholder="Leave blank to enter in the anchor popup"
            value={amountInput}
            onChange={(event) => setAmountInput(event.target.value)}
          />

          {enabledAssets.length > 0 ? (
            <ul className="balance-list">
              {enabledAssets.map((asset) => (
                <li key={asset.rawCode} className="balance-row">
                  <div>
                    <strong>{asset.code}</strong>
                    {asset.assetIssuer && (
                      <span className="muted"> · Issuer {asset.assetIssuer}</span>
                    )}
                    <div className="muted">
                      Deposit: {limitsLabel(asset.deposit)} · Withdraw: {limitsLabel(asset.withdraw)}
                    </div>
                    {!asset.hasTrustline && (
                      <div className="muted">
                        No trustline for {asset.code} on this account — add a trustline first.{" "}
                        {onNavigateToAssets && (
                          <button
                            className="btn btn--secondary btn--sm"
                            type="button"
                            onClick={() => onNavigateToAssets(asset)}
                          >
                            Add trustline in Assets
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="balance-row__actions">
                    {asset.deposit.enabled && (
                      <button
                        className="btn btn--primary btn--sm"
                        type="button"
                        disabled={
                          Boolean(transferBusy) ||
                          !publicKey ||
                          anchorConfig.networkMismatch
                        }
                        onClick={() => void handleStartTransfer(asset, "deposit")}
                      >
                        {transferBusy === `deposit:${asset.code}`
                          ? "Starting…"
                          : `Deposit ${asset.code}`}
                      </button>
                    )}
                    {asset.withdraw.enabled && (
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        disabled={
                          Boolean(transferBusy) ||
                          !publicKey ||
                          anchorConfig.networkMismatch
                        }
                        onClick={() => void handleStartTransfer(asset, "withdraw")}
                      >
                        {transferBusy === `withdraw:${asset.code}`
                          ? "Starting…"
                          : `Withdraw ${asset.code}`}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No enabled SEP-24 deposit or withdrawal assets found.</p>
          )}
        </div>
      )}

      {transferError && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Interactive transfer</span>
          <p className="muted">{transferError}</p>
        </div>
      )}

      {activePopup && (
        <div className="info-box" role="status" aria-live="polite">
          <span className="eyebrow">
            Active interactive {activePopup.kind} · {activePopup.assetCode}
          </span>
          <p className="muted">
            Transaction ID: <code>{activePopup.id}</code> (origin <code>{activePopup.origin}</code>)
          </p>
          {activePopup.blocked ? (
            <p className="muted" role="alert">
              Your browser blocked the anchor popup window. Open it directly:{" "}
              <a
                className="text-link"
                href={activePopup.url}
                target="_blank"
                rel="noreferrer"
              >
                Open anchor interactive page ↗
              </a>
            </p>
          ) : activePopup.completed ? (
            <p className="muted">Anchor popup reported completion.</p>
          ) : (
            <p className="muted">
              Complete any required KYC or transfer details in the anchor window. Listening for
              completion messages from <code>{activePopup.origin}</code> only.
            </p>
          )}
        </div>
      )}

      <div className="subhead">Tracked anchor transfers</div>
      <p className="muted">
        Saved per network and wallet in browser storage without tokens or signed envelopes.
        Unfinished transfers poll with backoff while this tab is visible.
      </p>
      {trackerError && (
        <div className="info-box info-box--warning" role="alert">
          <p className="muted">{trackerError}</p>
        </div>
      )}

      {transfers.length > 0 ? (
        <ul className="balance-list" aria-label="Tracked anchor transfers">
          {transfers.map((transfer) => {
            const statusLabel =
              ANCHOR_TRANSFER_STATUSES[transfer.status] || ANCHOR_TRANSFER_STATUSES.unknown;
            const explorerUrl = anchorTransferExplorerUrl(networkId, transfer);
            const terminal = isTerminalAnchorStatus(transfer.status);
            const needsAuth = authNeededById[transfer.id];
            const canPrepareWithdraw =
              transfer.kind === "withdraw" &&
              transfer.status === "waiting_for_payment" &&
              Boolean(transfer.withdrawAnchorAccount);

            return (
              <li key={transfer.id} className="info-box">
                <div className="section__row">
                  <strong>
                    {transfer.kind === "deposit" ? "Deposit" : "Withdraw"} {transfer.assetCode} ·{" "}
                    {transfer.anchorDomain}
                  </strong>
                  <span>
                    {statusLabel} (<code>{transfer.rawStatus}</code>)
                  </span>
                </div>
                <div className="muted">
                  ID: <code>{transfer.id}</code> · Updated {formatTimestamp(transfer.updatedAt)}
                </div>
                {explorerUrl && (
                  <div>
                    <a
                      className="text-link"
                      href={explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Stellar transaction {transfer.stellarTransactionId.slice(0, 12)}… ↗
                    </a>
                  </div>
                )}
                {needsAuth && (
                  <p className="muted" role="alert">
                    {needsAuth}
                  </p>
                )}
                {Array.isArray(transfer.history) && transfer.history.length > 0 && (
                  <ol className="muted" aria-label={`Status timeline for ${transfer.id}`}>
                    {transfer.history.map((step, index) => (
                      <li key={`${transfer.id}-step-${index}`}>
                        {formatTimestamp(step.at)} —{" "}
                        {ANCHOR_TRANSFER_STATUSES[step.status] || step.status} ({step.rawStatus})
                      </li>
                    ))}
                  </ol>
                )}
                <div className="section__row">
                  {!terminal && (
                    <button
                      className="btn btn--secondary btn--sm"
                      type="button"
                      onClick={() => void handleRefreshForTransfer(transfer)}
                    >
                      {needsAuth ? "Sign in to refresh" : "Refresh status"}
                    </button>
                  )}
                  {canPrepareWithdraw && (
                    <button
                      className="btn btn--primary btn--sm"
                      type="button"
                      onClick={() => handlePrepareWithdrawal(transfer)}
                    >
                      Prepare withdrawal payment
                    </button>
                  )}
                  {terminal && (
                    <button
                      className="btn btn--secondary btn--sm"
                      type="button"
                      onClick={() => void handleRemoveTransfer(transfer)}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">No tracked anchor transfers for this wallet and network yet.</p>
      )}
    </section>
  );
}
