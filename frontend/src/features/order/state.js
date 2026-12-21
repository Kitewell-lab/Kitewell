import { useState } from "react";
export function useOrderState() {
  const [offerForm, setOfferForm] = useState({
    sellingAssetKey: "native",
    buyingAssetKey: "",
    priceNumerator: "1",
    priceDenominator: "1",
    amount: "",
  });
  const [offerList, setOfferList] = useState([]);
  const [orderBook, setOrderBook] = useState(null);
  const [orderBookError, setOrderBookError] = useState(null);
  const [loadingOffers, setLoadingOffers] = useState(false);
  return {
    offerForm,
    setOfferForm,
    offerList,
    setOfferList,
    orderBook,
    setOrderBook,
    orderBookError,
    setOrderBookError,
    loadingOffers,
    setLoadingOffers,
  };
}
