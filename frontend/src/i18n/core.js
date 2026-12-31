import { catalogues } from "./messages.js";

export const LOCALES = Object.freeze({ en: { name: "English", dir: "ltr" }, ar: { name: "العربية", dir: "rtl" } });
export const LOCALE_KEY = "kitewell.locale";
export const normalizeLocale = (value) => String(value || "").toLowerCase().split("-")[0] === "ar" ? "ar" : "en";

/** Whether `key` is a catalogue key. */
export const hasMessage = (key) => typeof key === "string" && Object.hasOwn(catalogues.en, key);

/**
 * Text of `key` in `locale` with its named parameters filled in.
 *
 * The result is plain text for React to render as a text node. Parameter
 * values are inserted as they are and never read as a template again, so a
 * value such as an asset code, a memo or an upstream error cannot add markup
 * or pull in another parameter.
 */
export function message(locale, key, params = {}) {
  if (!hasMessage(key)) throw new Error(`Unknown message key: ${key}`);
  const template = catalogues[normalizeLocale(locale)][key];
  const values = params && typeof params === "object" ? params : {};
  return template.replace(/\{([a-zA-Z]\w*)\}/g, (_, name) =>
    Object.hasOwn(values, name) ? String(values[name] ?? "") : "");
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

/**
 * An application error identified by a code from the `errors` catalogue
 * group. Its `message` is the English text, so existing callers and tests
 * keep working; the display boundary resolves `code` in the active locale.
 */
export class AppError extends Error {
  constructor(code, params = {}, options) {
    super(message("en", `errors.${code}`, params), options);
    this.name = "AppError";
    this.code = code;
    this.params = params;
  }
}

// English texts without parameters, for recognising a message that reached the
// display boundary as plain text.
const textKeys = new Map(
  Object.entries(catalogues.en).filter(([, value]) => !/\{[a-zA-Z]\w*\}/.test(value)).map(([key, value]) => [value, key]),
);

export const messageRef = (key, params) => ({ key, params });

/**
 * Resolve a value for display: a coded `AppError`, a `messageRef`, or text.
 * English text that is itself a catalogue entry is shown in the active
 * locale; any other text (SDK, wallet or network errors) is returned as is.
 */
export function displayMessage(locale, value) {
  if (value instanceof AppError) return message(locale, `errors.${value.code}`, value.params);
  if (value && typeof value === "object" && !(value instanceof Error) && hasMessage(value.key)) {
    return message(locale, value.key, value.params);
  }
  const raw = value instanceof Error ? value.message : String(value ?? "");
  const key = textKeys.get(raw);
  return key ? message(locale, key) : raw;
}
