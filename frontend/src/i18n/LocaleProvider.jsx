import { useCallback, useEffect, useState } from "react";
import { applyLocale, LOCALE_KEY, normalizeLocale } from "./core.js";

import { LocaleContext, helpers } from "./localeContext.js";

function readLocale() {
  try {
    return normalizeLocale(globalThis.localStorage?.getItem(LOCALE_KEY) ?? globalThis.navigator?.language);
  } catch {
    return normalizeLocale(globalThis.navigator?.language);
  }
}

export function LocaleProvider({ children }) {
  const [locale, updateLocale] = useState(readLocale);
  const setLocale = useCallback((selected) => {
    const normalized = normalizeLocale(selected);
    updateLocale(normalized);
    try {
      globalThis.localStorage?.setItem(LOCALE_KEY, normalized);
    } catch {
      // The page still switches if storage is blocked.
    }
  }, []);
  useEffect(() => applyLocale(document, locale), [locale]);
  return (
    <LocaleContext.Provider value={{ locale, setLocale, ...helpers(locale) }}>
      {children}
    </LocaleContext.Provider>
  );
}
