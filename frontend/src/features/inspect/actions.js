import { decodeTransactionEnvelope } from "../../appSupport.jsx";
export function handleInspect(
  { activeNetwork, inspectForm, setInspectError, setInspectResult },
  event,
) {
  event.preventDefault();
  setInspectError(null);
  setInspectResult(null);
  try {
    setInspectResult(
      decodeTransactionEnvelope(inspectForm.xdr, activeNetwork.passphrase),
    );
  } catch (e) {
    setInspectError(e.message || "XDR could not be read.");
  }
}
