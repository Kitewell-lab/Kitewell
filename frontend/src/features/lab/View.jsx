import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useEffect, useEffectEvent } from "react";
import {
  LabAdminPanel,
  LabContractState,
  MultisigCosignPanel,
  Spinner,
  buildersToCsv,
  canCallContract,
  contractStatusLabel,
  downloadCsv,
  explorerTxUrl,
  formatArgumentValue,
  formatSimulationFee,
  hasEndSponsorshipAction,
  isBuilderCountMismatch,
  shortenAddress,
} from "../../appSupport.jsx";
export default function LabView({
  accountDetails,
  activeContractId,
  adminState,
  builderAddress,
  builderList,
  builderListError,
  builderLookupError,
  builderLookupResult,
  codeTtl,
  codeTtlError,
  configuredContractId,
  confirmRedeploy,
  contractCallBlock,
  contractStatus,
  copyContractId,
  deployError,
  deployedContracts,
  endSponsorConfirmation,
  endSponsorForm,
  endSponsorResult,
  failedSubmits,
  handleAcceptAdmin,
  handleAddSigner,
  handleBuildSponsorDraft,
  handleBuilderLookup,
  handleDeploy,
  handleDownloadFailedSubmits,
  handleEndSponsorship,
  handleExtendCodeTtl,
  handleExtendTtl,
  handleProposeAdmin,
  handleRegister,
  handleRemoveSigner,
  handleReplayEvents,
  handleReviewEndSponsorship,
  handleSetOptions,
  handleSignerWeightChange,
  handleSimulateRegister,
  handleSponsorAccount,
  highThreshold,
  labError,
  labEvents,
  labEventsError,
  labInfo,
  labState,
  labStateError,
  lastRegisterTx,
  loadBuilderPage,
  loadLabInfo,
  loading,
  lowThreshold,
  medThreshold,
  pollLabEvents,
  proposeAdminForm,
  publicKey,
  refreshCodeTtl,
  refreshLabState,
  refreshTtlInfo,
  registerForm,
  registerSimulationReady,
  replayError,
  replayEvents,
  replayForm,
  requireWallet,
  sessionContractId,
  setBuilderAddress,
  setConfirmRedeploy,
  setDeployError,
  setEndSponsorConfirmation,
  setEndSponsorForm,
  setHighThreshold,
  setLowThreshold,
  setMedThreshold,
  setProposeAdminForm,
  setRegisterForm,
  setReplayForm,
  setSignerInput,
  setSimulatedRegisterKey,
  setSimulationFees,
  setSponsorDraft,
  setSponsorForm,
  setTtlForm,
  setWasmFile,
  showToast,
  signerInput,
  signerWeights,
  signers,
  simulationFees,
  sponsorDraft,
  sponsorForm,
  sponsorResult,
  ttlError,
  ttlForm,
  ttlInfo,
  ttlResult,
  wasmFile,
}) {
  const { t: localizedText } = useLocale();
  const enter = useEffectEvent(() => {
    loadLabInfo().then((info) => {
      const contractId = info?.network?.contract?.kitewell;
      refreshTtlInfo(contractId);
      loadBuilderPage(0, contractId);
    });
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.labStack" /></h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={loadLabInfo}
            disabled={loading === "lab"}
          >
            {loading === "lab" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.checking" /></>
            ) : (
              <LocalizedMessage id="activity.refresh" />
            )}
          </button>
        </div>
        <p className="muted"><LocalizedMessage id="ui.kitewellIsAMonorepo" />{" "}<code><LocalizedMessage id="ui.frontend" /></code> · <code><LocalizedMessage id="ui.backend" /></code> ·{" "}
          <code><LocalizedMessage id="ui.contracts" /></code><LocalizedMessage id="ui.thisPanelReadsTheLocalAPIAndContractConfig" /></p>
        {labError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.backend2" /></span>
            <p className="muted">{labError}</p>
          </div>
        )}
        {labInfo && (
          <>
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.backendHealth" /></span>
              <code>
                {labInfo.health.service} · {labInfo.health.network}{" "}<LocalizedMessage id="ui.ok" />{String(labInfo.health.ok)}
              </code>
            </div>
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.horizon" /></span>
              <code>{labInfo.network.horizonUrl}</code>
            </div>
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.sorobanKitewell" /></span>
              <code>
                {activeContractId ||
                  "Not deployed yet — deploy below or see contracts/README.md"}
              </code>
              <p
                className="muted"
                style={{
                  marginTop: 6,
                }}
              ><LocalizedMessage id="ui.status" />{" "}
                {sessionContractId
                  ? <LocalizedMessage id="ui.deployedThisSession" />
                  : labInfo.network.contract?.status}
              </p>
            </div>
            {!configuredContractId && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.deployFromWasm" /></span>
                <p className="muted"><LocalizedMessage id="ui.noContractIdIsConfiguredOnTheBackendInstallTheRegistry" />{" "}<code><LocalizedMessage id="ui.init" /></code>{" "}<LocalizedMessage id="ui.withYourConnectedAccountAsAdmin" /></p>
                <label className="label" htmlFor="kitewell-wasm"><LocalizedMessage id="ui.kitewellWasm" /></label>
                <input
                  id="kitewell-wasm"
                  className="input"
                  type="file"
                  accept=".wasm,application/wasm"
                  onChange={(e) => {
                    setWasmFile(e.target.files?.[0] ?? null);
                    setConfirmRedeploy(false);
                    setDeployError(null);
                  }}
                />
                <p className="muted"><LocalizedMessage id="ui.buildWith" />{" "}<code><LocalizedMessage id="ui.npmRunBuildContracts" /></code>{" "}<LocalizedMessage id="ui.output" />{" "}
                  <code><LocalizedMessage id="ui.contractsTargetWasm32v1NoneReleaseKitewellWasm" /></code>
                  ).
                </p>
                {!confirmRedeploy && (
                  <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={handleDeploy}
                    disabled={
                      loading === "deploy" || requireWallet || !wasmFile
                    }
                  >
                    {loading === "deploy" ? (
                      <>
                        <Spinner />{" "}<LocalizedMessage id="ui.installingInitialising" /></>
                    ) : sessionContractId ? (
                      "Deploy another…"
                    ) : (
                      "Install & init"
                    )}
                  </button>
                )}
                {!publicKey && (
                  <p className="muted"><LocalizedMessage id="ui.connectFreighterToSignTheInstallAndInitTransactions" /></p>
                )}
                {sessionContractId && !confirmRedeploy && (
                  <p className="muted"><LocalizedMessage id="ui.firstIdStaysVisibleBelowDeployingAgainCreatesANewOne" /></p>
                )}
                {confirmRedeploy && (
                  <div
                    className="info-box info-box--warning"
                    style={{
                      marginTop: 8,
                    }}
                  >
                    <span className="eyebrow"><LocalizedMessage id="ui.confirmReDeploy" /></span>
                    <p className="muted"><LocalizedMessage id="ui.aContractWasAlreadyDeployedThisSession" />{" "}
                      <code>{sessionContractId}</code><LocalizedMessage id="ui.aNewDeployCreatesAnotherIdTheFirstStaysListedBelow" /></p>
                    <div className="section__row">
                      <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={() => setConfirmRedeploy(false)}
                      ><LocalizedMessage id="ui.cancel" /></button>
                      <button
                        className="btn btn--primary"
                        type="button"
                        onClick={handleDeploy}
                        disabled={loading === "deploy" || !wasmFile}
                      >
                        {loading === "deploy" ? (
                          <>
                            <Spinner />{" "}<LocalizedMessage id="ui.deploying" /></>
                        ) : (
                          <LocalizedMessage id="ui.confirmDeploy" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {deployError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow"><LocalizedMessage id="ui.deployFailed" /></span>
                <p className="muted">{deployError.message}</p>
                {deployError.contractId && (
                  <p className="muted"><LocalizedMessage id="ui.installSucceededWithId" />{" "}
                    <code>{deployError.contractId}</code><LocalizedMessage id="ui.but" />{" "}<code><LocalizedMessage id="ui.init" /></code>{" "}<LocalizedMessage id="ui.didNotComplete" /></p>
                )}
              </div>
            )}
            {sessionContractId && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.deployedThisSession2" /></span>
                <code>{sessionContractId}</code>
                <div className="section__row">
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={() => copyContractId(sessionContractId)}
                  ><LocalizedMessage id="ui.copyId" /></button>
                  <span className="muted"><LocalizedMessage id="ui.activeForLabReadsRegister" /></span>
                </div>
                <p className="muted"><LocalizedMessage id="ui.set" />{" "}<code><LocalizedMessage id="ui.kitewellCONTRACTID" />{sessionContractId}</code>{" "}<LocalizedMessage id="ui.onTheBackendToPersistItThisPanelDoesNotWrite" /></p>
                {deployedContracts.length > 1 && (
                  <div className="metadata-grid">
                    {deployedContracts.map((entry, index) => (
                      <div key={`${entry.contractId}-${index}`}>
                        <span className="metadata-label"><LocalizedMessage id="ui.deploy" />{index + 1}
                          {entry.contractId === sessionContractId
                            ? <LocalizedMessage id="ui.active" />
                            : ""}
                        </span>
                        <code>{entry.contractId}</code>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="section__row">
              <div className="subhead"><LocalizedMessage id="ui.onChainRegistry" /></div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => refreshLabState()}
                disabled={loading === "labstate"}
              >
                {loading === "labstate" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.reading" /></>
                ) : (
                  <LocalizedMessage id="activity.refresh" />
                )}
              </button>
            </div>
            <p className="muted" role="status"><LocalizedMessage id="ui.contractInstance" />{" "}{contractStatusLabel(contractStatus)}
            </p>
            {contractCallBlock && (
              <div className="info-box info-box--warning">
                <p className="muted">{contractCallBlock}</p>
              </div>
            )}
            {labState ? (
              <LabContractState labState={labState} publicKey={publicKey} />
            ) : (
              <p className="muted">
                {activeContractId
                  ? <LocalizedMessage id="ui.readsLabNameBuilderCountAndGetBuilderViaSorobanRPC" />
                  : <LocalizedMessage id="ui.noContractIsConfiguredThereIsNoLabStateToRead" />}
              </p>
            )}
            <LabAdminPanel
              adminState={adminState}
              publicKey={publicKey}
              proposeAdminForm={proposeAdminForm}
              setProposeAdminForm={setProposeAdminForm}
              onProposeAdmin={handleProposeAdmin}
              onAcceptAdmin={handleAcceptAdmin}
              loading={loading}
              Spinner={Spinner}
            />
            {labStateError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow"><LocalizedMessage id="ui.contractState" /></span>
                <p className="muted"><LocalizedMessage id="ui.couldNotLoadTheLabName" />{" "}{labStateError}
                </p>
              </div>
            )}

            <div className="section__row">
              <div className="subhead"><LocalizedMessage id="ui.registeredBuilders" /></div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => loadBuilderPage(0)}
                disabled={!configuredContractId || loading === "builders"}
              >
                {loading === "builders" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.reading" /></>
                ) : (
                  <LocalizedMessage id="activity.refresh" />
                )}
              </button>
              <button
                className="btn btn--secondary"
                type="button"
                disabled={!builderList}
                onClick={() =>
                  downloadCsv(buildersToCsv(builderList?.rows), "builders.csv")
                }
                title={localizedText("ui.downloadTheBuilderPageCurrentlyLoaded")}
              ><LocalizedMessage id="ui.downloadCSV" /></button>
            </div>
            {!builderList && (
              <p className="muted"><LocalizedMessage id="ui.loadTheBuilderRegistryToExportIt" /></p>
            )}
            {builderList && builderList.rows.length === 0 && (
              <p className="muted"><LocalizedMessage id="ui.noBuildersOnThisPageTheExportWillContainOnlyThe" /></p>
            )}
            {!configuredContractId && (
              <p className="muted"><LocalizedMessage id="ui.noContractIdConfiguredNoBuildersToList" /></p>
            )}
            {builderListError && (
              <div className="info-box info-box--warning">
                <p className="muted">{builderListError}</p>
              </div>
            )}
            {builderList && configuredContractId && (
              <>
                <p className="muted"><LocalizedMessage id="ui.loaded" />{" "}{builderList.rows.length}{" "}<LocalizedMessage id="ui.builderCount2" />{" "}
                  {labState?.builderCount ?? "unavailable"}
                </p>
                {isBuilderCountMismatch(
                  builderList.rows.length,
                  labState?.builderCount,
                  builderList.nextStart,
                ) && (
                  <div className="info-box info-box--warning">
                    <p className="muted"><LocalizedMessage id="ui.countMismatchLoaded" />{" "}{builderList.rows.length}{" "}<LocalizedMessage id="ui.buildersButTheContractReports" />{" "}{labState.builderCount}.
                    </p>
                  </div>
                )}
                {builderList.rows.length > 0 ? (
                  <ul className="balance-list">
                    {builderList.rows.map((row) => (
                      <li key={row.address} className="balance-row">
                        <div>
                          <strong>{row.name ?? "—"}</strong>
                          <span className="muted balance-row__issuer">
                            {shortenAddress(row.address)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">
                    {builderList.start > 0
                      ? <LocalizedMessage id="ui.emptyPageNoMoreBuilders" />
                      : <LocalizedMessage id="ui.noBuildersRegisteredYet" />}
                  </p>
                )}
                {builderList.nextStart !== null && (
                  <div className="section__row">
                    <button
                      className="btn btn--secondary btn--sm"
                      type="button"
                      disabled={loading === "builders"}
                      onClick={() =>
                        loadBuilderPage(builderList.nextStart, undefined, true)
                      }
                    ><LocalizedMessage id="ui.loadNextPage" /></button>
                  </div>
                )}
              </>
            )}

            <form className="form" onSubmit={handleBuilderLookup}>
              <div className="subhead"><LocalizedMessage id="ui.builderLookup" /></div>
              <label className="label" htmlFor="builder-lookup-address"><LocalizedMessage id="ui.stellarAddress" /></label>
              <input
                id="builder-lookup-address"
                className="input"
                type="text"
                maxLength={56}
                placeholder="G…"
                value={builderAddress}
                onChange={(e) => setBuilderAddress(e.target.value)}
              />
              <button
                className="btn btn--secondary"
                type="submit"
                disabled={loading === "builder-lookup"}
              >
                {loading === "builder-lookup" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.lookingUp" /></>
                ) : (
                  <LocalizedMessage id="ui.lookUpBuilder" />
                )}
              </button>
            </form>
            {builderLookupError && (
              <div className="info-box info-box--warning">
                <p className="muted">{builderLookupError}</p>
              </div>
            )}
            {builderLookupResult && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.builder" /></span>
                {builderLookupResult.registered ? (
                  <code>{builderLookupResult.name}</code>
                ) : (
                  <span className="muted"><LocalizedMessage id="ui.notRegistered" /></span>
                )}
              </div>
            )}

            <form className="form" onSubmit={handleRegister}>
              <label className="label" htmlFor="builder-name"><LocalizedMessage id="ui.builderName" /></label>
              <input
                id="builder-name"
                className="input"
                maxLength={64}
                placeholder={localizedText("ui.eGStellarAlice")}
                value={registerForm.name}
                onChange={(e) => {
                  setRegisterForm({
                    ...registerForm,
                    name: e.target.value,
                  });
                  setSimulationFees(null);
                  setSimulatedRegisterKey(null);
                }}
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={
                  loading === "register" ||
                  loading === "simulate" ||
                  requireWallet ||
                  !registerSimulationReady ||
                  !canCallContract(contractStatus)
                }
              >
                {loading === "register" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                ) : (
                  <LocalizedMessage id="ui.signRegister" />
                )}
              </button>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleSimulateRegister}
                disabled={
                  loading === "simulate" ||
                  loading === "register" ||
                  requireWallet ||
                  !canCallContract(contractStatus)
                }
              >
                {loading === "simulate" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.simulating" /></>
                ) : (
                  <LocalizedMessage id="ui.simulateRegister" />
                )}
              </button>
              {!publicKey && (
                <p className="muted"><LocalizedMessage id="ui.connectFreighterToSign" /></p>
              )}
            </form>
            {simulationFees && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.simulatedFeesStroops" /></span>
                {simulationFees.error ? (
                  <p className="muted"><LocalizedMessage id="ui.simulationFailed" />{" "}{simulationFees.error}
                  </p>
                ) : (
                  <>
                    <div className="metadata-grid">
                      <div>
                        <span className="metadata-label"><LocalizedMessage id="ui.returnValue" /></span>
                        <span className="metadata-value">
                          {formatArgumentValue(simulationFees.returnValue)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label"><LocalizedMessage id="ui.inclusionFee" /></span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.inclusionFee)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label"><LocalizedMessage id="ui.resourceFee" /></span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.resourceFee)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label"><LocalizedMessage id="ui.totalFee" /></span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.totalFee)}
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.authorizationEntries" /></span>
                      {(simulationFees.authAddresses || []).length > 0 ? (
                        <ul>
                          {simulationFees.authAddresses.map((address) => (
                            <li key={address}>
                              <code>{address}</code>{" "}
                              {address === publicKey
                                ? <LocalizedMessage id="ui.connectedWallet" />
                                : <LocalizedMessage id="ui.someoneElseS" />}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted"><LocalizedMessage id="ui.connectedWallet2" />{shortenAddress(publicKey)}<LocalizedMessage id="ui.isTheOnlySigner" /></p>
                      )}
                    </div>
                    <p className="muted"><LocalizedMessage id="ui.simulationDoesNotSubmitPressSignRegisterToSignAndSubmit" /></p>
                  </>
                )}
              </div>
            )}
            {lastRegisterTx && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.registerTx" /></span>
                <code>{lastRegisterTx.hash}</code>
                <a
                  href={explorerTxUrl(lastRegisterTx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                ><LocalizedMessage id="shell.explorer" /></a>
              </div>
            )}

            <div className="subhead"><LocalizedMessage id="ui.sponsorANewAccount" /></div>
            <p className="muted"><LocalizedMessage id="ui.createsTheAccountAndItsReserveInOneTransactionBeginSponsoring" /></p>
            <form className="form" onSubmit={handleSponsorAccount}>
              <label className="label" htmlFor="sponsor-new-account"><LocalizedMessage id="ui.newAccountPublicKey" /></label>
              <input
                id="sponsor-new-account"
                className="input"
                type="text"
                placeholder="G…"
                value={sponsorForm.newAccount}
                onChange={(e) => {
                  setSponsorForm({
                    ...sponsorForm,
                    newAccount: e.target.value,
                  });
                  setSponsorDraft(null);
                }}
                required
              />
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleBuildSponsorDraft}
                disabled={loading === "sponsor-draft" || requireWallet}
              >
                {loading === "sponsor-draft" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.building" /></>
                ) : (
                  <LocalizedMessage id="ui.buildUnsignedEnvelope" />
                )}
              </button>
              {sponsorDraft && (
                <div className="info-box">
                  <span className="eyebrow"><LocalizedMessage id="ui.unsignedEnvelope" /></span>
                  <p className="muted"><LocalizedMessage id="ui.haveTheNewAccountSignThisExactXDRThenPasteThe" /></p>
                  <textarea
                    className="input"
                    rows={4}
                    readOnly
                    spellCheck={false}
                    value={sponsorDraft.xdr}
                    onFocus={(e) => e.target.select()}
                  />
                  <p className="muted"><LocalizedMessage id="ui.hash" />{" "}{sponsorDraft.hash}</p>
                </div>
              )}
              <label className="label" htmlFor="sponsor-cosigned-xdr"><LocalizedMessage id="ui.coSignedEnvelopeBase64XDR" /></label>
              <textarea
                id="sponsor-cosigned-xdr"
                className="input"
                rows={4}
                spellCheck={false}
                placeholder={localizedText("ui.pasteTheXDRSignedByTheNewAccount")}
                value={sponsorForm.coSignedXdr}
                onChange={(e) =>
                  setSponsorForm({
                    ...sponsorForm,
                    coSignedXdr: e.target.value,
                  })
                }
              />
              <p className="muted">
                {sponsorForm.coSignedXdr.trim()
                  ? <LocalizedMessage id="ui.theSponsorSignsThisCoSignedEnvelopeInFreighterBeforeIt" />
                  : <LocalizedMessage id="ui.aMissingSecondSignatureIsNeverSubmitted" />}
              </p>
              <button
                className="btn btn--primary"
                type="submit"
                disabled={
                  loading === "sponsor" ||
                  requireWallet ||
                  !sponsorForm.newAccount.trim() ||
                  !sponsorForm.coSignedXdr.trim()
                }
              >
                {loading === "sponsor" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                ) : (
                  <LocalizedMessage id="ui.signAsSponsorSubmit" />
                )}
              </button>
            </form>
            {sponsorResult && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.sponsoredAccount" /></span>
                <p className="muted"><LocalizedMessage id="ui.newAccountId" />{" "}{sponsorResult.newAccount}
                </p>
                <code>{sponsorResult.hash}</code>
                <a
                  href={explorerTxUrl(sponsorResult.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                ><LocalizedMessage id="shell.explorer" /></a>
              </div>
            )}

            <div className="subhead"><LocalizedMessage id="ui.endASponsorship" /></div>
            <p className="muted"><LocalizedMessage id="ui.endsOneEntryFromTheSponsorshipListWithASingleRevoke" /></p>
            <form className="form" onSubmit={handleReviewEndSponsorship}>
              <label className="label" htmlFor="end-sponsor-account"><LocalizedMessage id="ui.sponsoredAccount" /></label>
              <input
                id="end-sponsor-account"
                className="input"
                type="text"
                placeholder="G…"
                value={endSponsorForm.sponsoredAccount}
                onChange={(e) => {
                  setEndSponsorForm({
                    ...endSponsorForm,
                    sponsoredAccount: e.target.value,
                  });
                  setEndSponsorConfirmation(null);
                }}
              />
              <label className="label" htmlFor="end-sponsor-code"><LocalizedMessage id="ui.assetCode" /></label>
              <input
                id="end-sponsor-code"
                className="input"
                type="text"
                placeholder={localizedText("ui.usdc")}
                maxLength={12}
                value={endSponsorForm.assetCode}
                onChange={(e) => {
                  setEndSponsorForm({
                    ...endSponsorForm,
                    assetCode: e.target.value,
                  });
                  setEndSponsorConfirmation(null);
                }}
              />
              <label className="label" htmlFor="end-sponsor-issuer"><LocalizedMessage id="ui.assetIssuer" /></label>
              <input
                id="end-sponsor-issuer"
                className="input"
                type="text"
                placeholder="G…"
                value={endSponsorForm.assetIssuer}
                onChange={(e) => {
                  setEndSponsorForm({
                    ...endSponsorForm,
                    assetIssuer: e.target.value,
                  });
                  setEndSponsorConfirmation(null);
                }}
              />
              <button
                className="btn btn--secondary"
                type="submit"
                disabled={
                  loading === "end-sponsorship" ||
                  requireWallet ||
                  !hasEndSponsorshipAction({
                    entryType: "trustline",
                    ...endSponsorForm,
                  })
                }
              ><LocalizedMessage id="ui.review" /></button>
            </form>
            {endSponsorConfirmation && (
              <div className="info-box info-box--warning">
                <span className="eyebrow"><LocalizedMessage id="ui.confirmEndSponsorship" /></span>
                <p className="muted">{endSponsorConfirmation.message}</p>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.sponsoredAccount" /></span>
                    <span className="metadata-value">
                      {endSponsorConfirmation.sponsoredAccount}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.entry" /></span>
                    <span className="metadata-value">
                      {endSponsorConfirmation.entryLabel}
                    </span>
                  </div>
                </div>
                <div className="section__row">
                  <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={() => setEndSponsorConfirmation(null)}
                  ><LocalizedMessage id="ui.cancel" /></button>
                  <button
                    className="btn btn--primary"
                    type="button"
                    onClick={handleEndSponsorship}
                    disabled={loading === "end-sponsorship"}
                  >
                    {loading === "end-sponsorship" ? (
                      <>
                        <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                    ) : (
                      <LocalizedMessage id="ui.signEndSponsorship" />
                    )}
                  </button>
                </div>
              </div>
            )}
            {endSponsorResult && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.sponsorshipEnded" /></span>
                <p className="muted">
                  {endSponsorResult.entryLabel}{" "}<LocalizedMessage id="ui.heldBy" />{" "}
                  {endSponsorResult.sponsoredAccount}
                </p>
                <code>{endSponsorResult.hash}</code>
                <a
                  href={explorerTxUrl(endSponsorResult.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                ><LocalizedMessage id="shell.explorer" /></a>
              </div>
            )}

            <div className="section__row">
              <div className="subhead"><LocalizedMessage id="ui.contractInstanceTTL" /></div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => refreshTtlInfo()}
                disabled={loading === "ttl" || !configuredContractId}
              >
                {loading === "ttl" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.reading" /></>
                ) : (
                  <LocalizedMessage id="activity.refresh" />
                )}
              </button>
            </div>
            {!configuredContractId && (
              <p className="muted"><LocalizedMessage id="ui.noContractIdConfiguredSetOneInTheBackendToRead" /></p>
            )}
            {ttlError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow"><LocalizedMessage id="ui.sorobanRPC" /></span>
                <p className="muted">{ttlError}</p>
              </div>
            )}
            {ttlInfo && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.instanceLifetime" /></span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.latestLedger2" /></span>
                    <span className="metadata-value">
                      {ttlInfo.latestLedger}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.expiresAtLedger" /></span>
                    <span className="metadata-value">
                      {ttlInfo.liveUntilLedgerSeq ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.ledgersRemaining" /></span>
                    <span className="metadata-value">
                      {ttlInfo.ledgersRemaining}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <form className="form" onSubmit={handleExtendTtl}>
              <label className="label" htmlFor="ttl-deadline"><LocalizedMessage id="ui.extendToLedger" /></label>
              <input
                id="ttl-deadline"
                className="input"
                type="number"
                min="0"
                step="1"
                value={ttlForm.extendTo}
                onChange={(e) =>
                  setTtlForm({
                    extendTo: e.target.value,
                  })
                }
                disabled={!ttlInfo}
              />
              <p className="muted"><LocalizedMessage id="ui.mustBeLaterThanTheCurrentDeadlineThisSendsOnlyAn" />{" "}
                <code><LocalizedMessage id="ui.extendfootprintttl" /></code>{" "}<LocalizedMessage id="ui.opNeverRegisterPauseOrUnregister" /></p>
              <button
                className="btn btn--primary"
                type="submit"
                disabled={
                  loading === "ttl-extend" ||
                  requireWallet ||
                  !configuredContractId ||
                  !ttlInfo ||
                  !ttlForm.extendTo
                }
              >
                {loading === "ttl-extend" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                ) : (
                  <LocalizedMessage id="ui.extendTTL" />
                )}
              </button>
            </form>
            {ttlResult && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.newDeadline" /></span>
                <code><LocalizedMessage id="ui.ledger" />{" "}{ttlResult.liveUntilLedgerSeq} · {ttlResult.hash}
                </code>
              </div>
            )}

            <div className="section__row">
              <div className="subhead"><LocalizedMessage id="ui.contractCodeTTL" /></div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={refreshCodeTtl}
                disabled={loading === "code-ttl" || !configuredContractId}
              >
                {loading === "code-ttl" ? <LocalizedMessage id="ui.reading" /> : <LocalizedMessage id="ui.refreshCodeTTL" />}
              </button>
            </div>
            <p className="muted"><LocalizedMessage id="ui.extendsTheWasmCodeEntryOnItsOwnTheInstanceTTL" /></p>
            {codeTtlError && (
              <div className="info-box info-box--warning">
                <p className="muted">{codeTtlError}</p>
              </div>
            )}
            {codeTtl && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.codeLifetime" /></span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.currentLedger" /></span>
                    <span className="metadata-value">
                      {codeTtl.currentLedger}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.codeTTL" /></span>
                    <span className="metadata-value">
                      {codeTtl.codeTTL ? <LocalizedMessage id="ui.ledgerCodeTTL" params={{ codeTTL: String(codeTtl.codeTTL) }} /> : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.wasmHash" /></span>
                    <span className="metadata-value">
                      {codeTtl.wasmHash
                        ? <LocalizedMessage id="ui.value1" params={{ value1: String(codeTtl.wasmHash.slice(0, 16)) }} />
                        : "—"}
                    </span>
                  </div>
                </div>
                <button
                  className="btn btn--secondary btn--sm"
                  type="button"
                  onClick={handleExtendCodeTtl}
                  disabled={
                    loading === "extend-code" || !publicKey || !codeTtl.wasmHash
                  }
                >
                  {loading === "extend-code" ? <LocalizedMessage id="ui.extending" /> : <LocalizedMessage id="ui.extendCodeTTL" />}
                </button>
              </div>
            )}

            <div className="section__row">
              <div className="subhead"><LocalizedMessage id="ui.contractEventTail" /></div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => pollLabEvents(configuredContractId)}
                disabled={!configuredContractId}
              ><LocalizedMessage id="activity.refresh" /></button>
            </div>
            {!configuredContractId && (
              <p className="muted"><LocalizedMessage id="ui.noContractIdConfiguredNoEventsToShow" /></p>
            )}
            {labEventsError && (
              <div className="info-box info-box--warning">
                <p className="muted">{labEventsError}</p>
              </div>
            )}
            {labEvents.length > 0 ? (
              <ul className="balance-list">
                {labEvents.map((event) => (
                  <li key={event.id} className="balance-row">
                    <div>
                      <strong>{event.functionName ?? "unknown"}</strong>
                      <span className="muted balance-row__issuer"><LocalizedMessage id="ui.ledger2" />{" "}{event.ledger}
                      </span>
                    </div>
                    <div className="muted contract-event-detail">
                      {event.type === "register"
                        ? <LocalizedMessage id="ui.value1CallerValue3" params={{ value1: String(event.name ?? "—"), caller: String(event.caller), value3: String(event.isNew ? "new builder" : "existing") }} />
                        : event.type === "paused"
                          ? `paused = ${String(event.paused)}`
                          : `topics: ${event.topics.join(" · ")}`}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              !labEventsError && (
                <p className="muted"><LocalizedMessage id="ui.noContractEventsSinceThisTabOpened" /></p>
              )
            )}

            <div className="subhead"><LocalizedMessage id="ui.replayFromALedger" /></div>
            <p className="muted"><LocalizedMessage id="ui.aOneShotReadOfRegisterAndPauseEventsFromA" /></p>
            <form className="form" onSubmit={handleReplayEvents}>
              <label className="label" htmlFor="replay-start-ledger"><LocalizedMessage id="ui.startLedger" /></label>
              <input
                id="replay-start-ledger"
                className="input"
                type="number"
                min="1"
                step="1"
                placeholder="e.g. 1234567"
                value={replayForm}
                onChange={(e) => setReplayForm(e.target.value)}
                required
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={loading === "replay" || !configuredContractId}
              >
                {loading === "replay" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.reading" /></>
                ) : (
                  <LocalizedMessage id="ui.replayEvents" />
                )}
              </button>
            </form>
            {replayError && (
              <div className="info-box info-box--warning">
                <p className="muted">{replayError}</p>
              </div>
            )}
            {replayEvents.length > 0 && (
              <ul className="balance-list">
                {replayEvents.map((event) => (
                  <li key={event.id} className="balance-row">
                    <div>
                      <strong>{event.type}</strong>
                      <span className="muted balance-row__issuer"><LocalizedMessage id="ui.ledger2" />{" "}{event.ledger}
                      </span>
                    </div>
                    <div className="muted">
                      {event.type === "register"
                        ? <LocalizedMessage id="ui.value1Value2Value3" params={{ value1: String(event.name ?? "—"), value2: String(shortenAddress(event.caller)), value3: String(event.isNew ? "new builder" : "existing") }} />
                        : <LocalizedMessage id="ui.pausedValue1" params={{ value1: String(String(event.paused)) }} />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {/* Signers, weights, and thresholds management */}
        <div className="section" id="signers-thresholds-section">
          <div className="section__row">
            <h2><LocalizedMessage id="ui.signerWeightsThresholds" /></h2>
            <p className="muted"><LocalizedMessage id="ui.manageAccountThresholdsAndSignerWeightsWeightsAre0255A" /></p>
          </div>
          {accountDetails ? (
            <div className="metadata-grid">
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.currentLowThreshold" /></span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.low ?? 0}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.currentMediumThreshold" /></span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.medium ?? 0}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.currentHighThreshold" /></span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.high ?? 0}
                </span>
              </div>
            </div>
          ) : (
            <p className="muted"><LocalizedMessage id="ui.connectFreighterToViewCurrentThresholds" /></p>
          )}
          {!accountDetails && !publicKey && (
            <p className="muted"><LocalizedMessage id="ui.connectFreighterToManageSignersAndThresholds" /></p>
          )}
          {accountDetails && (
            <form className="form" onSubmit={handleSetOptions}>
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.lowThreshold" /></span>
                  <input
                    type="number"
                    min="0"
                    max="255"
                    step="1"
                    value={lowThreshold}
                    onChange={(e) => setLowThreshold(Number(e.target.value))}
                  />
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.mediumThreshold" /></span>
                  <input
                    type="number"
                    min="0"
                    max="255"
                    step="1"
                    value={medThreshold}
                    onChange={(e) => setMedThreshold(Number(e.target.value))}
                  />
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.highThreshold" /></span>
                  <input
                    type="number"
                    min="0"
                    max="255"
                    step="1"
                    value={highThreshold}
                    onChange={(e) => setHighThreshold(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="section__row">
                <span className="metadata-label"><LocalizedMessage id="ui.signers" /></span>
                <span className="metadata-value">{signers.length}</span>
              </div>
              {signers.length > 0 && (
                <ul className="signer-list">
                  {signers.map((signer, index) => (
                    <li key={signer} className="signer-row">
                      <span className="signer-address">{signer}</span>
                      <span className="signer-weight">
                        <input
                          type="number"
                          min="0"
                          max="255"
                          step="1"
                          value={signerWeights[index] ?? 0}
                          onChange={(e) =>
                            handleSignerWeightChange(
                              index,
                              Number(e.target.value),
                            )
                          }
                        />
                      </span>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleRemoveSigner(index)}
                      ><LocalizedMessage id="shell.remove" /></button>
                    </li>
                  ))}
                </ul>
              )}
              {signers.length < 4 && (
                <div className="section__row">
                  <span className="metadata-label"><LocalizedMessage id="ui.addSigner" /></span>
                  <input
                    type="text"
                    placeholder={localizedText("ui.signerPublicKeyG")}
                    value={signerInput}
                    onChange={(e) => setSignerInput(e.target.value)}
                  />
                  <button
                    className="btn btn--primary"
                    type="button"
                    onClick={() => handleAddSigner(signerInput)}
                    disabled={!signerInput}
                  ><LocalizedMessage id="ui.add" /></button>
                </div>
              )}
              <div className="section__row">
                <button
                  className="btn btn--primary"
                  type="submit"
                  disabled={loading === "setoptions" || requireWallet}
                >
                  {loading === "setoptions" ? (
                    <>
                      <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                  ) : (
                    <LocalizedMessage id="ui.submitSetOptions" />
                  )}
                </button>
              </div>
            </form>
          )}
          {accountDetails && (
            <div className="warning-box">
              <span className="eyebrow"><LocalizedMessage id="ui.warning" /></span>
              <p className="muted">
                {medThreshold >
                (signers.reduce(
                  (sum, signer) =>
                    sum + (signerWeights[signers.indexOf(signer)] ?? 0),
                  0,
                ) || 0)
                  ? <LocalizedMessage id="ui.mediumThresholdExceedsTotalSignerWeights" />
                  : <LocalizedMessage id="ui.thresholdsAreCoveredByTheCurrentSignerWeights" />}
              </p>
            </div>
          )}
        </div>
        <MultisigCosignPanel publicKey={publicKey} onToast={showToast} />
        {!labInfo && !labError && (
          <p className="muted"><LocalizedMessage id="ui.openThisTabToProbeTheBackend" /></p>
        )}
        <div className="info-box">
          <span className="eyebrow"><LocalizedMessage id="ui.failedSubmits" /></span>
          <p className="muted">
            {failedSubmits.length === 0
              ? <LocalizedMessage id="ui.noFailedSubmitsThisSessionYet" />
              : <LocalizedMessage id="ui.lengthFailedSubmissionvalue2ForThisAccountAndNetwork" params={{ length: String(failedSubmits.length), value2: String(failedSubmits.length === 1 ? "" : "s") }} />}
          </p>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleDownloadFailedSubmits}
            disabled={failedSubmits.length === 0}
          ><LocalizedMessage id="ui.downloadFailedJSON" /></button>
        </div>
      </div>
    </>
  );
}
