import {
  getTransactions,
  isHorizonSlowdownError,
  HORIZON_SLOWDOWN_MESSAGE,
} from "../../appSupport.jsx";
export async function handleHistory({
  beginHorizonRead,
  publicKey,
  setHistoryError,
  setHorizonNotice,
  setLoading,
  setNextCursor,
  setPageCursors,
  setTransactions,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setHistoryError(null);
  setLoading("history");
  const signal = beginHorizonRead();
  try {
    const page = await getTransactions(publicKey, 15, null, {
      signal,
    });
    if (signal.aborted) return;
    setTransactions(page.records);
    setNextCursor(page.nextCursor);
    setPageCursors([null]);
    setHorizonNotice(null);
    if (page.records.length === 0) showToast("No payments yet.", "info");
  } catch (error) {
    if (error?.name === "AbortError") return;
    setHistoryError(error.message || "Could not load payment history.");
    if (isHorizonSlowdownError(error)) {
      setHorizonNotice(HORIZON_SLOWDOWN_MESSAGE);
      showToast(HORIZON_SLOWDOWN_MESSAGE, "info");
    } else {
      showToast("Could not load payment history.", "error");
    }
  } finally {
    setLoading("");
  }
}
export async function handleLoadNext({
  beginHorizonRead,
  nextCursor,
  publicKey,
  setHistoryError,
  setHorizonNotice,
  setLoading,
  setNextCursor,
  setPageCursors,
  setTransactions,
  showToast,
}) {
  if (!publicKey || !nextCursor) return;
  setHistoryError(null);
  setLoading("history-next");
  const signal = beginHorizonRead();
  try {
    const page = await getTransactions(publicKey, undefined, nextCursor, {
      signal,
    });
    if (signal.aborted) return;
    setTransactions(page.records);
    setPageCursors((previous) => [...previous, nextCursor]);
    setNextCursor(page.nextCursor);
    setHorizonNotice(null);
  } catch (error) {
    if (error?.name === "AbortError") return;
    setHistoryError(error.message || "Could not load older payments.");
    if (isHorizonSlowdownError(error)) {
      setHorizonNotice(HORIZON_SLOWDOWN_MESSAGE);
      showToast(HORIZON_SLOWDOWN_MESSAGE, "info");
    } else {
      showToast("Could not load older payments.", "error");
    }
  } finally {
    setLoading("");
  }
}
export async function handleLoadPrevious({
  beginHorizonRead,
  pageCursors,
  publicKey,
  setHistoryError,
  setHorizonNotice,
  setLoading,
  setNextCursor,
  setPageCursors,
  setTransactions,
  showToast,
}) {
  if (!publicKey || pageCursors.length < 2) return;
  const previousCursor = pageCursors[pageCursors.length - 2];
  setHistoryError(null);
  setLoading("history-previous");
  const signal = beginHorizonRead();
  try {
    const page = await getTransactions(publicKey, undefined, previousCursor, {
      signal,
    });
    if (signal.aborted) return;
    setTransactions(page.records);
    setPageCursors((previous) => previous.slice(0, -1));
    setNextCursor(page.nextCursor);
    setHorizonNotice(null);
  } catch (error) {
    if (error?.name === "AbortError") return;
    setHistoryError(error.message || "Could not load newer payments.");
    if (isHorizonSlowdownError(error)) {
      setHorizonNotice(HORIZON_SLOWDOWN_MESSAGE);
      showToast(HORIZON_SLOWDOWN_MESSAGE, "info");
    } else {
      showToast("Could not load newer payments.", "error");
    }
  } finally {
    setLoading("");
  }
}
