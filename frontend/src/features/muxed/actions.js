import { buildMuxedAddress, splitMuxedAddress } from "../../addressFormat.js";
export function handleBuildMuxed(
  { muxedBuildForm, setMuxedBuildResult, setMuxedError },
  event,
) {
  event.preventDefault();
  setMuxedError(null);
  setMuxedBuildResult(null);
  try {
    setMuxedBuildResult(
      buildMuxedAddress(
        muxedBuildForm.gAddress.trim(),
        muxedBuildForm.id.trim(),
      ),
    );
  } catch (err) {
    setMuxedError(err.message || "Could not build the muxed address.");
  }
}
export function handleSplitMuxed(
  { muxedSplitForm, setMuxedError, setMuxedSplitResult },
  event,
) {
  event.preventDefault();
  setMuxedError(null);
  setMuxedSplitResult(null);
  try {
    const { gAddress, id } = splitMuxedAddress(muxedSplitForm.mAddress.trim());
    setMuxedSplitResult({
      gAddress,
      id: id.toString(),
    });
  } catch (err) {
    setMuxedError(err.message || "Could not split the muxed address.");
  }
}
