import { useState } from "react";
export function usePathState() {
  const [pathForm, setPathForm] = useState({
    mode: "strictSend",
    destination: "",
    amount: "",
    bound: "",
    sendAssetType: "native",
    sendCode: "",
    sendIssuer: "",
    destAssetType: "native",
    destCode: "",
    destIssuer: "",
    path: "",
  });
  const [pathResult, setPathResult] = useState(null);
  const [pathQuote, setPathQuote] = useState(null);
  return {
    pathForm,
    setPathForm,
    pathResult,
    setPathResult,
    pathQuote,
    setPathQuote,
  };
}
