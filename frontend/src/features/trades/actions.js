import { messageRef } from "../../i18n/core.js";
export async function handleTrades({
  loadTrades,
  publicKey,
  setLoading,
  setTrades,
  setTradesNextCursor,
  showToast,
}) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading("trades");
  try {
    await loadTrades();
  } catch (err) {
    setTrades([]);
    setTradesNextCursor(null);
    showToast((err.message ? err : messageRef("activity.couldNotLoadTrades")), "error");
  } finally {
    setLoading("");
  }
}
export async function handleLoadMoreTrades({
  loadTrades,
  publicKey,
  setLoading,
  showToast,
  tradesNextCursor,
}) {
  if (!publicKey || !tradesNextCursor) return;
  setLoading("trades-more");
  try {
    await loadTrades(tradesNextCursor);
  } catch (err) {
    showToast((err.message ? err : messageRef("activity.couldNotLoadMoreTrades")), "error");
  } finally {
    setLoading("");
  }
}
