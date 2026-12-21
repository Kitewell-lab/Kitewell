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
          <h2>Lab stack</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={loadLabInfo}
            disabled={loading === "lab"}
          >
            {loading === "lab" ? (
              <>
                <Spinner /> Checking…
              </>
            ) : (
              "Refresh"
            )}
          </button>
        </div>
        <p className="muted">
          Kitewell is a monorepo: <code>frontend</code> · <code>backend</code> ·{" "}
          <code>contracts</code>. This panel reads the local API and contract
          config.
        </p>
        {labError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">Backend</span>
            <p className="muted">{labError}</p>
          </div>
        )}
        {labInfo && (
          <>
            <div className="info-box">
              <span className="eyebrow">Backend health</span>
              <code>
                {labInfo.health.service} · {labInfo.health.network} · ok=
                {String(labInfo.health.ok)}
              </code>
            </div>
            <div className="info-box">
              <span className="eyebrow">Horizon</span>
              <code>{labInfo.network.horizonUrl}</code>
            </div>
            <div className="info-box">
              <span className="eyebrow">Soroban · kitewell</span>
              <code>
                {activeContractId ||
                  "Not deployed yet — deploy below or see contracts/README.md"}
              </code>
              <p
                className="muted"
                style={{
                  marginTop: 6,
                }}
              >
                Status:{" "}
                {sessionContractId
                  ? "deployed this session"
                  : labInfo.network.contract?.status}
              </p>
            </div>
            {!configuredContractId && (
              <div className="info-box">
                <span className="eyebrow">Deploy from Wasm</span>
                <p className="muted">
                  No contract id is configured on the backend. Install the
                  registry Wasm, then run <code>init</code> with your connected
                  account as admin.
                </p>
                <label className="label" htmlFor="kitewell-wasm">
                  kitewell.wasm
                </label>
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
                <p className="muted">
                  Build with <code>npm run build:contracts</code> (output:{" "}
                  <code>
                    contracts/target/wasm32v1-none/release/kitewell.wasm
                  </code>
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
                        <Spinner /> Installing &amp; initialising…
                      </>
                    ) : sessionContractId ? (
                      "Deploy another…"
                    ) : (
                      "Install & init"
                    )}
                  </button>
                )}
                {!publicKey && (
                  <p className="muted">
                    Connect Freighter to sign the install and init transactions.
                  </p>
                )}
                {sessionContractId && !confirmRedeploy && (
                  <p className="muted">
                    First id stays visible below; deploying again creates a new
                    one and asks for confirmation first.
                  </p>
                )}
                {confirmRedeploy && (
                  <div
                    className="info-box info-box--warning"
                    style={{
                      marginTop: 8,
                    }}
                  >
                    <span className="eyebrow">Confirm re-deploy</span>
                    <p className="muted">
                      A contract was already deployed this session:{" "}
                      <code>{sessionContractId}</code>. A new deploy creates
                      another id; the first stays listed below.
                    </p>
                    <div className="section__row">
                      <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={() => setConfirmRedeploy(false)}
                      >
                        Cancel
                      </button>
                      <button
                        className="btn btn--primary"
                        type="button"
                        onClick={handleDeploy}
                        disabled={loading === "deploy" || !wasmFile}
                      >
                        {loading === "deploy" ? (
                          <>
                            <Spinner /> Deploying…
                          </>
                        ) : (
                          "Confirm deploy"
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {deployError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow">Deploy failed</span>
                <p className="muted">{deployError.message}</p>
                {deployError.contractId && (
                  <p className="muted">
                    Install succeeded with id{" "}
                    <code>{deployError.contractId}</code>, but <code>init</code>{" "}
                    did not complete.
                  </p>
                )}
              </div>
            )}
            {sessionContractId && (
              <div className="info-box">
                <span className="eyebrow">Deployed this session</span>
                <code>{sessionContractId}</code>
                <div className="section__row">
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={() => copyContractId(sessionContractId)}
                  >
                    Copy id
                  </button>
                  <span className="muted">
                    Active for Lab reads &amp; register
                  </span>
                </div>
                <p className="muted">
                  Set <code>KITEWELL_CONTRACT_ID={sessionContractId}</code> on
                  the backend to persist it. This panel does not write backend
                  env vars.
                </p>
                {deployedContracts.length > 1 && (
                  <div className="metadata-grid">
                    {deployedContracts.map((entry, index) => (
                      <div key={`${entry.contractId}-${index}`}>
                        <span className="metadata-label">
                          Deploy #{index + 1}
                          {entry.contractId === sessionContractId
                            ? " · active"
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
              <div className="subhead">On-chain registry</div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => refreshLabState()}
                disabled={loading === "labstate"}
              >
                {loading === "labstate" ? (
                  <>
                    <Spinner /> Reading…
                  </>
                ) : (
                  "Refresh"
                )}
              </button>
            </div>
            <p className="muted" role="status">
              Contract instance: {contractStatusLabel(contractStatus)}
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
                  ? "Reads lab_name, builder_count, and get_builder via Soroban RPC."
                  : "No contract is configured; there is no lab state to read."}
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
                <span className="eyebrow">Contract state</span>
                <p className="muted">
                  Could not load the lab name: {labStateError}
                </p>
              </div>
            )}

            <div className="section__row">
              <div className="subhead">Registered builders</div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => loadBuilderPage(0)}
                disabled={!configuredContractId || loading === "builders"}
              >
                {loading === "builders" ? (
                  <>
                    <Spinner /> Reading…
                  </>
                ) : (
                  "Refresh"
                )}
              </button>
              <button
                className="btn btn--secondary"
                type="button"
                disabled={!builderList}
                onClick={() =>
                  downloadCsv(buildersToCsv(builderList?.rows), "builders.csv")
                }
                title="Download the builder page currently loaded"
              >
                Download CSV
              </button>
            </div>
            {!builderList && (
              <p className="muted">Load the builder registry to export it.</p>
            )}
            {builderList && builderList.rows.length === 0 && (
              <p className="muted">
                No builders on this page — the export will contain only the
                header.
              </p>
            )}
            {!configuredContractId && (
              <p className="muted">
                No contract id configured — no builders to list.
              </p>
            )}
            {builderListError && (
              <div className="info-box info-box--warning">
                <p className="muted">{builderListError}</p>
              </div>
            )}
            {builderList && configuredContractId && (
              <>
                <p className="muted">
                  Loaded {builderList.rows.length} / builder_count{" "}
                  {labState?.builderCount ?? "unavailable"}
                </p>
                {isBuilderCountMismatch(
                  builderList.rows.length,
                  labState?.builderCount,
                  builderList.nextStart,
                ) && (
                  <div className="info-box info-box--warning">
                    <p className="muted">
                      Count mismatch: loaded {builderList.rows.length} builders,
                      but the contract reports {labState.builderCount}.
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
                      ? "Empty page — no more builders."
                      : "No builders registered yet."}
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
                    >
                      Load next page
                    </button>
                  </div>
                )}
              </>
            )}

            <form className="form" onSubmit={handleBuilderLookup}>
              <div className="subhead">Builder lookup</div>
              <label className="label" htmlFor="builder-lookup-address">
                Stellar address
              </label>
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
                    <Spinner /> Looking up…
                  </>
                ) : (
                  "Look up builder"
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
                <span className="eyebrow">Builder</span>
                {builderLookupResult.registered ? (
                  <code>{builderLookupResult.name}</code>
                ) : (
                  <span className="muted">Not registered</span>
                )}
              </div>
            )}

            <form className="form" onSubmit={handleRegister}>
              <label className="label" htmlFor="builder-name">
                Builder name
              </label>
              <input
                id="builder-name"
                className="input"
                maxLength={64}
                placeholder="e.g. stellar-alice"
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
                    <Spinner /> Signing in Freighter…
                  </>
                ) : (
                  "Sign & register"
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
                    <Spinner /> Simulating…
                  </>
                ) : (
                  "Simulate register"
                )}
              </button>
              {!publicKey && (
                <p className="muted">Connect Freighter to sign.</p>
              )}
            </form>
            {simulationFees && (
              <div className="info-box">
                <span className="eyebrow">Simulated fees (stroops)</span>
                {simulationFees.error ? (
                  <p className="muted">
                    Simulation failed: {simulationFees.error}
                  </p>
                ) : (
                  <>
                    <div className="metadata-grid">
                      <div>
                        <span className="metadata-label">Return value</span>
                        <span className="metadata-value">
                          {formatArgumentValue(simulationFees.returnValue)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label">Inclusion fee</span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.inclusionFee)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label">Resource fee</span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.resourceFee)}
                        </span>
                      </div>
                      <div>
                        <span className="metadata-label">Total fee</span>
                        <span className="metadata-value">
                          {formatSimulationFee(simulationFees.totalFee)}
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="metadata-label">
                        Authorization entries
                      </span>
                      {(simulationFees.authAddresses || []).length > 0 ? (
                        <ul>
                          {simulationFees.authAddresses.map((address) => (
                            <li key={address}>
                              <code>{address}</code>{" "}
                              {address === publicKey
                                ? "(connected wallet)"
                                : "(someone else's)"}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">
                          Connected wallet ({shortenAddress(publicKey)}) is the
                          only signer.
                        </p>
                      )}
                    </div>
                    <p className="muted">
                      Simulation does not submit. Press Sign &amp; register to
                      sign and submit this invocation.
                    </p>
                  </>
                )}
              </div>
            )}
            {lastRegisterTx && (
              <div className="info-box">
                <span className="eyebrow">Register tx</span>
                <code>{lastRegisterTx.hash}</code>
                <a
                  href={explorerTxUrl(lastRegisterTx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Explorer ↗
                </a>
              </div>
            )}

            <div className="subhead">Sponsor a new account</div>
            <p className="muted">
              Creates the account and its reserve in one transaction: begin
              sponsoring, create the account with a starting balance of 0, then
              end sponsoring. The new key signs too, so both signatures are
              collected before submit.
            </p>
            <form className="form" onSubmit={handleSponsorAccount}>
              <label className="label" htmlFor="sponsor-new-account">
                New account public key
              </label>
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
                    <Spinner /> Building…
                  </>
                ) : (
                  "Build unsigned envelope"
                )}
              </button>
              {sponsorDraft && (
                <div className="info-box">
                  <span className="eyebrow">Unsigned envelope</span>
                  <p className="muted">
                    Have the new account sign this exact XDR, then paste the
                    signed XDR below. Nothing has been submitted yet.
                  </p>
                  <textarea
                    className="input"
                    rows={4}
                    readOnly
                    spellCheck={false}
                    value={sponsorDraft.xdr}
                    onFocus={(e) => e.target.select()}
                  />
                  <p className="muted">Hash {sponsorDraft.hash}</p>
                </div>
              )}
              <label className="label" htmlFor="sponsor-cosigned-xdr">
                Co-signed envelope (base64 XDR)
              </label>
              <textarea
                id="sponsor-cosigned-xdr"
                className="input"
                rows={4}
                spellCheck={false}
                placeholder="Paste the XDR signed by the new account"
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
                  ? "The sponsor signs this co-signed envelope in Freighter before it is sent."
                  : "A missing second signature is never submitted."}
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
                    <Spinner /> Signing in Freighter…
                  </>
                ) : (
                  "Sign as sponsor & submit"
                )}
              </button>
            </form>
            {sponsorResult && (
              <div className="info-box">
                <span className="eyebrow">Sponsored account</span>
                <p className="muted">
                  New account id: {sponsorResult.newAccount}
                </p>
                <code>{sponsorResult.hash}</code>
                <a
                  href={explorerTxUrl(sponsorResult.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Explorer ↗
                </a>
              </div>
            )}

            <div className="subhead">End a sponsorship</div>
            <p className="muted">
              Ends one entry from the sponsorship list with a single
              revoke-sponsorship operation. Nothing is signed until the
              confirmation below is accepted.
            </p>
            <form className="form" onSubmit={handleReviewEndSponsorship}>
              <label className="label" htmlFor="end-sponsor-account">
                Sponsored account
              </label>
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
              <label className="label" htmlFor="end-sponsor-code">
                Asset code
              </label>
              <input
                id="end-sponsor-code"
                className="input"
                type="text"
                placeholder="USDC"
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
              <label className="label" htmlFor="end-sponsor-issuer">
                Asset issuer
              </label>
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
              >
                Review
              </button>
            </form>
            {endSponsorConfirmation && (
              <div className="info-box info-box--warning">
                <span className="eyebrow">Confirm end sponsorship</span>
                <p className="muted">{endSponsorConfirmation.message}</p>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label">Sponsored account</span>
                    <span className="metadata-value">
                      {endSponsorConfirmation.sponsoredAccount}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Entry</span>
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
                  >
                    Cancel
                  </button>
                  <button
                    className="btn btn--primary"
                    type="button"
                    onClick={handleEndSponsorship}
                    disabled={loading === "end-sponsorship"}
                  >
                    {loading === "end-sponsorship" ? (
                      <>
                        <Spinner /> Signing in Freighter…
                      </>
                    ) : (
                      "Sign & end sponsorship"
                    )}
                  </button>
                </div>
              </div>
            )}
            {endSponsorResult && (
              <div className="info-box">
                <span className="eyebrow">Sponsorship ended</span>
                <p className="muted">
                  {endSponsorResult.entryLabel} held by{" "}
                  {endSponsorResult.sponsoredAccount}
                </p>
                <code>{endSponsorResult.hash}</code>
                <a
                  href={explorerTxUrl(endSponsorResult.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Explorer ↗
                </a>
              </div>
            )}

            <div className="section__row">
              <div className="subhead">Contract instance TTL</div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => refreshTtlInfo()}
                disabled={loading === "ttl" || !configuredContractId}
              >
                {loading === "ttl" ? (
                  <>
                    <Spinner /> Reading…
                  </>
                ) : (
                  "Refresh"
                )}
              </button>
            </div>
            {!configuredContractId && (
              <p className="muted">
                No contract id configured — set one in the backend to read or
                extend its TTL.
              </p>
            )}
            {ttlError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow">Soroban RPC</span>
                <p className="muted">{ttlError}</p>
              </div>
            )}
            {ttlInfo && (
              <div className="info-box">
                <span className="eyebrow">Instance lifetime</span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label">Latest ledger</span>
                    <span className="metadata-value">
                      {ttlInfo.latestLedger}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Expires at ledger</span>
                    <span className="metadata-value">
                      {ttlInfo.liveUntilLedgerSeq ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Ledgers remaining</span>
                    <span className="metadata-value">
                      {ttlInfo.ledgersRemaining}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <form className="form" onSubmit={handleExtendTtl}>
              <label className="label" htmlFor="ttl-deadline">
                Extend to ledger
              </label>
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
              <p className="muted">
                Must be later than the current deadline. This sends only an{" "}
                <code>extendFootprintTtl</code> op — never register, pause, or
                unregister.
              </p>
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
                    <Spinner /> Signing in Freighter…
                  </>
                ) : (
                  "Extend TTL"
                )}
              </button>
            </form>
            {ttlResult && (
              <div className="info-box">
                <span className="eyebrow">New deadline</span>
                <code>
                  Ledger {ttlResult.liveUntilLedgerSeq} · {ttlResult.hash}
                </code>
              </div>
            )}

            <div className="section__row">
              <div className="subhead">Contract code TTL</div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={refreshCodeTtl}
                disabled={loading === "code-ttl" || !configuredContractId}
              >
                {loading === "code-ttl" ? "Reading…" : "Refresh code TTL"}
              </button>
            </div>
            <p className="muted">
              Extends the Wasm code entry on its own. The instance TTL above is
              left unchanged.
            </p>
            {codeTtlError && (
              <div className="info-box info-box--warning">
                <p className="muted">{codeTtlError}</p>
              </div>
            )}
            {codeTtl && (
              <div className="info-box">
                <span className="eyebrow">Code lifetime</span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label">Current ledger</span>
                    <span className="metadata-value">
                      {codeTtl.currentLedger}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Code TTL</span>
                    <span className="metadata-value">
                      {codeTtl.codeTTL ? `Ledger ${codeTtl.codeTTL}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Wasm hash</span>
                    <span className="metadata-value">
                      {codeTtl.wasmHash
                        ? `${codeTtl.wasmHash.slice(0, 16)}…`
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
                  {loading === "extend-code" ? "Extending…" : "Extend code TTL"}
                </button>
              </div>
            )}

            <div className="section__row">
              <div className="subhead">Contract event tail</div>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => pollLabEvents(configuredContractId)}
                disabled={!configuredContractId}
              >
                Refresh
              </button>
            </div>
            {!configuredContractId && (
              <p className="muted">
                No contract id configured — no events to show.
              </p>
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
                      <span className="muted balance-row__issuer">
                        ledger {event.ledger}
                      </span>
                    </div>
                    <div className="muted contract-event-detail">
                      {event.type === "register"
                        ? `${event.name ?? "—"} · ${event.caller} · ${event.isNew ? "new builder" : "existing"}`
                        : event.type === "paused"
                          ? `paused = ${String(event.paused)}`
                          : `topics: ${event.topics.join(" · ")}`}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              !labEventsError && (
                <p className="muted">
                  No contract events since this tab opened.
                </p>
              )
            )}

            <div className="subhead">Replay from a ledger</div>
            <p className="muted">
              A one-shot read of register and pause events from a start ledger,
              up to 200 at a time. The live tail above is left alone.
            </p>
            <form className="form" onSubmit={handleReplayEvents}>
              <label className="label" htmlFor="replay-start-ledger">
                Start ledger
              </label>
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
                    <Spinner /> Reading…
                  </>
                ) : (
                  "Replay events"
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
                      <span className="muted balance-row__issuer">
                        ledger {event.ledger}
                      </span>
                    </div>
                    <div className="muted">
                      {event.type === "register"
                        ? `${event.name ?? "—"} · ${shortenAddress(event.caller)} · ${event.isNew ? "new builder" : "existing"}`
                        : `paused = ${String(event.paused)}`}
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
            <h2>Signer weights & thresholds</h2>
            <p className="muted">
              Manage account thresholds and signer weights. Weights are 0–255. A
              weight of 0 removes a signer.
            </p>
          </div>
          {accountDetails ? (
            <div className="metadata-grid">
              <div>
                <span className="metadata-label">Current low threshold</span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.low ?? 0}
                </span>
              </div>
              <div>
                <span className="metadata-label">Current medium threshold</span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.medium ?? 0}
                </span>
              </div>
              <div>
                <span className="metadata-label">Current high threshold</span>
                <span className="metadata-value">
                  {accountDetails.thresholds?.high ?? 0}
                </span>
              </div>
            </div>
          ) : (
            <p className="muted">
              Connect Freighter to view current thresholds.
            </p>
          )}
          {!accountDetails && !publicKey && (
            <p className="muted">
              Connect Freighter to manage signers and thresholds.
            </p>
          )}
          {accountDetails && (
            <form className="form" onSubmit={handleSetOptions}>
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label">Low threshold</span>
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
                  <span className="metadata-label">Medium threshold</span>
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
                  <span className="metadata-label">High threshold</span>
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
                <span className="metadata-label">Signers</span>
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
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {signers.length < 4 && (
                <div className="section__row">
                  <span className="metadata-label">Add signer</span>
                  <input
                    type="text"
                    placeholder="Signer public key (G...)"
                    value={signerInput}
                    onChange={(e) => setSignerInput(e.target.value)}
                  />
                  <button
                    className="btn btn--primary"
                    type="button"
                    onClick={() => handleAddSigner(signerInput)}
                    disabled={!signerInput}
                  >
                    Add
                  </button>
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
                      <Spinner /> Signing in Freighter…
                    </>
                  ) : (
                    "Submit setOptions"
                  )}
                </button>
              </div>
            </form>
          )}
          {accountDetails && (
            <div className="warning-box">
              <span className="eyebrow">Warning</span>
              <p className="muted">
                {medThreshold >
                (signers.reduce(
                  (sum, signer) =>
                    sum + (signerWeights[signers.indexOf(signer)] ?? 0),
                  0,
                ) || 0)
                  ? "Medium threshold exceeds total signer weights."
                  : "Thresholds are covered by the current signer weights."}
              </p>
            </div>
          )}
        </div>
        <MultisigCosignPanel publicKey={publicKey} onToast={showToast} />
        {!labInfo && !labError && (
          <p className="muted">Open this tab to probe the backend.</p>
        )}
        <div className="info-box">
          <span className="eyebrow">Failed submits</span>
          <p className="muted">
            {failedSubmits.length === 0
              ? "No failed submits this session yet."
              : `${failedSubmits.length} failed submission${failedSubmits.length === 1 ? "" : "s"} for this account and network.`}
          </p>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleDownloadFailedSubmits}
            disabled={failedSubmits.length === 0}
          >
            Download failed JSON
          </button>
        </div>
      </div>
    </>
  );
}
