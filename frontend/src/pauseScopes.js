/** Pause scope bits mirrored from the Kitewell contract. */
export const SCOPE_REGISTER = 1;
export const SCOPE_RENAME = 2;
export const SCOPE_UNREGISTER = 4;
export const SCOPE_ALL = 8;

/**
 * Decode a `pause_state()` simulation result into a plain object.
 *
 * `scValToNative` may yield a map or an object with snake_case fields.
 * Missing values mean nothing is paused.
 */
export function decodePauseState(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const read = (snake, camel) => Number(source[snake] ?? source[camel] ?? 0) || 0;
  return {
    scopes: read("scopes", "scopes"),
    untilRegister: read("until_register", "untilRegister"),
    untilRename: read("until_rename", "untilRename"),
    untilUnregister: read("until_unregister", "untilUnregister"),
    untilAll: read("until_all", "untilAll"),
  };
}

function untilFor(state, scope) {
  if (scope === SCOPE_REGISTER) return state.untilRegister;
  if (scope === SCOPE_RENAME) return state.untilRename;
  if (scope === SCOPE_UNREGISTER) return state.untilUnregister;
  return state.untilAll;
}

function bitActive(state, scope, ledger) {
  if ((state.scopes & scope) === 0) return false;
  const until = untilFor(state, scope);
  if (!until) return true;
  if (ledger == null) return true;
  return ledger < until;
}

/** Whether a builder action is blocked by its scope or the global scope. */
export function isActionPaused(rawState, action, ledger = null) {
  const state = decodePauseState(rawState);
  const scope =
    action === "rename"
      ? SCOPE_RENAME
      : action === "unregister"
        ? SCOPE_UNREGISTER
        : SCOPE_REGISTER;
  return bitActive(state, scope, ledger) || bitActive(state, SCOPE_ALL, ledger);
}

/** Per-button disabled flags for the Lab register / rename / unregister actions. */
export function pauseButtonState(rawState, ledger = null) {
  return {
    register: isActionPaused(rawState, "register", ledger),
    rename: isActionPaused(rawState, "rename", ledger),
    unregister: isActionPaused(rawState, "unregister", ledger),
  };
}

/** Human-readable lines for the actions that are currently paused. */
export function describePausedActions(rawState, ledger = null) {
  const state = decodePauseState(rawState);
  const lines = [];
  const labels = [
    ["register", SCOPE_REGISTER, state.untilRegister],
    ["rename", SCOPE_RENAME, state.untilRename],
    ["unregister", SCOPE_UNREGISTER, state.untilUnregister],
  ];
  if (bitActive(state, SCOPE_ALL, ledger)) {
    lines.push(
      state.untilAll
        ? `All builder writes are paused until ledger ${state.untilAll}.`
        : "All builder writes are paused."
    );
  }
  for (const [label, scope, until] of labels) {
    if (!bitActive(state, scope, ledger)) continue;
    lines.push(
      until
        ? `${label} is paused until ledger ${until}.`
        : `${label} is paused.`
    );
  }
  return lines;
}
