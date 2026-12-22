import { messageRef } from "../../i18n/core.js";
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
    return showToast(messageRef("activity.loadFeeStatsBeforeChoosingAPercentile"), "error");
  }
  try {
    setFeeSetting(
      saveFeeSetting({
        source,
        stroops,
      }),
    );
    showToast(messageRef("activity.feeSetToStroopsStroopsPerOperation", { stroops: String(stroops) }));
  } catch (err) {
    showToast((err.message ? err : messageRef("activity.couldNotSaveTheFee")), "error");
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
    showToast(messageRef("activity.feeSetToStroopsStroopsPerOperation", { stroops: String(saved.stroops) }));
  } catch (err) {
    showToast((err.message ? err : messageRef("activity.couldNotSaveTheFee")), "error");
  }
}
