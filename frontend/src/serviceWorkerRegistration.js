/**
 * Service worker registration and user-confirmed update prompt controller.
 *
 * - Skipped in local development (`isDev === true`) so HMR and local testing
 *   never serve stale assets.
 * - Fails silently in private browsing or environments that reject service
 *   workers / browser storage.
 * - Never interrupts an in-progress flow: waits for explicit user confirmation
 *   before sending `SKIP_WAITING` and reloading into the new release.
 */

function normalizeBase(baseUrl = "/kitewell/") {
  let value = String(baseUrl || "/").trim();
  if (!value.startsWith("/")) value = `/${value}`;
  if (!value.endsWith("/")) value = `${value}/`;
  return value;
}

const NOOP_HANDLE = Object.freeze({
  supported: false,
  reason: "unavailable",
  checkForUpdate: async () => false,
  applyUpdate: () => false,
  dispose: () => {},
});

/**
 * Register the production service worker and wire update notifications.
 *
 * @param {object} [options]
 * @param {boolean} [options.isDev]
 * @param {string} [options.baseUrl]
 * @param {Navigator} [options.navigatorObj]
 * @param {Window} [options.windowObj]
 * @param {(controller: { applyUpdate: () => boolean }) => void} [options.onUpdateAvailable]
 * @param {(error: unknown) => void} [options.onError]
 * @param {() => void} [options.reload]
 */
export async function registerServiceWorker({
  isDev = Boolean(import.meta.env?.DEV),
  baseUrl = import.meta.env?.BASE_URL || "/kitewell/",
  navigatorObj = typeof navigator !== "undefined" ? navigator : undefined,
  windowObj = typeof window !== "undefined" ? window : undefined,
  onUpdateAvailable,
  onError,
  reload = () => windowObj?.location?.reload?.(),
} = {}) {
  if (isDev) {
    return { ...NOOP_HANDLE, reason: "dev" };
  }

  let swContainer;
  try {
    swContainer = navigatorObj?.serviceWorker;
  } catch {
    return NOOP_HANDLE;
  }

  if (!swContainer || typeof swContainer.register !== "function") {
    return NOOP_HANDLE;
  }

  const base = normalizeBase(baseUrl);
  const swUrl = `${base}sw.js`;

  let registration = null;
  let waitingWorker = null;
  let reloading = false;
  let updateRequested = false;

  const notifyUpdate = (worker) => {
    if (!worker) return;
    waitingWorker = worker;
    onUpdateAvailable?.({
      applyUpdate,
    });
  };

  const applyUpdate = () => {
    const target = waitingWorker || registration?.waiting;
    if (!target || typeof target.postMessage !== "function") return false;
    updateRequested = true;
    try {
      target.postMessage({ type: "SKIP_WAITING" });
      return true;
    } catch (error) {
      updateRequested = false;
      onError?.(error);
      return false;
    }
  };

  const onControllerChange = () => {
    if (!updateRequested || reloading) return;
    reloading = true;
    reload();
  };

  const trackInstalling = (worker) => {
    if (!worker || typeof worker.addEventListener !== "function") return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed" && swContainer.controller) {
        notifyUpdate(worker);
      }
    });
  };

  const onUpdateFound = () => {
    trackInstalling(registration?.installing);
  };

  const checkForUpdate = async () => {
    if (!registration || typeof registration.update !== "function") return false;
    try {
      await registration.update();
      if (registration.waiting) {
        notifyUpdate(registration.waiting);
      }
      return true;
    } catch {
      return false;
    }
  };

  const onOnline = () => {
    void checkForUpdate();
  };

  const onVisibilityChange = () => {
    if (windowObj?.document?.visibilityState === "visible") {
      void checkForUpdate();
    }
  };

  try {
    registration = await swContainer.register(swUrl, {
      scope: base,
      updateViaCache: "none",
    });

    if (typeof swContainer.addEventListener === "function") {
      swContainer.addEventListener("controllerchange", onControllerChange);
    }

    if (registration.waiting) {
      notifyUpdate(registration.waiting);
    }
    if (registration.installing) {
      trackInstalling(registration.installing);
    }
    if (typeof registration.addEventListener === "function") {
      registration.addEventListener("updatefound", onUpdateFound);
    }

    windowObj?.addEventListener?.("online", onOnline);
    windowObj?.document?.addEventListener?.(
      "visibilitychange",
      onVisibilityChange
    );

    return {
      supported: true,
      reason: null,
      registration,
      checkForUpdate,
      applyUpdate,
      dispose: () => {
        swContainer.removeEventListener?.(
          "controllerchange",
          onControllerChange
        );
        registration?.removeEventListener?.("updatefound", onUpdateFound);
        windowObj?.removeEventListener?.("online", onOnline);
        windowObj?.document?.removeEventListener?.(
          "visibilitychange",
          onVisibilityChange
        );
      },
    };
  } catch (error) {
    // Private browsing or disabled storage may reject SW registration.
    onError?.(error);
    return { ...NOOP_HANDLE, reason: "rejected" };
  }
}
