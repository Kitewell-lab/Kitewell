import { createContext, useContext } from "react";
import { displayMessage, formatAmount, message } from "./core.js";

export function helpers(locale) {
  return {
    t: (key, params) => message(locale, key, params),
    display: (value) => displayMessage(locale, value),
    amount: (value) => formatAmount(value, locale),
    relativeTime: (value, unit) => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(value, unit),
    dateTime(value) {
      if (!value) return "";
      const date = new Date(value);
      return Number.isNaN(date.valueOf()) ? "" :
        new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
    },
  };
}

const fallback = { locale: "en", setLocale() {}, ...helpers("en") };
export const LocaleContext = createContext(null);
export const useLocale = () => useContext(LocaleContext) ?? fallback;
