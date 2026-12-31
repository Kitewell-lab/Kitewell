#!/usr/bin/env node

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// One exact published version: name@major.minor.patch, with no range or tag.
const EXACT_PACKAGE = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// Returns the exact name@version strings the npm license check may skip.
function exceptionPackages(policy) {
  const entries = policy?.npmExceptions ?? [];
  if (!Array.isArray(entries)) throw new Error('npmExceptions must be an array');
  const seen = new Set();
  for (const entry of entries) {
    const name = entry?.package;
    if (!nonEmpty(name) || !EXACT_PACKAGE.test(name)) {
      throw new Error(`license exception must name one exact name@version, got ${JSON.stringify(name)}`);
    }
    if (seen.has(name)) throw new Error(`duplicate license exception for ${name}`);
    if (!nonEmpty(entry.license)) throw new Error(`license exception for ${name} must state the license`);
    if (!nonEmpty(entry.reason)) throw new Error(`license exception for ${name} must give a reason`);
    if (!nonEmpty(entry.reviewed) || !DATE.test(entry.reviewed)) {
      throw new Error(`license exception for ${name} must have a reviewed date (YYYY-MM-DD)`);
    }
    seen.add(name);
  }
  return [...seen];
}

export { exceptionPackages };

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const file = process.argv[2];
    if (!file) throw new Error('usage: license-exceptions.mjs <license-policy.json>');
    const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
    process.stdout.write(exceptionPackages(policy).join(';'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
