export const THEME_STORAGE_KEY = "kitewell.theme";
export const THEME_OPTIONS = Object.freeze([
  { value: "system", label: "System default" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "high-contrast", label: "High contrast" },
]);
const VALID_THEMES = new Set(["system", "light", "dark", "high-contrast"]);

/** Read the stored theme; unknown values fall back to system. */
export function readStoredTheme(storage) {
  try {
    const stored = storage?.getItem?.(THEME_STORAGE_KEY);
    return VALID_THEMES.has(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

/** Store or clear the manual theme preference. */
export function writeStoredTheme(theme, storage) {
  try {
    if (!VALID_THEMES.has(theme) || theme === "system") {
      storage?.removeItem?.(THEME_STORAGE_KEY);
    } else {
      storage?.setItem?.(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Storage can be disabled; the in-memory choice still applies.
  }
}

/** Resolve a theme name to the concrete data-theme value. */
export function resolveTheme(theme, {
  prefersDark = false,
  prefersContrast = false,
} = {}) {
  if (theme === "light" || theme === "dark" || theme === "high-contrast") return theme;
  if (prefersContrast) return "high-contrast";
  return prefersDark ? "dark" : "light";
}

/** Apply the concrete theme to the document root. */
export function applyTheme(theme, doc = globalThis.document) {
  if (!doc?.documentElement) return null;
  const resolved = resolveTheme(theme, {
    prefersDark: Boolean(globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.matches),
    prefersContrast: Boolean(globalThis.matchMedia?.("(prefers-contrast: more)")?.matches),
  });
  doc.documentElement.setAttribute("data-theme", resolved);
  return resolved;
}
