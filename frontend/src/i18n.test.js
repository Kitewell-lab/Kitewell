// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import TabBar from "./TabBar.jsx";
import { LanguageSwitch } from "./i18n/LanguageSwitch.jsx";
import { LocaleProvider } from "./i18n/LocaleProvider.jsx";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useLocale } from "./i18n/localeContext.js";
import { LOCALE_IDS, catalogues } from "./i18n/messages.js";
import {
  AppError, LOCALES, LOCALE_KEY, applyLocale, displayMessage, formatAmount, hasMessage,
  localizedCount, message, messageRef, normalizeLocale,
} from "./i18n/core.js";

const parameters = (text) => [...text.matchAll(/\{([a-zA-Z]\w*)\}/g)].map((match) => match[1]).sort();

describe("message catalogues", () => {
  it("describe the same locales in the catalogue and the locale table", () => {
    expect(Object.keys(catalogues)).toEqual(LOCALE_IDS);
    expect(Object.keys(LOCALES).sort()).toEqual([...LOCALE_IDS].sort());
    expect(LOCALES.en.dir).toBe("ltr");
    expect(LOCALES.ar.dir).toBe("rtl");
  });

  it("have a text with the same named parameters for every key in every locale", () => {
    const keys = Object.keys(catalogues.en).sort();
    expect(keys.length).toBeGreaterThan(100);
    for (const locale of LOCALE_IDS) {
      expect(Object.keys(catalogues[locale]).sort(), locale).toEqual(keys);
      for (const key of keys) {
        const text = catalogues[locale][key];
        expect(typeof text, `${locale} ${key}`).toBe("string");
        expect(text.trim(), `${locale} ${key}`).not.toBe("");
        // A plural form that spells the number out may leave {count} unused.
        const spelledOut = /_(zero|one|two)$/.test(key);
        if (!spelledOut) expect(parameters(text), `${locale} ${key}`).toEqual(parameters(catalogues.en[key]));
      }
    }
  });

  it("translate every entry", () => {
    for (const [key, source] of Object.entries(catalogues.en)) {
      expect(catalogues.ar[key], key).not.toBe(source);
    }
  });

  it("contain no markup", () => {
    for (const locale of LOCALE_IDS) {
      for (const [key, text] of Object.entries(catalogues[locale])) {
        expect(text, `${locale} ${key}`).not.toMatch(/<\/?[a-zA-Z][^>]*>|javascript:|&#|&[a-z]+;/i);
      }
    }
  });

  it("have a plural form for every category of every locale", () => {
    for (const locale of LOCALE_IDS) {
      for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
        expect(hasMessage(`shell.relativeLedger_${category}`), `${locale} ${category}`).toBe(true);
      }
    }
  });
});

describe("message lookup", () => {
  it("defaults to English for unknown or missing locales", () => {
    for (const value of [undefined, null, "", "fr", "en-GB", "xx-AR", {}]) expect(normalizeLocale(value)).toBe("en");
    for (const value of ["ar", "AR", "ar-SA"]) expect(normalizeLocale(value)).toBe("ar");
    expect(message("fr", "shell.language")).toBe("Language");
  });

  it("fills named parameters, plurals and exact decimals", () => {
    expect(message("en", "shell.labNetwork", { network: "Testnet" })).toBe("Stellar Testnet lab");
    expect(message("ar", "shell.labNetwork", { network: "Testnet" })).toBe("مختبر ستيلر Testnet");
    expect(localizedCount("ar", "shell.relativeLedger", 2)).toBe("دفتران");
    expect(localizedCount("en", "shell.relativeLedger", 1)).toBe("1 ledger");
    expect(localizedCount("en", "shell.relativeLedger", 7)).toBe("7 ledgers");
    expect(formatAmount("-2000000000000000000000.0000001", "en")).toBe("-2,000,000,000,000,000,000,000.0000001");
    expect(formatAmount("0.0000000", "ar")).toMatch(/^0[.,٫]0000000$/);
    expect(formatAmount("not a number", "ar")).toBe("not a number");
  });

  it("rejects unknown keys, including inherited property names", () => {
    for (const key of ["shell.nope", "constructor", "__proto__", "toString", "", null, undefined, 7]) {
      expect(hasMessage(key), String(key)).toBe(false);
      expect(() => message("en", key), String(key)).toThrow("Unknown message key");
    }
  });

  it("inserts parameter values as inert text", () => {
    const markup = '<img src=x onerror="alert(1)">';
    expect(message("en", "shell.labNetwork", { network: markup })).toBe(`Stellar ${markup} lab`);
    // A value that looks like a parameter is not expanded again.
    expect(message("en", "history.to", { address: "{cursor}", cursor: "SECRET" })).toBe("To {cursor}");
    // Missing, inherited and non-object parameters resolve to nothing.
    expect(message("en", "history.to")).toBe("To ");
    expect(message("en", "history.to", null)).toBe("To ");
    expect(message("en", "history.to", "address")).toBe("To ");
    expect(message("en", "history.to", Object.create({ address: "inherited" }))).toBe("To ");
    expect(message("en", "history.to", { address: 5n })).toBe("To 5");
  });
});

describe("coded errors", () => {
  it("carry a code, keep the English text and resolve in the active locale", () => {
    const error = new AppError("PAYMENT_PREFLIGHT_REJECTED", { reason: " (tx_failed)" });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("AppError");
    expect(error.code).toBe("PAYMENT_PREFLIGHT_REJECTED");
    expect(error.message).toBe("Horizon rejected this payment (tx_failed).");
    expect(displayMessage("en", error)).toBe(error.message);
    expect(displayMessage("ar", error)).toBe("رفض Horizon هذه الدفعة (tx_failed).");
    expect(() => new AppError("NOT_A_CODE")).toThrow("Unknown message key");
  });

  it("have a message in every locale for every code", () => {
    const codes = Object.keys(catalogues.en).filter((key) => key.startsWith("errors."));
    expect(codes.length).toBeGreaterThan(30);
    for (const key of codes) {
      expect(key).toMatch(/^errors\.[A-Z][A-Z0-9_]*$/);
      for (const locale of LOCALE_IDS) expect(catalogues[locale][key].trim()).not.toBe("");
    }
  });

  it("show catalogue text in the active locale and leave other text untouched", () => {
    expect(displayMessage("ar", messageRef("shell.addressCopied"))).toBe("تم نسخ العنوان.");
    expect(displayMessage("ar", "Connect Freighter first.")).toBe("اتصل بمحفظة Freighter أولاً.");
    expect(displayMessage("en", "Connect Freighter first.")).toBe("Connect Freighter first.");
    expect(displayMessage("ar", new Error("Transaction failed."))).toBe("فشلت المعاملة.");
    expect(displayMessage("ar", new Error("<b>external</b>"))).toBe("<b>external</b>");
    expect(displayMessage("ar", "op_underfunded")).toBe("op_underfunded");
    // A template with parameters is not mistaken for a finished sentence.
    expect(displayMessage("ar", "To {address}")).toBe("To {address}");
    // Objects that merely have a `key` are not message references.
    expect(displayMessage("ar", { key: "constructor" })).toBe("[object Object]");
    expect(displayMessage("ar", null)).toBe("");
  });
});

describe("locale in the page", () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.removeItem(LOCALE_KEY);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    localStorage.removeItem(LOCALE_KEY);
    applyLocale(document, "en");
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  const render = (...children) => act(() => root.render(createElement(LocaleProvider, null, ...children)));

  it("sets the root language and direction", () => {
    const { document: page } = new JSDOM("<!doctype html>").window;
    applyLocale(page, "ar-SA");
    expect([page.documentElement.lang, page.documentElement.dir]).toEqual(["ar", "rtl"]);
    applyLocale(page, "anything");
    expect([page.documentElement.lang, page.documentElement.dir]).toEqual(["en", "ltr"]);
  });

  it("starts in English whatever the browser language is", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "language");
    Object.defineProperty(globalThis.navigator, "language", { value: "ar-SA", configurable: true });
    try {
      await render(createElement(LanguageSwitch));
      expect(container.querySelector("select").value).toBe("en");
      expect(container.textContent).toContain("Language");
      expect(document.documentElement.lang).toBe("en");
      expect(document.documentElement.dir).toBe("ltr");
    } finally {
      if (original) Object.defineProperty(globalThis.navigator, "language", original);
      else delete globalThis.navigator.language;
    }
  });

  it("switches language from the selector, remembers it and turns the page right-to-left", async () => {
    await render(createElement(LanguageSwitch));
    const select = container.querySelector("select");
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ["en", "English"], ["ar", "العربية"],
    ]);
    await act(() => {
      select.value = "ar";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("اللغة");
    expect(localStorage.getItem(LOCALE_KEY)).toBe("ar");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
  });

  it("restores a stored choice and ignores a stored value that is not a locale", async () => {
    localStorage.setItem(LOCALE_KEY, "ar");
    await render(createElement(LanguageSwitch));
    expect(container.querySelector("select").value).toBe("ar");
    await act(() => root.unmount());
    root = createRoot(container);
    localStorage.setItem(LOCALE_KEY, '"><script>alert(1)</script>');
    await render(createElement(LanguageSwitch));
    expect(container.querySelector("select").value).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("renders interpolated values as text, never as markup", async () => {
    const markup = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    function Probe() {
      const { t, display } = useLocale();
      return createElement("p", null, t("history.to", { address: markup }), " | ", display(markup));
    }
    await render(
      createElement(Probe),
      createElement(LocalizedMessage, { id: "shell.labNetwork", params: { network: markup } }),
    );
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain(`To ${markup} | ${markup}`);
    expect(container.textContent).toContain(`Stellar ${markup} lab`);
  });

  it("labels tabs from the navigation catalogue outside English and keeps their ids", async () => {
    const tabs = ["Wallet", "Web auth", "Contract data"];
    const bar = () => createElement(TabBar, { tabs, activeTab: "Wallet", onChange() {} });
    const labels = () => [...container.querySelectorAll('[role="tab"]')].map((tab) => [tab.id, tab.textContent]);

    await render(bar());
    expect(labels()).toEqual([
      ["tab-wallet", "Wallet"], ["tab-web-auth", "Web auth"], ["tab-contract-data", "Contract data"],
    ]);

    await act(() => root.unmount());
    root = createRoot(container);
    localStorage.setItem(LOCALE_KEY, "ar");
    await render(bar());
    // "Contract data" has no catalogue entry yet and keeps its English name.
    expect(labels()).toEqual([
      ["tab-wallet", "المحفظة"], ["tab-web-auth", "مصادقة الويب"], ["tab-contract-data", "Contract data"],
    ]);
  });

  it("works without a provider, in English", async () => {
    await act(() => root.render(createElement(TabBar, { tabs: ["Wallet"], activeTab: "Wallet", onChange() {} })));
    expect(container.textContent).toBe("Wallet");
  });
});
