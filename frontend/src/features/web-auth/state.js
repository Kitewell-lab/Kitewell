import { useState } from "react";
export function useWebAuthState() {
  const [webAuthForm, setWebAuthForm] = useState({
    endpoint: "",
    serverAccount: "",
  });
  const [webAuthResult, setWebAuthResult] = useState(null);
  const [webAuthError, setWebAuthError] = useState(null);
  return {
    webAuthForm,
    setWebAuthForm,
    webAuthResult,
    setWebAuthResult,
    webAuthError,
    setWebAuthError,
  };
}
