import {
  downloadFailedSubmitLog,
  fetchHealth,
  fetchNetworkInfo,
  readKitewellBuilder,
  registerBuilderWithFreighter,
  readKitewellState,
  StellarSdk,
  getActiveNetwork,
  readContractInstanceTtl,
  extendCodeTTL,
  extendContractTtlWithFreighter,
  readKitewellEvents,
  createSponsoredAccountDraft,
  sponsorAccountCreationWithFreighter,
  describeEndSponsorship,
  endSponsorshipWithFreighter,
  copyToClipboardResult,
  deployKitewellContract,
  proposeAdminWithFreighter,
  acceptAdminWithFreighter,
  simulateRegisterBuilder,
} from "../../appSupport.jsx";
export function handleDownloadFailedSubmits({ failedSubmits }) {
  if (failedSubmits.length)
    downloadFailedSubmitLog({
      toJSON: () => JSON.stringify(failedSubmits, null, 2),
    });
}
export async function loadLabInfo({
  refreshLabState,
  sessionContractId,
  setAdminState,
  setLabError,
  setLabInfo,
  setLabState,
  setLabStateError,
  setLoading,
}) {
  setLoading("lab");
  setLabError(null);
  setLabState(null);
  setLabStateError(null);
  setAdminState(null);
  try {
    const [health, network] = await Promise.all([
      fetchHealth(),
      fetchNetworkInfo(),
    ]);
    setLabInfo({
      health,
      network,
    });
    await refreshLabState(
      sessionContractId || network.contract?.kitewell || null,
    );
    return {
      health,
      network,
    };
  } catch (e) {
    setLabInfo(null);
    setLabError(
      e.message || "Backend offline. Start it with: npm run dev:backend",
    );
    return null;
  } finally {
    setLoading("");
  }
}
export async function handleBuilderLookup(
  {
    builderAddress,
    labInfo,
    setBuilderLookupError,
    setBuilderLookupResult,
    setLoading,
  },
  e,
) {
  e.preventDefault();
  const contractId = labInfo?.network?.contract?.kitewell;
  setBuilderLookupResult(null);
  setBuilderLookupError(null);
  if (!contractId) {
    setBuilderLookupError(
      "No contract id configured — deploy first (contracts/README.md).",
    );
    return;
  }
  setLoading("builder-lookup");
  try {
    setBuilderLookupResult(
      await readKitewellBuilder(contractId, builderAddress),
    );
  } catch (err) {
    setBuilderLookupError(err.message || "Builder lookup failed.");
  } finally {
    setLoading("");
  }
}
export async function handleRegister(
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
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!rpcHealth.ok) {
    return showToast(
      "Soroban RPC unreachable — the contract cannot be invoked until it recovers.",
      "error",
    );
  }
  const contractId = labInfo?.network?.contract?.kitewell;
  if (!contractId) {
    return showToast(
      "No contract id configured — deploy first (contracts/README.md).",
      "error",
    );
  }
  if (!registerForm.name.trim()) {
    return showToast("Enter a builder name to register.", "error");
  }
  const expectedSimulationKey = JSON.stringify([
    publicKey,
    networkId,
    contractId,
    registerForm.name.trim(),
  ]);
  if (simulationFees?.error || simulatedRegisterKey !== expectedSimulationKey) {
    return showToast(
      "Simulate this registration successfully before signing.",
      "error",
    );
  }
  setLoading("register");
  setTransactionFailure(null);
  try {
    const result = await registerBuilderWithFreighter(
      publicKey,
      contractId,
      registerForm.name,
      labInfo?.network?.passphrase,
    );
    trackSubmission(result.hash, "register");
    setLastRegisterTx(result);
    setRegisterForm({
      name: "",
    });
    setSimulationFees(null);
    setSimulatedRegisterKey(null);
    showToast(
      result.confirmed
        ? `Registered on-chain · ${result.hash.slice(0, 12)}…`
        : `Submitted · ${result.hash.slice(0, 12)}…`,
      "success",
    );
    startTxWatch(result.hash);
    const state = await readKitewellState(contractId, publicKey);
    setLabState(state);
  } catch (err) {
    trackFailedSubmit("register", err);
    showToast(err.message || "Contract invoke failed.", "error");
  } finally {
    submitGuardRef.current.end("register");
    setLoading("");
  }
}
export function handleSignerWeightChange(
  { setSignerWeights, signerWeights },
  index,
  weight,
) {
  const newWeights = [...signerWeights];
  newWeights[index] = weight;
  setSignerWeights(newWeights);
}
export function handleRemoveSigner(
  { highThreshold, setSignerWeights, setSigners, signerWeights, signers },
  index,
) {
  // Check if removing this signer would lock out the high threshold
  const currentSignerWeight = signerWeights[index] ?? 0;
  const remainingWeight = signerWeights
    .filter((_, i) => i !== index)
    .reduce((sum, w) => sum + (w ?? 0), 0);
  if (remainingWeight < highThreshold && signers.length > 1) {
    if (
      !window.confirm(
        `Removing this signer would leave ${remainingWeight} total weight, which is below the high threshold of ${highThreshold}.\n\nAre you sure you want to remove this signer? This may lock you out of high-threshold operations.`,
      )
    ) {
      return;
    }
  }
  setSigners(signers.filter((_, i) => i !== index));
  setSignerWeights(signerWeights.filter((_, i) => i !== index));
}
export function handleAddSigner(
  { setSignerWeights, setSigners, showToast, signerWeights, signers },
  newSignerKey,
) {
  if (!newSignerKey) return;
  const trimmed = newSignerKey.trim();
  if (!trimmed) return;
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(trimmed)) {
    return showToast("Invalid signer public key format.", "error");
  }
  // Check if signer already exists
  if (signers.includes(trimmed)) {
    return showToast("This signer is already added.", "error");
  }
  setSigners([...signers, trimmed]);
  setSignerWeights([...signerWeights, 0]);
  showToast("Signer added with weight 0.");
}
export async function handleSetOptions(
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
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");

  // Build the setOptions operation with the edited values
  const operations = [];

  // Build the setOptions params
  const setOptionsParams = {
    lowThreshold: lowThreshold,
    medThreshold: medThreshold,
    highThreshold: highThreshold,
    signer: signers.map((signer, index) => ({
      address: signer,
      weight: signerWeights[index] ?? 0,
    })),
  };

  // Build the setOptions transaction
  try {
    setLoading("setoptions");
    const sourceAccount = await new StellarSdk.Horizon.Server(
      getActiveNetwork().horizonUrl,
    ).loadAccount(publicKey);
    const txBuilder = new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: getActiveNetwork().passphrase,
    });
    txBuilder.setOptions(setOptionsParams);
    const txXDR = txBuilder.setTimeout(180).build().toXDR();

    // Show the envelope before Freighter opens
    setUnsignedEnvelope(txXDR);
    showToast(
      "Review the unsigned setOptions envelope, then sign in Freighter.",
      "info",
    );
  } catch (err) {
    trackFailedSubmit("setoptions", err);
    showToast(
      err.message || "Failed to build setOptions transaction.",
      "error",
    );
  } finally {
    setLoading("");
  }
}
export async function refreshTtlInfo(
  { configuredContractId, setLoading, setTtlError, setTtlForm, setTtlInfo },
  explicitContractId,
) {
  const contractId = explicitContractId ?? configuredContractId;
  if (!contractId) {
    setTtlInfo(null);
    setTtlError(null);
    return;
  }
  setLoading("ttl");
  setTtlError(null);
  try {
    const info = await readContractInstanceTtl(contractId);
    setTtlInfo(info);
    setTtlForm({
      extendTo: String(
        (info.liveUntilLedgerSeq || info.latestLedger || 0) + 5000,
      ),
    });
  } catch (err) {
    setTtlInfo(null);
    setTtlError(err.message || "Could not read the instance TTL.");
  } finally {
    setLoading("");
  }
}
export async function handleExtendCodeTtl({
  codeTtl,
  configuredContractId,
  publicKey,
  refreshCodeTtl,
  setLoading,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!configuredContractId) {
    return showToast("No contract id configured.", "error");
  }
  if (!codeTtl?.wasmHash || !codeTtl?.currentLedger) {
    return showToast("Refresh the code TTL first.", "error");
  }
  const extendTo = codeTtl.currentLedger + 100000;
  setLoading("extend-code");
  try {
    const result = await extendCodeTTL(
      publicKey,
      codeTtl.wasmHash,
      extendTo,
      codeTtl.currentLedger,
    );
    showToast(`Code TTL extended to ledger ${result.deadline}.`, "success");
    await refreshCodeTtl();
  } catch (err) {
    showToast(err.message || "Failed to extend code TTL.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleExtendTtl(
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
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!configuredContractId) {
    return showToast("No contract id configured — deploy first.", "error");
  }
  setLoading("ttl-extend");
  try {
    const result = await extendContractTtlWithFreighter(
      publicKey,
      configuredContractId,
      ttlForm.extendTo,
      {
        currentDeadline: ttlInfo?.liveUntilLedgerSeq ?? undefined,
        latestLedger: ttlInfo?.latestLedger ?? undefined,
      },
    );
    setTtlResult({
      hash: result.hash,
      liveUntilLedgerSeq: result.liveUntilLedgerSeq,
    });
    showToast(
      result.confirmed
        ? `TTL extended to ledger ${result.liveUntilLedgerSeq}.`
        : `TTL extension submitted · ${result.hash.slice(0, 12)}…`,
    );
    await refreshTtlInfo(configuredContractId);
  } catch (err) {
    showToast(err.message || "Could not extend the instance TTL.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleReplayEvents(
  {
    configuredContractId,
    replayForm,
    setLoading,
    setReplayError,
    setReplayEvents,
  },
  event,
) {
  event.preventDefault();
  setReplayError(null);
  setReplayEvents([]);
  if (!configuredContractId) {
    setReplayError("No contract id configured — nothing to replay.");
    return;
  }
  setLoading("replay");
  try {
    const result = await readKitewellEvents(configuredContractId, {
      startLedger: Number(replayForm),
      limit: 200,
    });
    setReplayEvents(result.events);
    if (result.events.length === 0) {
      setReplayError("No register or pause events from that ledger yet.");
    }
  } catch (err) {
    setReplayError(err.message || "Could not replay contract events.");
  } finally {
    setLoading("");
  }
}
export async function handleBuildSponsorDraft({
  publicKey,
  setLoading,
  setSponsorDraft,
  setSponsorResult,
  showToast,
  sponsorForm,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setSponsorDraft(null);
  setSponsorResult(null);
  setLoading("sponsor-draft");
  try {
    const draft = await createSponsoredAccountDraft(
      publicKey,
      sponsorForm.newAccount,
    );
    setSponsorDraft(draft);
    showToast(
      "Unsigned sponsorship envelope ready. Have the new account sign it, then paste the signed XDR.",
      "info",
    );
  } catch (err) {
    showToast(
      err.message || "Could not build the sponsorship envelope.",
      "error",
    );
  } finally {
    setLoading("");
  }
}
export async function handleSponsorAccount(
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
  event,
) {
  event.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!sponsorForm.coSignedXdr.trim()) {
    return showToast(
      "The new account must co-sign before this is submitted.",
      "error",
    );
  }
  setLoading("sponsor");
  setSponsorResult(null);
  try {
    const result = await sponsorAccountCreationWithFreighter(
      publicKey,
      sponsorForm.newAccount,
      sponsorForm.coSignedXdr.trim(),
    );
    setSponsorResult(result);
    setSponsorForm({
      newAccount: "",
      coSignedXdr: "",
    });
    setSponsorDraft(null);
    showToast(`Sponsored account created · ${result.hash.slice(0, 12)}…`);
    trackSubmission(result.hash, "sponsorAccount");
    startTxWatch(result.hash);
  } catch (err) {
    trackFailedSubmit("sponsorAccount", err);
    showToast(err.message || "Sponsored account creation failed.", "error");
  } finally {
    setLoading("");
  }
}
export function handleReviewEndSponsorship(
  { endSponsorForm, setEndSponsorConfirmation, setEndSponsorResult, showToast },
  event,
) {
  event.preventDefault();
  const row = {
    entryType: "trustline",
    ...endSponsorForm,
  };
  const confirmation = describeEndSponsorship(row);
  setEndSponsorResult(null);
  if (!confirmation) {
    setEndSponsorConfirmation(null);
    return showToast(
      "This sponsorship entry cannot be identified, so it cannot be ended.",
      "error",
    );
  }
  setEndSponsorConfirmation({
    ...confirmation,
    row,
  });
}
export async function handleEndSponsorship({
  endSponsorConfirmation,
  publicKey,
  setEndSponsorConfirmation,
  setEndSponsorForm,
  setEndSponsorResult,
  setLoading,
  showToast,
  trackFailedSubmit,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!endSponsorConfirmation) return;
  setLoading("end-sponsorship");
  try {
    const result = await endSponsorshipWithFreighter(
      publicKey,
      endSponsorConfirmation.row,
    );
    setEndSponsorResult(result);
    setEndSponsorConfirmation(null);
    setEndSponsorForm({
      sponsoredAccount: "",
      assetCode: "",
      assetIssuer: "",
    });
    showToast(`Sponsorship ended · ${result.hash.slice(0, 12)}…`, "success");
  } catch (err) {
    trackFailedSubmit("endSponsorship", err);
    showToast(err.message || "Ending the sponsorship failed.", "error");
  } finally {
    setLoading("");
  }
}
export async function copyContractId({ showToast }, contractId) {
  const result = await copyToClipboardResult(contractId);
  showToast(
    result.ok
      ? "Contract id copied."
      : "Could not copy — select the id manually.",
    result.ok ? "success" : "error",
  );
}
export async function handleDeploy({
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
}) {
  if (activeNetwork.id !== "TESTNET") {
    return showToast("Contract deploy is Testnet-only.", "error");
  }
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!wasmFile)
    return showToast("Choose the built kitewell.wasm first.", "error");

  // A second deploy needs an explicit confirmation; the first id stays listed.
  if (sessionContractId && !confirmRedeploy) {
    setConfirmRedeploy(true);
    return;
  }
  setDeployError(null);
  setLoading("deploy");
  try {
    const wasmBytes = await wasmFile.arrayBuffer();
    const result = await deployKitewellContract(publicKey, wasmBytes);
    setSessionContractId(result.contractId);
    setDeployedContracts((previous) => [...previous, result]);
    setConfirmRedeploy(false);
    await refreshLabState(result.contractId);
    const copied = await copyToClipboardResult(result.contractId);
    showToast(
      copied.ok
        ? `Deployed · ${result.contractId.slice(0, 8)}… copied.`
        : `Deployed · ${result.contractId.slice(0, 8)}…`,
      "success",
    );
  } catch (err) {
    setDeployError({
      message: err.message || "Contract deploy failed.",
      // An init failure still has an installed contract; a failed install does not.
      contractId: err.contractId || null,
    });
    showToast("Contract deploy failed.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleProposeAdmin(
  {
    activeContractId,
    adminState,
    proposeAdminForm,
    publicKey,
    refreshLabState,
    setLoading,
    showToast,
  },
  event,
) {
  event.preventDefault();
  if (!publicKey || !activeContractId || adminState?.admin !== publicKey) {
    return showToast("Connect the current contract admin.", "error");
  }
  setLoading("propose-admin");
  try {
    await proposeAdminWithFreighter(
      publicKey,
      activeContractId,
      proposeAdminForm.address.trim(),
    );
    await refreshLabState(activeContractId);
  } catch (error) {
    showToast(error.message || "Could not propose admin.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleAcceptAdmin({
  activeContractId,
  adminState,
  publicKey,
  refreshLabState,
  setLoading,
  showToast,
}) {
  if (
    !publicKey ||
    !activeContractId ||
    adminState?.pendingAdmin !== publicKey
  ) {
    return showToast("Connect the pending contract admin.", "error");
  }
  setLoading("accept-admin");
  try {
    await acceptAdminWithFreighter(publicKey, activeContractId);
    await refreshLabState(activeContractId);
  } catch (error) {
    showToast(error.message || "Could not accept admin.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleSimulateRegister({
  labInfo,
  networkId,
  publicKey,
  registerForm,
  setLoading,
  setSimulatedRegisterKey,
  setSimulationFees,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  const contractId = labInfo?.network?.contract?.kitewell;
  if (!contractId) {
    return showToast(
      "No contract id configured — deploy first (contracts/README.md).",
      "error",
    );
  }
  setLoading("simulate");
  setSimulationFees(null);
  setSimulatedRegisterKey(null);
  try {
    const fees = await simulateRegisterBuilder(
      publicKey,
      contractId,
      registerForm.name,
    );
    setSimulationFees(fees);
    if (fees.error) {
      showToast(`Simulation failed: ${fees.error}`, "error");
    } else {
      setSimulatedRegisterKey(
        JSON.stringify([
          publicKey,
          networkId,
          contractId,
          registerForm.name.trim(),
        ]),
      );
    }
  } catch (err) {
    const error = err.message || "Simulation failed.";
    setSimulationFees({
      error,
      inclusionFee: null,
      resourceFee: null,
      totalFee: null,
      returnValue: null,
    });
    showToast(error, "error");
  } finally {
    setLoading("");
  }
}
