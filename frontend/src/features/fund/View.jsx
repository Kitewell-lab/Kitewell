import { Spinner, explorerAccountUrl } from "../../appSupport.jsx";
export default function FundView({
  activeNetwork,
  createAccountForm,
  createAccountResult,
  friendbotAvailable,
  friendbotResult,
  handleCreateAccount,
  handleFund,
  loading,
  publicKey,
  requireWallet,
  setCreateAccountForm,
}) {
  return (
    <>
      <div className="section">
        <h2>Fund with Friendbot</h2>
        <p className="muted">
          Activate the account and receive free test XLM. Only available on
          Testnet.
        </p>
        {!friendbotAvailable && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">Friendbot unavailable</span>
            <p className="muted">
              Friendbot is disabled on {activeNetwork.label}. Switch to Testnet
              to fund an account here, or fund it through a{" "}
              {activeNetwork.label} faucet.
            </p>
          </div>
        )}
        {publicKey && (
          <div className="info-box">
            <span className="eyebrow">Funding address</span>
            <code>{publicKey}</code>
          </div>
        )}
        {friendbotResult && (
          <div className="info-box" role="status">
            <span className="eyebrow">Friendbot funding</span>
            <p className="muted">{friendbotResult.message}</p>
            {friendbotResult.hash && (
              <a
                href={friendbotResult.explorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                <code>{friendbotResult.hash}</code>
              </a>
            )}
          </div>
        )}
        <button
          className="btn btn--primary"
          type="button"
          onClick={handleFund}
          disabled={loading === "fund" || requireWallet || !friendbotAvailable}
        >
          {loading === "fund" ? (
            <>
              <Spinner /> Funding…
            </>
          ) : (
            "Request Friendbot XLM"
          )}
        </button>
        <form className="form" onSubmit={handleCreateAccount}>
          <h3 className="subhead">Create account from this wallet</h3>
          <p className="muted">
            Create and fund a new Stellar account using XLM from the connected
            wallet.
          </p>
          <label className="label" htmlFor="create-account-key">
            New account public key
          </label>
          <input
            id="create-account-key"
            className="input"
            value={createAccountForm.destination}
            onChange={(e) =>
              setCreateAccountForm((prev) => ({
                ...prev,
                destination: e.target.value,
              }))
            }
            placeholder="G..."
            required
          />
          <label className="label" htmlFor="create-account-balance">
            Starting XLM balance
          </label>
          <input
            id="create-account-balance"
            className="input"
            type="number"
            min="1"
            step="0.0000001"
            value={createAccountForm.startingBalance}
            onChange={(e) =>
              setCreateAccountForm((prev) => ({
                ...prev,
                startingBalance: e.target.value,
              }))
            }
            required
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "create-account" || requireWallet}
          >
            {loading === "create-account" ? (
              <>
                <Spinner /> Creating…
              </>
            ) : (
              "Create and fund account"
            )}
          </button>
        </form>
        {createAccountResult && (
          <div className="info-box">
            <span className="eyebrow">Funding submitted</span>
            <code>{createAccountResult.hash}</code>
            <a
              className="text-link"
              href={explorerAccountUrl(createAccountResult.destination)}
              target="_blank"
              rel="noreferrer"
            >
              View new account on StellarExpert ↗
            </a>
          </div>
        )}
      </div>
    </>
  );
}
