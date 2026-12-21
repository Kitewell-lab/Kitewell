import { useState } from "react";
export function useTradesState() {
  const [trades, setTrades] = useState([]);
  const [tradesNextCursor, setTradesNextCursor] = useState(null);
  return {
    trades,
    setTrades,
    tradesNextCursor,
    setTradesNextCursor,
  };
}
