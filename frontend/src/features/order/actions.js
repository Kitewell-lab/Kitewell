import {
  assertTradablePair,
  getOrderBook,
  buildAsset,
  orderBookFailureMessage,
  getAccountOffers,
  withOfferOriginalAmounts,
  validatePaymentAmount,
  buildManageSellOffer,
  buildUnsignedEnvelope,
  submitEnvelopeWithFreighter,
  explorerTxUrl,
  describeOfferFill,
} from "../../appSupport.jsx";
export async function handleOrderBook({
  offerAsset,
  setLoading,
  setOrderBook,
  setOrderBookError,
}) {
  setOrderBookError(null);
  setOrderBook(null);
  const selling = offerAsset("selling");
  const buying = offerAsset("buying");
  if (!selling || !buying) {
    setOrderBookError("Choose both selling and buying assets first.");
    return;
  }
  try {
    // A pair of the same asset has no book to read.
    assertTradablePair(selling, buying);
  } catch (error) {
    setOrderBookError(error.message);
    return;
  }
  setLoading("order-book");
  try {
    setOrderBook(await getOrderBook(buildAsset(selling), buildAsset(buying)));
  } catch (error) {
    // Keep the offer form and say the book could not be read.
    setOrderBookError(orderBookFailureMessage(error));
  } finally {
    setLoading("");
  }
}
export async function handleListOffers({
  publicKey,
  setLoadingOffers,
  setOfferList,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoadingOffers(true);
  try {
    const offers = await getAccountOffers(publicKey);
    setOfferList(await withOfferOriginalAmounts(offers));
  } catch (err) {
    showToast(err.message || "Could not load active offers.", "error");
  } finally {
    setLoadingOffers(false);
  }
}
export async function handlePlaceOffer(
  {
    assetBalances,
    offerForm,
    publicKey,
    refreshOfferData,
    setLoading,
    setOfferForm,
    showToast,
    startTxWatch,
    trackFailedSubmit,
    trackSubmission,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  const sellingAsset = assetBalances.find(
    (asset) => asset.key === offerForm.sellingAssetKey,
  );
  const buyingAsset = assetBalances.find(
    (asset) => asset.key === offerForm.buyingAssetKey,
  );
  if (!sellingAsset || !buyingAsset) {
    return showToast("Choose both selling and buying assets.", "error");
  }
  if (sellingAsset.key === buyingAsset.key) {
    return showToast("Selling and buying assets must be different.", "error");
  }
  let amount;
  try {
    amount = validatePaymentAmount(offerForm.amount, "Offer amount");
  } catch (err) {
    return showToast(err.message, "error");
  }
  const available = Number.parseFloat(
    sellingAsset.available ?? sellingAsset.balance,
  );
  if (!Number.isFinite(available) || available <= 0) {
    return showToast(
      `You do not hold any available ${sellingAsset.code}.`,
      "error",
    );
  }
  if (Number(amount) > available) {
    return showToast(
      `Insufficient ${sellingAsset.code} balance. Available: ${available}.`,
      "error",
    );
  }
  const describeAsset = (asset) =>
    asset.isNative
      ? {
          isNative: true,
        }
      : {
          isNative: false,
          code: asset.code,
          issuer: asset.issuer,
        };
  setLoading("offer-place");
  try {
    const operation = buildManageSellOffer({
      selling: describeAsset(sellingAsset),
      buying: describeAsset(buyingAsset),
      amount,
      priceNumerator: offerForm.priceNumerator,
      priceDenominator: offerForm.priceDenominator,
    });
    const unsignedXdr = await buildUnsignedEnvelope(publicKey, [operation]);
    const result = await submitEnvelopeWithFreighter(unsignedXdr, publicKey);
    setOfferForm((previous) => ({
      ...previous,
      amount: "",
    }));
    showToast(
      `Offer placed · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
    trackSubmission(result.hash, "placeOffer");
    startTxWatch(result.hash);
    try {
      await refreshOfferData();
    } catch (refreshError) {
      showToast(
        `Offer submitted, but balances and offers could not refresh: ${refreshError.message}`,
        "error",
        explorerTxUrl(result.hash),
      );
    }
  } catch (err) {
    trackFailedSubmit("manageSellOffer", err);
    showToast(err.message || "Could not place offer.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleCancelOffer(
  {
    publicKey,
    refreshOfferData,
    setLoading,
    showToast,
    startTxWatch,
    trackFailedSubmit,
    trackSubmission,
  },
  offer,
) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!describeOfferFill(offer).cancellable) {
    return showToast(
      `Offer ${offer.offerId} has no readable open amount, so it cannot be cancelled here.`,
      "error",
    );
  }
  setLoading(`offer-cancel-${offer.offerId}`);
  try {
    const operation = buildManageSellOffer({
      selling: offer.selling,
      buying: offer.buying,
      amount: "0",
      priceNumerator: offer.priceNumerator,
      priceDenominator: offer.priceDenominator,
      offerId: offer.offerId,
    });
    const unsignedXdr = await buildUnsignedEnvelope(publicKey, [operation]);
    const result = await submitEnvelopeWithFreighter(unsignedXdr, publicKey);
    showToast(
      `Offer ${offer.offerId} cancelled · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
    trackSubmission(result.hash, "cancelOffer");
    startTxWatch(result.hash);
    try {
      await refreshOfferData();
    } catch (refreshError) {
      showToast(
        `Offer cancelled, but balances and offers could not refresh: ${refreshError.message}`,
        "error",
        explorerTxUrl(result.hash),
      );
    }
  } catch (err) {
    trackFailedSubmit("manageSellOffer", err);
    showToast(err.message || "Could not cancel offer.", "error");
  } finally {
    setLoading("");
  }
}
