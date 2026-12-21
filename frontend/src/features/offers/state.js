import { useState } from "react";
export function useOffersState() {
  const [offerWatchId, setOfferWatchId] = useState("");
  const [offerWatch, setOfferWatch] = useState(null);
  const [offerWatchError, setOfferWatchError] = useState(null);
  return {
    offerWatchId,
    setOfferWatchId,
    offerWatch,
    setOfferWatch,
    offerWatchError,
    setOfferWatchError,
  };
}
