import { useState } from "react";
export function useWalletState() {
  const [freighterInstalled, setFreighterInstalled] = useState(null);
  const [mergeForm, setMergeForm] = useState({
    destination: "",
    retypeDestination: "",
  });
  const [mergeBlockers, setMergeBlockers] = useState([]);
  const [outgoingSponsorships, setOutgoingSponsorships] = useState(null);
  const [sponsorshipsError, setSponsorshipsError] = useState(null);
  return {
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
  };
}
