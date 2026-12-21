import { useState } from "react";
export function useIssuerState() {
  const [issuerInput, setIssuerInput] = useState("");
  const [issuerResult, setIssuerResult] = useState(null);
  const [issuerError, setIssuerError] = useState(null);
  const [issuerConfig, setIssuerConfig] = useState(null);
  const [issuerConfigError, setIssuerConfigError] = useState(null);
  const [issuerForm, setIssuerForm] = useState({
    homeDomain: "",
    authRequired: false,
    authRevocable: false,
    authImmutable: false,
    confirmation: "",
  });
  const [issuedTrustlines, setIssuedTrustlines] = useState([]);
  const [issuedTrustlinesError, setIssuedTrustlinesError] = useState(null);
  return {
    issuerInput,
    setIssuerInput,
    issuerResult,
    setIssuerResult,
    issuerError,
    setIssuerError,
    issuerConfig,
    setIssuerConfig,
    issuerConfigError,
    setIssuerConfigError,
    issuerForm,
    setIssuerForm,
    issuedTrustlines,
    setIssuedTrustlines,
    issuedTrustlinesError,
    setIssuedTrustlinesError,
  };
}
