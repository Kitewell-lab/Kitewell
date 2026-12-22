import { useState } from "react";
export function useInspectState() {
  const [inspectForm, setInspectForm] = useState({
    xdr: "",
  });
  const [inspectResult, setInspectResult] = useState(null);
  const [inspectError, setInspectError] = useState(null);
  return {
    inspectForm,
    setInspectForm,
    inspectResult,
    setInspectResult,
    inspectError,
    setInspectError,
  };
}
