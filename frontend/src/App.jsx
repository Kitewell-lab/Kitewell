import {
  KitewellMark,
  Spinner,
  TABS,
  TransactionFailureNotice,
  downloadTxLog,
  explorerAccountUrl,
  getAvailableNetworks,
  shortenAddress,
  tabSlug,
} from "./appSupport.jsx";
import { WalletStoreProvider } from "./walletStore.jsx";
import { useKitewellModel } from "./useKitewellModel.jsx";
import { RoutedFeature } from "./RoutedFeature.jsx";
import "./App.css";
export default function App() {
  return (
    <WalletStoreProvider>
      <AppShell />
    </WalletStoreProvider>
  );
}
function AppShell() {
  const model = useKitewellModel();
  const {
    activateTab,
    activeNetwork,
    activeTab,
    balances,
    customNetworkChecking,
    customNetworkForm,
    handleNetworkChange,
    handleRemoveCustomNetwork,
    handleSaveCustomNetwork,
    handleTabKeyDown,
    horizonNotice,
    loading,
    networkId,
    publicKey,
    qrCodeDataUrl,
    refreshBalances,
    setCustomNetworkForm,
    showToast,
    submitted,
    tabRefs,
    toast,
    transactionFailure,
    xlmBalance,
  } = model;
  return (
    <div className="app">
      <div className="aurora" aria-hidden="true" />

      {toast && (
        <div
          className={`toast toast--${toast.type}`}
          role={toast.type === "error" ? "alert" : "status"}
          aria-live={toast.type === "error" ? "assertive" : "polite"}
          aria-atomic="true"
        >
          <span>{toast.message}</span>
          {toast.explorerUrl && (
            <a
              className="toast__link"
              href={toast.explorerUrl}
              target="_blank"
              rel="noreferrer"
            >
              View on explorer ↗
            </a>
          )}
        </div>
      )}

      <header className="header">
        <div className="header__brand">
          <KitewellMark />
          <div className="header__titles">
            <span className="header__name">Kitewell</span>
            <span className="header__tag">
              Stellar {activeNetwork.label} lab
            </span>
          </div>
        </div>
        <div className="network">
          <span className="eyebrow">Network</span>
          <select
            id="network-select"
            className="input input--compact"
            value={networkId}
            onChange={(e) => handleNetworkChange(e.target.value)}
            aria-label="Stellar network"
          >
            {getAvailableNetworks().map((network) => (
              <option key={network.id} value={network.id}>
                {network.label}
              </option>
            ))}
          </select>
          <details className="network__custom">
            <summary>Custom network</summary>
            <form className="form" onSubmit={handleSaveCustomNetwork}>
              <input
                className="input input--compact"
                aria-label="Custom network name"
                placeholder="Network name"
                value={customNetworkForm.name}
                onChange={(event) =>
                  setCustomNetworkForm((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                required
              />
              <input
                className="input input--compact"
                aria-label="Custom Horizon URL"
                placeholder="https://horizon.example"
                value={customNetworkForm.horizonUrl}
                onChange={(event) =>
                  setCustomNetworkForm((current) => ({
                    ...current,
                    horizonUrl: event.target.value,
                  }))
                }
                required
              />
              <input
                className="input input--compact"
                aria-label="Custom RPC URL"
                placeholder="https://rpc.example"
                value={customNetworkForm.rpcUrl}
                onChange={(event) =>
                  setCustomNetworkForm((current) => ({
                    ...current,
                    rpcUrl: event.target.value,
                  }))
                }
                required
              />
              <input
                className="input input--compact"
                aria-label="Custom network passphrase"
                placeholder="Network passphrase"
                value={customNetworkForm.passphrase}
                onChange={(event) =>
                  setCustomNetworkForm((current) => ({
                    ...current,
                    passphrase: event.target.value,
                  }))
                }
                required
              />
              <div className="section__row">
                <button
                  className="btn btn--secondary btn--sm"
                  type="submit"
                  disabled={customNetworkChecking}
                >
                  {customNetworkChecking
                    ? "Checking Horizon…"
                    : "Save custom network"}
                </button>
                {getAvailableNetworks().some(
                  (network) => network.id === "CUSTOM",
                ) && (
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={handleRemoveCustomNetwork}
                  >
                    Remove
                  </button>
                )}
              </div>
            </form>
          </details>
        </div>
      </header>

      <main className="main">
        <section className="hero-card">
          {publicKey ? (
            <>
              <div className="hero-card__status">
                <span className="status-dot" />
                Connected via Freighter
              </div>
              {horizonNotice && (
                <p className="muted" role="status">
                  {horizonNotice}
                </p>
              )}
              <div className="hero-card__balance">
                <span className="eyebrow">XLM balance</span>
                <span className="hero-card__amount">
                  {xlmBalance !== null
                    ? `${parseFloat(xlmBalance).toLocaleString(undefined, {
                        maximumFractionDigits: 7,
                      })} XLM`
                    : "—"}
                  <button
                    className="icon-btn"
                    onClick={refreshBalances}
                    disabled={loading === "balance"}
                    title="Refresh balances"
                    aria-label="Refresh balances"
                    type="button"
                  >
                    {loading === "balance" ? <Spinner size={14} /> : "↻"}
                  </button>
                </span>
              </div>
              <div className="hero-card__key">
                <span className="eyebrow">Public key</span>
                <code>{shortenAddress(publicKey)}</code>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(publicKey);
                    showToast("Address copied.");
                  }}
                  title="Copy public key"
                  aria-label="Copy public key"
                >
                  ⎘
                </button>
                <a
                  className="text-link"
                  href={explorerAccountUrl(publicKey)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Explorer ↗
                </a>
              </div>
              {qrCodeDataUrl && (
                <div className="qr-code-panel">
                  <img
                    className="qr-code-panel__image"
                    src={qrCodeDataUrl}
                    alt="QR code for the connected public address"
                  />
                  <p className="muted qr-code-panel__hint">
                    Scan to copy the connected public address.
                  </p>
                </div>
              )}
              {balances.filter((b) => !b.isNative).length > 0 && (
                <div className="asset-chips">
                  {balances
                    .filter((b) => !b.isNative && !b.isPoolShare)
                    .slice(0, 6)
                    .map((b) => (
                      <span key={b.key} className="chip">
                        {parseFloat(b.balance).toLocaleString(undefined, {
                          maximumFractionDigits: 4,
                        })}{" "}
                        {b.code}
                      </span>
                    ))}
                </div>
              )}
            </>
          ) : (
            <div className="hero-card__empty">
              <p className="hero-card__lead">No wallet connected</p>
              <p className="muted">
                Connect Freighter to fund, trust assets, and send Testnet XLM.
              </p>
            </div>
          )}
        </section>

        <TransactionFailureNotice failure={transactionFailure} />

        {submitted.length > 0 && (
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() =>
              downloadTxLog({
                toJSON: () => JSON.stringify(submitted, null, 2),
              })
            }
          >
            Export submitted transactions
          </button>
        )}
        <nav className="tabs" aria-label="Lab sections" role="tablist">
          {TABS.map((t, index) => {
            const isActive = activeTab === t;
            const tabId = `tab-${tabSlug(t)}`;
            return (
              <button
                key={t}
                ref={(element) => {
                  tabRefs.current[index] = element;
                }}
                id={tabId}
                type="button"
                role="tab"
                className={`tab ${isActive ? "tab--active" : ""}`}
                aria-selected={isActive}
                aria-controls={`panel-${tabSlug(t)}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => activateTab(t)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {t}
              </button>
            );
          })}
        </nav>

        <section
          className="panel"
          id={`panel-${tabSlug(activeTab)}`}
          role="tabpanel"
          aria-labelledby={`tab-${tabSlug(activeTab)}`}
          tabIndex={0}
        >
          <RoutedFeature tab={activeTab} model={model} />
        </section>
      </main>

      <footer className="footer">
        <strong>Kitewell</strong> · Stellar {activeNetwork.label} · Freighter ·{" "}
        <a
          href="https://github.com/Kitewell-lab/Kitewell"
          target="_blank"
          rel="noreferrer"
        >
          GitHub
        </a>
      </footer>
    </div>
  );
}
