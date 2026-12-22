import { catalogues } from "./messages.js";

export const LOCALES = Object.freeze({ en: { name: "English", dir: "ltr" }, ar: { name: "العربية", dir: "rtl" } });
export const LOCALE_KEY = "kitewell.locale";
export const normalizeLocale = (value) => String(value || "").toLowerCase().split("-")[0] === "ar" ? "ar" : "en";

export function message(locale, key, params = {}) {
  const template = catalogues[normalizeLocale(locale)][key];
  if (template === undefined) throw new Error(`Unknown message key: ${key}`);
  return template.replace(/\{([a-zA-Z]\w*)\}/g, (_, name) => String(params[name] ?? ""));
}

export function localizedCount(locale, key, count) {
  const plural = new Intl.PluralRules(locale).select(count);
  return message(locale, `${key}_${plural}`, { count: new Intl.NumberFormat(locale).format(count) });
}

export function applyLocale(document, locale) {
  document.documentElement.lang = normalizeLocale(locale);
  document.documentElement.dir = LOCALES[normalizeLocale(locale)].dir;
}

export function formatAmount(decimal, locale) {
  const raw = String(decimal);
  const match = /^(-?)(\d+)(\.\d+)?$/.exec(raw);
  if (!match) return raw;
  const [, sign, whole, fraction] = match;
  const formatter = new Intl.NumberFormat(locale, { numberingSystem: "latn" });
  const formatted = formatter.format(BigInt(whole));
  const separator = formatter.formatToParts(1.1).find(({ type }) => type === "decimal").value;
  return `${sign}${formatted}${fraction ? separator + fraction.slice(1) : ""}`;
}

export class AppError extends Error {
  constructor(code, params = {}, options) {
    super(message("en", `errors.${code}`, params), options);
    this.name = "AppError";
    this.code = code;
    this.params = params;
  }
}

const textKeys = new Map(Object.entries(catalogues.en).map(([key, value]) => [value, key]));

export const messageRef = (key, params) => ({ key, params });

export function displayMessage(locale, value) {
  if (value && typeof value === "object" && Object.hasOwn(catalogues.en, value.key)) {
    return message(locale, value.key, value.params);
  }
  if (value instanceof AppError) return message(locale, `errors.${value.code}`, value.params);
  const raw = value instanceof Error ? value.message : String(value ?? "");
  const key = textKeys.get(raw);
  return key ? message(locale, key) : raw;
}
