import { useState } from "react";
export function useHistoryState() {
  const [selectedTxHash, setSelectedTxHash] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [pageCursors, setPageCursors] = useState([null]);
  const [historyFilters, setHistoryFilters] = useState({
    asset: "",
    direction: "",
  });
  const [historyError, setHistoryError] = useState(null);
  const [streamState, setStreamState] = useState(null);
  return {
    selectedTxHash,
    setSelectedTxHash,
    nextCursor,
    setNextCursor,
    pageCursors,
    setPageCursors,
    historyFilters,
    setHistoryFilters,
    historyError,
    setHistoryError,
    streamState,
    setStreamState,
  };
}
