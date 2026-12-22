import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useLocale } from "./i18n/localeContext.js";
import { LOCALES, messageRef } from "./i18n/core.js";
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
  const { locale, setLocale, t, display, amount } = useLocale();
  const translateTab = (label) => t(`navigation.${tabSlug(label)}`);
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
          <span>{display(toast.message)}</span>
          {toast.explorerUrl && (
            <a
              className="toast__link"
              href={toast.explorerUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t("shell.viewExplorer")}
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
              {t("shell.labNetwork", { network: activeNetwork.label })}
            </span>
          </div>
        </div>
        <label className="locale-setting">
          <span className="eyebrow">{t("shell.language")}</span>
          <select className="input input--compact" value={locale} onChange={(event) => setLocale(event.target.value)}>
            {Object.entries(LOCALES).map(([id, { name }]) => <option key={id} value={id} lang={id}>{name}</option>)}
          </select>
        </label>
        <div className="network">
          <span className="eyebrow">{t("shell.network")}</span>
          <select
            id="network-select"
            className="input input--compact"
            value={networkId}
            onChange={(e) => handleNetworkChange(e.target.value)}
            aria-label={t("shell.stellarNetwork")}
          >
            {getAvailableNetworks().map((network) => (
              <option key={network.id} value={network.id}>
                {network.label}
              </option>
            ))}
          </select>
          <details className="network__custom">
            <summary>{t("shell.customNetwork")}</summary>
            <form className="form" onSubmit={handleSaveCustomNetwork}>
              <input
                className="input input--compact"
                aria-label={t("shell.customNetworkName")}
                placeholder={t("shell.networkName")}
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
                aria-label={t("shell.customHorizonUrl")}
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
                aria-label={t("shell.customRpcUrl")}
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
                aria-label={t("shell.customNetworkPassphrase")}
                placeholder={t("shell.networkPassphrase")}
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
                    ? t("shell.checkingHorizon")
                    : t("shell.saveCustomNetwork")}
                </button>
                {getAvailableNetworks().some(
                  (network) => network.id === "CUSTOM",
                ) && (
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={handleRemoveCustomNetwork}
                  >
                    {t("shell.remove")}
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
                {t("shell.connected")}
              </div>
              {horizonNotice && (
                <p className="muted" role="status">
                  {display(horizonNotice)}
                </p>
              )}
              <div className="hero-card__balance">
                <span className="eyebrow">{t("shell.xlmBalance")}</span>
                <span className="hero-card__amount">
                  {xlmBalance !== null
                    ? <bdi dir="ltr">{amount(xlmBalance)} XLM</bdi>
                    : "—"}
                  <button
                    className="icon-btn"
                    onClick={refreshBalances}
                    disabled={loading === "balance"}
                    title={t("shell.refreshBalances")}
                    aria-label={t("shell.refreshBalances")}
                    type="button"
                  >
                    {loading === "balance" ? <Spinner size={14} /> : "↻"}
                  </button>
                </span>
              </div>
              <div className="hero-card__key">
                <span className="eyebrow">{t("shell.publicKey")}</span>
                <code>{shortenAddress(publicKey)}</code>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(publicKey);
                    showToast(messageRef("shell.addressCopied"));
                  }}
                  title={t("shell.copyPublicKey")}
                  aria-label={t("shell.copyPublicKey")}
                >
                  ⎘
                </button>
                <a
                  className="text-link"
                  href={explorerAccountUrl(publicKey)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("shell.explorer")}
                </a>
              </div>
              {qrCodeDataUrl && (
                <div className="qr-code-panel">
                  <img
                    className="qr-code-panel__image"
                    src={qrCodeDataUrl}
                    alt={t("shell.accountQr")}
                  />
                  <p className="muted qr-code-panel__hint">
                    {t("shell.scanToCopy")}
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
                        <bdi dir="ltr">{amount(b.balance)} {b.code}</bdi>
                      </span>
                    ))}
                </div>
              )}
            </>
          ) : (
            <div className="hero-card__empty">
              <p className="hero-card__lead">{t("shell.walletDisconnected")}</p>
              <p className="muted">
                {t("shell.walletHelp")}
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
            {t("shell.exportSubmitted")}
          </button>
        )}
        <nav className="tabs" aria-label={t("shell.labSections")} role="tablist">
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
                {translateTab(t)}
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
        <strong>Kitewell</strong>{" "}<LocalizedMessage id="ui.stellar" />{" "}{activeNetwork.label}{" "}<LocalizedMessage id="ui.freighter" />{" "}
        <a
          href="https://github.com/Kitewell-lab/Kitewell"
          target="_blank"
          rel="noreferrer"
        ><LocalizedMessage id="ui.github" /></a>
      </footer>
    </div>
  );
}
