import { LocaleProvider } from "./i18n/LocaleProvider.jsx";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useLocale } from "./i18n/localeContext.js";
import { Buffer } from "buffer";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import App from "./App.jsx";
import BrowserStorageSettings from "./BrowserStorageSettings.jsx";
import { reloadNetworkPreferences } from "./network";
import { persistentStore } from "./persistentStore";

globalThis.Buffer = Buffer;

export function Kitewell() {
  const { t: localizedText } = useLocale();
  const [settings, setSettings] = useState(window.location.hash === "#storage");
  useEffect(() => {
    const route = () => {
      reloadNetworkPreferences();
      setSettings(window.location.hash === "#storage");
    };
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  return <>
    <nav className="section__row" aria-label={localizedText("ui.browserStorageNavigation")}>
      <a href={settings ? "#" : "#storage"}>{settings ? <LocalizedMessage id="ui.backToKitewell" /> : <LocalizedMessage id="ui.browserStorage" />}</a>
    </nav>
    {settings ? <BrowserStorageSettings /> : <App />}
  </>;
}

void persistentStore.open().then(() => {
  reloadNetworkPreferences();
  createRoot(document.getElementById("root")).render(
    <StrictMode>
      <LocaleProvider>
        <Kitewell />
      </LocaleProvider>
    </StrictMode>
  );
});
