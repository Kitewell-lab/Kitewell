import { useState } from "react";
import { readStoredOrderBookPair } from "../../appSupport.jsx";
export function useBookState() {
  const [bookPair, setBookPair] = useState(readStoredOrderBookPair);
  return {
    bookPair,
    setBookPair,
  };
}
