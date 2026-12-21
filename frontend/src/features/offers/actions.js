import { watchOfferUntilGone } from "../../appSupport.jsx";
export async function handleWatchOffer(
  {
    offerWatchId,
    offerWatchRef,
    offerWatchTokenRef,
    publicKey,
    setOfferWatch,
    setOfferWatchError,
    stopOfferWatch,
  },
  event,
) {
  event.preventDefault();
  setOfferWatchError(null);
  stopOfferWatch();
  const offerId = offerWatchId.trim();
  const controller = new AbortController();
  const token = offerWatchTokenRef.current + 1;
  offerWatchTokenRef.current = token;
  offerWatchRef.current = {
    controller,
    token,
  };
  setOfferWatch({
    offerId,
    status: "watching",
  });
  try {
    const result = await watchOfferUntilGone(offerId, {
      publicKey,
      signal: controller.signal,
      onUpdate: (offer) => {
        if (offerWatchTokenRef.current !== token) return;
        setOfferWatch(
          offer
            ? {
                offerId,
                status: "open",
                ...offer,
              }
            : {
                offerId,
                status: "watching",
              },
        );
      },
    });
    if (offerWatchTokenRef.current !== token) return;
    if (result.status === "gone") {
      setOfferWatch({
        offerId,
        status: "gone",
        stillListed: result.stillListed,
      });
    } else {
      setOfferWatch({
        offerId,
        status: "still-open",
      });
    }
  } catch (err) {
    if (controller.signal.aborted) {
      setOfferWatch({
        offerId,
        status: "stopped",
      });
      return;
    }
    setOfferWatch(null);
    setOfferWatchError(err.message || "Could not watch this offer.");
  } finally {
    if (offerWatchRef.current?.token === token) {
      offerWatchRef.current = null;
    }
  }
}
