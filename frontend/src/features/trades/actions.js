export async function handleTrades({
  loadTrades,
  publicKey,
  setLoading,
  setTrades,
  setTradesNextCursor,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading("trades");
  try {
    await loadTrades();
  } catch (err) {
    setTrades([]);
    setTradesNextCursor(null);
    showToast(err.message || "Could not load trades.", "error");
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
    showToast(err.message || "Could not load more trades.", "error");
  } finally {
    setLoading("");
  }
}
