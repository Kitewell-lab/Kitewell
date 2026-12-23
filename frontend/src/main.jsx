import { Buffer } from "buffer";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/400-italic.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/syne/600.css";
import "@fontsource/syne/700.css";
import "@fontsource/syne/800.css";
import "./App.css";
import App from "./App.jsx";
import BrowserStorageSettings from "./BrowserStorageSettings.jsx";
import { reloadNetworkPreferences } from "./network";
import { persistentStore } from "./persistentStore";
import { registerServiceWorker } from "./serviceWorkerRegistration";

globalThis.Buffer = Buffer;

function Kitewell() {
  const [settings, setSettings] = useState(window.location.hash === "#storage");
  const [updateController, setUpdateController] = useState(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useEffect(() => {
    const route = () => {
      reloadNetworkPreferences();
      setSettings(window.location.hash === "#storage");
    };
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);

  useEffect(() => {
    let active = true;
    let swHandle = null;
    void registerServiceWorker({
      onUpdateAvailable: (controller) => {
        if (!active) return;
        setUpdateController(controller);
        setUpdateDismissed(false);
      },
    }).then((handle) => {
      if (!active) {
        handle.dispose();
      } else {
        swHandle = handle;
      }
    });
    return () => {
      active = false;
      swHandle?.dispose();
    };
  }, []);

  return <>
    {updateController && !updateDismissed && (
      <div className="sw-update-banner" role="status" aria-live="polite">
        <span className="sw-update-banner__text">
          A new release of Kitewell is ready. Reload when convenient so active flows are not interrupted.
        </span>
        <div className="sw-update-banner__actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => updateController.applyUpdate()}
          >
            Update now
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => setUpdateDismissed(true)}
          >
            Later
          </button>
        </div>
      </div>
    )}
    <nav className="section__row" aria-label="Browser storage navigation">
      <a href={settings ? "#" : "#storage"}>{settings ? "Back to Kitewell" : "Browser storage"}</a>
    </nav>
    {settings ? <BrowserStorageSettings /> : <App />}
  </>;
}

void persistentStore.open().then(() => {
  reloadNetworkPreferences();
  createRoot(document.getElementById("root")).render(
    <StrictMode>
      <Kitewell />
    </StrictMode>
  );
});
