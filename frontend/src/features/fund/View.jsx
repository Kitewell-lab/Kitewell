import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
        <h2><LocalizedMessage id="ui.fundWithFriendbot" /></h2>
        <p className="muted"><LocalizedMessage id="ui.activateTheAccountAndReceiveFreeTestXLMOnlyAvailableOn" /></p>
        {!friendbotAvailable && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.friendbotUnavailable" /></span>
            <p className="muted"><LocalizedMessage id="ui.friendbotIsDisabledOn" />{" "}{activeNetwork.label}<LocalizedMessage id="ui.switchToTestnetToFundAnAccountHereOrFundIt" />{" "}
              {activeNetwork.label}{" "}<LocalizedMessage id="ui.faucet" /></p>
          </div>
        )}
        {publicKey && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.fundingAddress" /></span>
            <code>{publicKey}</code>
          </div>
        )}
        {friendbotResult && (
          <div className="info-box" role="status">
            <span className="eyebrow"><LocalizedMessage id="ui.friendbotFunding" /></span>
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
              <Spinner />{" "}<LocalizedMessage id="ui.funding" /></>
          ) : (
            <LocalizedMessage id="ui.requestFriendbotXLM" />
          )}
        </button>
        <form className="form" onSubmit={handleCreateAccount}>
          <h3 className="subhead"><LocalizedMessage id="ui.createAccountFromThisWallet" /></h3>
          <p className="muted"><LocalizedMessage id="ui.createAndFundANewStellarAccountUsingXLMFromThe" /></p>
          <label className="label" htmlFor="create-account-key"><LocalizedMessage id="ui.newAccountPublicKey" /></label>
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
          <label className="label" htmlFor="create-account-balance"><LocalizedMessage id="ui.startingXLMBalance" /></label>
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
                <Spinner />{" "}<LocalizedMessage id="ui.creating" /></>
            ) : (
              <LocalizedMessage id="ui.createAndFundAccount" />
            )}
          </button>
        </form>
        {createAccountResult && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.fundingSubmitted" /></span>
            <code>{createAccountResult.hash}</code>
            <a
              className="text-link"
              href={explorerAccountUrl(createAccountResult.destination)}
              target="_blank"
              rel="noreferrer"
            ><LocalizedMessage id="ui.viewNewAccountOnStellarExpert" /></a>
          </div>
        )}
      </div>
    </>
  );
}
