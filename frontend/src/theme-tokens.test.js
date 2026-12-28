import { describe, expect, it } from "vitest";
import { THEMES, checkThemeContrast, contrastRatio, parseColor } from "./themeTokens";

describe("theme contrast tokens", () => {
  it("passes AA contrast for every theme", () => {
    expect(checkThemeContrast(THEMES)).toEqual([]);
  });

  it("parses hex and rgba colors and computes WCAG ratios", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseColor("#070a10")).toEqual([7, 10, 16, 1]);
    expect(parseColor("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5]);
    expect(parseColor("not-a-color")).toBeNull();
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("bad", "#fff")).toBe(0);
  });
});
