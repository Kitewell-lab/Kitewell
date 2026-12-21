import { useState } from "react";
export function useLabState() {
  const [codeTtl, setCodeTtl] = useState(null);
  const [codeTtlError, setCodeTtlError] = useState(null);
  const [lowThreshold, setLowThreshold] = useState(1);
  const [medThreshold, setMedThreshold] = useState(1);
  const [highThreshold, setHighThreshold] = useState(1);
  const [signerInput, setSignerInput] = useState("");
  const [signers, setSigners] = useState([]);
  const [signerWeights, setSignerWeights] = useState([]);
  const [labInfo, setLabInfo] = useState(null);
  const [labError, setLabError] = useState(null);
  const [simulationFees, setSimulationFees] = useState(null);
  const [simulatedRegisterKey, setSimulatedRegisterKey] = useState(null);
  const [labState, setLabState] = useState(null);
  const [labStateError, setLabStateError] = useState(null);
  const [builderAddress, setBuilderAddress] = useState("");
  const [builderLookupResult, setBuilderLookupResult] = useState(null);
  const [builderLookupError, setBuilderLookupError] = useState(null);
  const [adminState, setAdminState] = useState(null);
  const [proposeAdminForm, setProposeAdminForm] = useState({
    address: "",
  });
  const [registerForm, setRegisterForm] = useState({
    name: "",
  });
  const [sessionContractId, setSessionContractId] = useState(null);
  const [deployedContracts, setDeployedContracts] = useState([]);
  const [wasmFile, setWasmFile] = useState(null);
  const [confirmRedeploy, setConfirmRedeploy] = useState(false);
  const [deployError, setDeployError] = useState(null);
  const [failedSubmits, setFailedSubmits] = useState([]);
  const [ttlInfo, setTtlInfo] = useState(null);
  const [ttlError, setTtlError] = useState(null);
  const [ttlForm, setTtlForm] = useState({
    extendTo: "",
  });
  const [ttlResult, setTtlResult] = useState(null);
  const [labEvents, setLabEvents] = useState([]);
  const [labEventsError, setLabEventsError] = useState(null);
  const [replayForm, setReplayForm] = useState("");
  const [replayEvents, setReplayEvents] = useState([]);
  const [replayError, setReplayError] = useState(null);
  const [builderList, setBuilderList] = useState(null);
  const [builderListError, setBuilderListError] = useState(null);
  const [sponsorForm, setSponsorForm] = useState({
    newAccount: "",
    coSignedXdr: "",
  });
  const [sponsorDraft, setSponsorDraft] = useState(null);
  const [sponsorResult, setSponsorResult] = useState(null);
  const [endSponsorForm, setEndSponsorForm] = useState({
    sponsoredAccount: "",
    assetCode: "",
    assetIssuer: "",
  });
  const [endSponsorConfirmation, setEndSponsorConfirmation] = useState(null);
  const [endSponsorResult, setEndSponsorResult] = useState(null);
  return {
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
  };
}
