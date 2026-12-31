#!/usr/bin/env node
import { checkThemeContrast, THEMES } from "../src/themeTokens.js";

const failures = checkThemeContrast(THEMES);
if (failures.length > 0) {
  console.error("Theme contrast check failed:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`Theme contrast check passed for ${Object.keys(THEMES).join(", ")}.`);
