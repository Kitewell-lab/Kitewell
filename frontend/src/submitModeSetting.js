import { persistentStore } from "./persistentStore.js";

/**
 * Persisted toggle for routing signed transaction submissions through the
 * backend's idempotent `POST /api/transactions` endpoint.
 *
 * Off by default so direct Horizon / Soroban RPC submission stays unchanged
 * until explicitly enabled in settings.
 */

export const BACKEND_SUBMIT_STORAGE_KEY = "kitewell.backendSubmit";

/**
 * Read the saved backend submission preference. Defaults to `false`.
 *
 * @returns {boolean}
 */
export function loadBackendSubmitSetting() {
  try {
    return persistentStore.snapshot("backendSubmit") === true;
  } catch {
    return false;
  }
}

/**
 * Persist the backend submission preference.
 *
 * @param {boolean} enabled
 * @returns {boolean}
 */
export function saveBackendSubmitSetting(enabled) {
  const normalized = Boolean(enabled);
  persistentStore.writeSetting("backendSubmit", normalized);
  return normalized;
}

/**
 * Whether signed transactions should be submitted through the backend route.
 *
 * @returns {boolean}
 */
export function isBackendSubmitEnabled() {
  return loadBackendSubmitSetting();
}
