import { useState } from "react";
import { readStoredSendForm } from "../../appSupport.jsx";
export function useSendState() {
  const [sep7Uri, setSep7Uri] = useState("");
  const [sep7Request, setSep7Request] = useState(null);
  const [sendForm, setSendForm] = useState(() => {
    const remembered = readStoredSendForm();
    return {
      destination: remembered.destination,
      amount: "",
      assetKey: remembered.assetKey,
      memoType: "text",
      memo: "",
      minTime: "",
      maxTime: "",
    };
  });
  const [sendPrepared, setSendPrepared] = useState(null);
  const [unsignedEnvelope, setUnsignedEnvelope] = useState(null);
  const [signingConfirmationOpen, setSigningConfirmationOpen] = useState(false);
  return {
    sep7Uri,
    setSep7Uri,
    sep7Request,
    setSep7Request,
    sendForm,
    setSendForm,
    sendPrepared,
    setSendPrepared,
    unsignedEnvelope,
    setUnsignedEnvelope,
    signingConfirmationOpen,
    setSigningConfirmationOpen,
  };
}
