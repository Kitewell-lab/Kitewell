// @vitest-environment jsdom
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LocaleProvider } from "./i18n/LocaleProvider.jsx";
import { useLocale } from "./i18n/localeContext.js";
import { describe, expect, it } from "vitest";
import { inspectMessageSources } from "./i18n/sourceUsage.js";
import { TABS, tabSlug } from "./tabRouting.js";
import { catalogues } from "./i18n/messages.js";
import {
  AppError, applyLocale, displayMessage, formatAmount, localizedCount, message, messageRef,
} from "./i18n/core.js";

// Tickers, labels for external products, and punctuation-only formats remain identical.
const localeInvariant = new Set([
  "ui.codeISSUERCODEISSUER", "ui.codeValue2", "ui.explanation", "ui.freighter",
  "ui.github", "ui.horizon", "ui.key", "ui.lastledger", "ui.percentage",
  "ui.sequence", "ui.transactionexplanation", "ui.usdc", "ui.value1",
  "ui.value1CallerValue3", "ui.value1Value2Value3", "ui.xlm",
]);

describe("Kitewell message catalogues", () => {
  it("only uses known keys and rejects raw toast and error messages", () => {
    const root = resolve("src");
    const keys = new Set(Object.keys(catalogues.en));
    const pluralCategories = ["zero", "one", "two", "few", "many", "other"];
    const dynamicKeys = new Set([
      ...TABS.map((tab) => `navigation.${tabSlug(tab)}`),
      ...pluralCategories.map((category) => `shell.relativeLedger_${category}`),
    ]);
    expect(inspectMessageSources(root, keys, dynamicKeys)).toEqual({ problems: [], unused: [] });
  });

  it("has a translation and the same named parameters in each locale", () => {
    expect(Object.keys(catalogues.ar).sort()).toEqual(Object.keys(catalogues.en).sort());
    for (const [key, source] of Object.entries(catalogues.en)) {
      if (!localeInvariant.has(key)) expect(catalogues.ar[key], key).not.toBe(source);
      expect(catalogues.ar[key].trim(), key).not.toBe("");
      const parameters = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      const english = key.endsWith("_one") || key.endsWith("_two") ? [] : parameters(source);
      expect(parameters(catalogues.ar[key]), key).toEqual(english);
    }
  });

  it("formats the active text, plurals and high-precision decimals", () => {
    expect(message("en", "shell.labNetwork", { network: "Testnet" })).toBe("Stellar Testnet lab");
    expect(message("ar", "shell.labNetwork", { network: "Testnet" })).toBe("مختبر ستيلر Testnet");
    expect(localizedCount("ar", "shell.relativeLedger", 2)).toBe("دفتران");
    expect(localizedCount("en", "shell.relativeLedger", 7)).toBe("7 ledgers");
    expect(formatAmount("-2000000000000000000000.0000001", "en"))
      .toBe("-2,000,000,000,000,000,000,000.0000001");
    expect(formatAmount("0.0000000", "ar")).toMatch(/0[.,]0000000/);
  });

  it("uses a code instead of error text and leaves external text unmodified", () => {
    const error = new AppError("PAYMENT_PREFLIGHT_REJECTED", { reason: " (tx_failed)" });
    expect(error.message).toBe("Horizon rejected this payment (tx_failed).");
    expect(displayMessage("ar", error)).toBe("رفض Horizon هذه الدفعة (tx_failed).");
    expect(displayMessage("ar", messageRef("shell.addressCopied"))).toBe("تم نسخ العنوان.");
    expect(displayMessage("ar", new Error("<external>"))).toBe("<external>");
  });

  it("updates a mounted message, remembers the locale, and switches direction", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    localStorage.setItem("kitewell.locale", "en");
    function TestLanguageSwitch() {
      const { t, setLocale } = useLocale();
      return createElement("button", { onClick: () => setLocale("ar") }, t("shell.language"));
    }
    try {
      await act(() => root.render(createElement(LocaleProvider, null, createElement(TestLanguageSwitch))));
      expect(container.textContent).toBe("Language");
      await act(() => container.querySelector("button").click());
      expect(container.textContent).toBe("اللغة");
      expect(localStorage.getItem("kitewell.locale")).toBe("ar");
      expect(document.documentElement.lang).toBe("ar");
      expect(document.documentElement.dir).toBe("rtl");
    } finally {
      await act(() => root.unmount());
      container.remove();
      localStorage.removeItem("kitewell.locale");
      applyLocale(document, "en");
      delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    }
  });

  it("switches the root language and text direction", () => {
    const { document } = new JSDOM("<!doctype html>").window;
    applyLocale(document, "ar-SA");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    applyLocale(document, "en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });
});
