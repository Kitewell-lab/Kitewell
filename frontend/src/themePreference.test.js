import { describe, expect, it } from "vitest";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  resolveTheme,
  writeStoredTheme,
} from "./themePreference";

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
    entries: () => Object.fromEntries(data),
  };
}

describe("theme preference", () => {
  it("reads valid stored themes and falls back for unknown or broken storage", () => {
    expect(readStoredTheme(fakeStorage({ [THEME_STORAGE_KEY]: "light" }))).toBe("light");
    expect(readStoredTheme(fakeStorage({ [THEME_STORAGE_KEY]: "neon" }))).toBe("system");
    expect(readStoredTheme({ getItem() { throw new Error("blocked"); } })).toBe("system");
  });

  it("writes manual themes and clears system", () => {
    const storage = fakeStorage();
    writeStoredTheme("dark", storage);
    expect(storage.entries()).toEqual({ [THEME_STORAGE_KEY]: "dark" });
    writeStoredTheme("system", storage);
    expect(storage.entries()).toEqual({});
    writeStoredTheme("invalid", storage);
    expect(storage.entries()).toEqual({});
  });

  it("resolves explicit and system themes", () => {
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
    expect(resolveTheme("high-contrast")).toBe("high-contrast");
    expect(resolveTheme("system", { prefersDark: true })).toBe("dark");
    expect(resolveTheme("system", { prefersDark: false })).toBe("light");
    expect(resolveTheme("system", { prefersContrast: true })).toBe("high-contrast");
  });

  it("applies a resolved theme to the document root", () => {
    const attributes = {};
    const doc = {
      documentElement: {
        setAttribute: (name, value) => {
          attributes[name] = value;
        },
      },
    };
    expect(applyTheme("high-contrast", doc)).toBe("high-contrast");
    expect(attributes["data-theme"]).toBe("high-contrast");
    expect(applyTheme("light", null)).toBeNull();
  });
});
