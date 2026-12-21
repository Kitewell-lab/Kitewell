import { getFeeStats, saveFeeSetting } from "../../appSupport.jsx";
export async function loadFeeStats({
  setFeeStats,
  setFeeStatsError,
  setLoading,
}) {
  setLoading("feestats");
  setFeeStatsError(null);
  setFeeStats(null);
  try {
    setFeeStats(await getFeeStats());
  } catch {
    setFeeStatsError("Fee stats could not be loaded.");
  } finally {
    setLoading("");
  }
}
export function applyFeePreset({ feeStats, setFeeSetting, showToast }, source) {
  const stroops = feeStats?.[source];
  if (!stroops) {
    return showToast("Load fee stats before choosing a percentile.", "error");
  }
  try {
    setFeeSetting(
      saveFeeSetting({
        source,
        stroops,
      }),
    );
    showToast(`Fee set to ${stroops} stroops per operation.`);
  } catch (err) {
    showToast(err.message || "Could not save the fee.", "error");
  }
}
export function handleCustomFee(
  { customFee, setFeeSetting, showToast },
  event,
) {
  event.preventDefault();
  try {
    const saved = saveFeeSetting({
      source: "custom",
      stroops: customFee,
    });
    setFeeSetting(saved);
    showToast(`Fee set to ${saved.stroops} stroops per operation.`);
  } catch (err) {
    showToast(err.message || "Could not save the fee.", "error");
  }
}
