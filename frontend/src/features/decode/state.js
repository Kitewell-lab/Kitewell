import { useState } from "react";
export function useDecodeState() {
  const [envelopeXdr, setEnvelopeXdr] = useState("");
  const [decodedEnvelope, setDecodedEnvelope] = useState(null);
  const [decodeError, setDecodeError] = useState(null);
  const [sacForm, setSacForm] = useState({
    assetKey: "",
    destination: "",
    amount: "",
  });
  const [feeBumpForm, setFeeBumpForm] = useState({
    innerXdr: "",
    feePerOperation: "",
  });
  const [innerEnvelopeInfo, setInnerEnvelopeInfo] = useState(null);
  const [feeBumpResult, setFeeBumpResult] = useState(null);
  return {
    envelopeXdr,
    setEnvelopeXdr,
    decodedEnvelope,
    setDecodedEnvelope,
    decodeError,
    setDecodeError,
    sacForm,
    setSacForm,
    feeBumpForm,
    setFeeBumpForm,
    innerEnvelopeInfo,
    setInnerEnvelopeInfo,
    feeBumpResult,
    setFeeBumpResult,
  };
}
