/**
 * Theme palette tokens and WCAG contrast helpers for the Lab UI.
 *
 * `frontend/src/App.css` applies the same values as CSS custom properties.
 * The contrast check script and tests read this module so a palette change is
 * checked against AA thresholds before it ships.
 */

export const THEMES = Object.freeze({
  dark: Object.freeze({
    ink: "#070a10",
    ink2: "#0d121c",
    panel: "#141b28",
    panel2: "#1a2333",
    line: "rgba(245, 197, 66, 0.14)",
    lineStrong: "rgba(245, 197, 66, 0.50)",
    sun: "#f5c542",
    sunDeep: "#e8a317",
    ember: "#ff8a3d",
    text: "#f4efe4",
    muted: "#8b93a7",
    success: "#3ecf8e",
    error: "#ff6b6b",
    info: "#5b9fd4",
  }),
  light: Object.freeze({
    ink: "#f6f7f9",
    ink2: "#eef1f5",
    panel: "#ffffff",
    panel2: "#f2f4f8",
    line: "rgba(15, 23, 42, 0.16)",
    lineStrong: "rgba(15, 23, 42, 0.50)",
    sun: "#0b57d0",
    sunDeep: "#084298",
    ember: "#b45309",
    text: "#111827",
    muted: "#4b5563",
    success: "#047857",
    error: "#b91c1c",
    info: "#0369a1",
  }),
  "high-contrast": Object.freeze({
    ink: "#000000",
    ink2: "#000000",
    panel: "#000000",
    panel2: "#000000",
    line: "rgba(255, 255, 255, 0.8)",
    lineStrong: "#ffffff",
    sun: "#ffff00",
    sunDeep: "#ffff00",
    ember: "#ffff00",
    text: "#ffffff",
    muted: "#e6e6e6",
    success: "#00ff00",
    error: "#ff8080",
    info: "#66ccff",
  }),
});

/** Parse #rgb/#rrggbb or rgba()/rgb() into [r, g, b, a]. */
export function parseColor(color) {
  if (typeof color !== "string") return null;
  const text = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const value = hex[1];
    if (value.length === 3) {
      return [
        parseInt(value[0] + value[0], 16),
        parseInt(value[1] + value[1], 16),
        parseInt(value[2] + value[2], 16),
        1,
      ];
    }
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
      1,
    ];
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(text);
  if (!rgba) return null;
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
}

function composite(foreground, background) {
  const alpha = foreground[3];
  return [
    foreground[0] * alpha + background[0] * (1 - alpha),
    foreground[1] * alpha + background[1] * (1 - alpha),
    foreground[2] * alpha + background[2] * (1 - alpha),
    1,
  ];
}

function luminance(color) {
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
}

/** WCAG contrast ratio between two colours, compositing alpha over the background. */
export function contrastRatio(foregroundColor, backgroundColor) {
  const foreground = parseColor(foregroundColor);
  const background = parseColor(backgroundColor);
  if (!foreground || !background) return 0;
  const opaqueBackground = composite(background, [255, 255, 255, 1]);
  const effectiveForeground = composite(foreground, opaqueBackground);
  const light = Math.max(luminance(effectiveForeground), luminance(opaqueBackground));
  const dark = Math.min(luminance(effectiveForeground), luminance(opaqueBackground));
  return (light + 0.05) / (dark + 0.05);
}

const BODY_PAIRS = [
  ["text", "ink"],
  ["text", "panel"],
  ["text", "ink2"],
  ["muted", "ink"],
  ["muted", "panel"],
  ["muted", "panel2"],
  ["sun", "panel"],
  ["success", "panel"],
  ["error", "panel"],
  ["info", "panel"],
];

const UI_PAIRS = [
  ["lineStrong", "panel"],
  ["sun", "ink"],
  ["ember", "ink"],
];

/** Return every contrast failure for every theme. */
export function checkThemeContrast(themes = THEMES) {
  const failures = [];
  for (const [name, tokens] of Object.entries(themes)) {
    for (const [foreground, background] of BODY_PAIRS) {
      const ratio = contrastRatio(tokens[foreground], tokens[background]);
      if (ratio < 4.5) {
        failures.push(
          `${name}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1 (needs 4.5:1)`
        );
      }
    }
    for (const [foreground, background] of UI_PAIRS) {
      const ratio = contrastRatio(tokens[foreground], tokens[background]);
      if (ratio < 3) {
        failures.push(
          `${name}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1 (needs 3:1)`
        );
      }
    }
  }
  return failures;
}
