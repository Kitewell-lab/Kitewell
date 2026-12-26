import { useMemo, useState } from "react";
import {
  LOCKOUT_CONFIRMATION,
  MAX_SIGNERS,
  SIGNER_TYPES,
  accountModelFromHorizon,
  analyzeSignerConfig,
  applySignerEdits,
  assertPlanConfirmed,
  buildRecoveryPlan,
  hashSignerFromHash,
  hashSignerFromPreimage,
  planSignerOperations,
  preAuthSignerFromEnvelope,
  preAuthStatus,
  signerReserveDelta,
} from "./signerPlan";
import { applySignerPlanWithFreighter, setUpRecoveryWithFreighter } from "./freighter";
import { formatStroops } from "./accountReserve";

const TYPE_LABELS = {
  [SIGNER_TYPES.ed25519]: "public key",
  [SIGNER_TYPES.preAuthTx]: "pre-authorised tx",
  [SIGNER_TYPES.hashX]: "hash(x)",
};

const LEVELS = ["low", "medium", "high"];

function short(key) {
  return key ? `${key.slice(0, 6)}…${key.slice(-6)}` : "";
}

function draftFrom(model) {
  return {
    masterWeight: model.masterWeight,
    thresholds: { ...model.thresholds },
    weights: Object.fromEntries(model.signers.map((signer) => [signer.key, signer.weight])),
  };
}

function toInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

/**
 * Edit signers, master weight and thresholds as one planned change: the
 * result is analysed before signing, ordered into safe operations, and a
 * high-threshold lockout needs a typed confirmation. Also adds pre-authorised
 * transaction and hash(x) signers, and builds a pre-authorised recovery
 * envelope. Envelopes stay in this page's memory only.
 */
export default function SignerPlanPanel({
  publicKey,
  accountDetails,
  baseReserveInStroops = null,
  networkPassphrase,
  onToast,
  onApplied,
}) {
  const current = useMemo(() => {
    if (!accountDetails || !publicKey) return null;
    try {
      return accountModelFromHorizon({ ...accountDetails, id: accountDetails.id ?? publicKey });
    } catch {
      return null;
    }
  }, [accountDetails, publicKey]);

  const [draftState, setDraftState] = useState({ base: null, draft: null });
  // Reset the draft whenever a fresh account model arrives.
  const draft = draftState.base === current && draftState.draft ? draftState.draft : current ? draftFrom(current) : null;
  const setDraft = (update) =>
    setDraftState({ base: current, draft: typeof update === "function" ? update(draft) : update });

  const [addType, setAddType] = useState("ed25519");
  const [addValue, setAddValue] = useState("");
  const [addWeight, setAddWeight] = useState(1);
  const [confirmation, setConfirmation] = useState("");
  const [preAuths, setPreAuths] = useState({});
  const [checkXdr, setCheckXdr] = useState("");
  const [recovery, setRecovery] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const planned = useMemo(() => {
    if (!current || !draft) return null;
    try {
      const keys = new Set([...current.signers.map((s) => s.key), ...Object.keys(draft.weights)]);
      const { model, changes } = applySignerEdits(current, {
        masterWeight: draft.masterWeight,
        thresholds: draft.thresholds,
        signers: [...keys].map((key) => ({ key, weight: draft.weights[key] ?? 0 })),
      });
      return {
        model,
        changes,
        analysis: analyzeSignerConfig(model, { connectedKey: publicKey }),
        reserve: signerReserveDelta(changes, baseReserveInStroops),
        plan: changes.length ? planSignerOperations(current, changes) : null,
        error: null,
      };
    } catch (err) {
      return { error: err.message };
    }
  }, [current, draft, publicKey, baseReserveInStroops]);

  if (!publicKey) return <p className="muted">Connect Freighter to manage signers and thresholds.</p>;
  if (!current || !draft) return <p className="muted">Load the account to manage its signers.</p>;

  const run = async (label, fn) => {
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setBusy("");
    }
  };

  const setWeight = (key, weight) =>
    setDraft((d) => ({ ...d, weights: { ...d.weights, [key]: toInt(weight) } }));

  const rememberPreAuth = (info) => setPreAuths((map) => ({ ...map, [info.key]: info }));

  const addSigner = () => {
    setError("");
    try {
      let key;
      const value = addValue.trim();
      if (addType === "ed25519") key = value;
      else if (addType === "preauth") {
        const info = preAuthSignerFromEnvelope(value, networkPassphrase);
        rememberPreAuth(info);
        key = info.key;
      } else if (addType === "preimage") key = hashSignerFromPreimage(value, /^([0-9a-fA-F]{2})+$/.test(value) ? "hex" : "utf8").key;
      else key = hashSignerFromHash(value).key;
      if (key in draft.weights && draft.weights[key] > 0) throw new Error("That signer is already in the list.");
      applySignerEdits(current, { signers: [{ key, weight: toInt(addWeight) }] });
      setWeight(key, addWeight);
      setAddValue("");
    } catch (err) {
      setError(err.message);
    }
  };

  const rows = [
    ...current.signers.map((signer) => signer.key),
    ...Object.keys(draft.weights).filter((key) => !current.signers.some((s) => s.key === key)),
  ];
  const typeOf = (key) =>
    current.signers.find((s) => s.key === key)?.type ??
    planned?.model?.signers.find((s) => s.key === key)?.type ??
    (key.startsWith("T") ? SIGNER_TYPES.preAuthTx : key.startsWith("X") ? SIGNER_TYPES.hashX : SIGNER_TYPES.ed25519);
  const account = { accountId: current.accountId, sequence: String(accountDetails.sequence ?? "0") };
  const signerCount = planned?.model ? planned.model.signers.length : current.signers.length;

  return (
    <div className="form">
      <div className="metadata-grid">
        {LEVELS.map((level) => (
          <div key={level}>
            <span className="metadata-label">
              {level} threshold (now {current.thresholds[level]})
            </span>
            <input
              type="number"
              min="0"
              max="255"
              step="1"
              value={draft.thresholds[level]}
              onChange={(e) =>
                setDraft((d) => ({ ...d, thresholds: { ...d.thresholds, [level]: toInt(e.target.value) } }))
              }
            />
          </div>
        ))}
      </div>

      <span className="metadata-label">
        Signers · {signerCount} of {MAX_SIGNERS} besides the master key
      </span>
      <ul className="signer-list">
        <li className="signer-row">
          <span className="signer-address">
            {short(current.accountId)} · master key{current.accountId === publicKey ? " (you)" : ""}
          </span>
          <span className="signer-weight">
            <input
              type="number"
              min="0"
              max="255"
              step="1"
              value={draft.masterWeight}
              onChange={(e) => setDraft((d) => ({ ...d, masterWeight: toInt(e.target.value) }))}
            />
          </span>
        </li>
        {rows.map((key) => {
          const sponsor = current.signers.find((s) => s.key === key)?.sponsor;
          const type = typeOf(key);
          const pre = type === SIGNER_TYPES.preAuthTx ? preAuths[key] : null;
          const status = pre ? preAuthStatus(pre, account) : null;
          const weight = draft.weights[key] ?? 0;
          return (
            <li key={key} className="signer-row">
              <span className="signer-address" title={key}>
                {short(key)} · {TYPE_LABELS[type] ?? type}
                {key === publicKey ? " (you)" : ""}
                {sponsor ? ` · sponsored by ${short(sponsor)}` : ""}
                {!current.signers.some((s) => s.key === key) ? " · new" : ""}
                {weight === 0 ? " · will be removed" : ""}
                {type === SIGNER_TYPES.preAuthTx &&
                  (status ? ` · ${status.status}: ${status.message}` : " · envelope not loaded in this session")}
              </span>
              <span className="signer-weight">
                <input
                  type="number"
                  min="0"
                  max="255"
                  step="1"
                  value={weight}
                  onChange={(e) => setWeight(key, e.target.value)}
                />
              </span>
              <button className="btn btn--secondary btn--sm" type="button" onClick={() => setWeight(key, 0)}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>

      <div className="section__row">
        <select value={addType} onChange={(e) => setAddType(e.target.value)} aria-label="Signer type">
          <option value="ed25519">Public key (G…)</option>
          <option value="preauth">Pre-authorised tx (paste envelope)</option>
          <option value="preimage">hash(x) from preimage</option>
          <option value="hash">hash(x) from hash</option>
        </select>
        <input
          type="text"
          value={addValue}
          placeholder={
            addType === "ed25519"
              ? "G…"
              : addType === "preauth"
                ? "Transaction envelope XDR"
                : addType === "preimage"
                  ? "Preimage (hex or text, up to 64 bytes)"
                  : "SHA-256 hash (64 hex) or X…"
          }
          onChange={(e) => setAddValue(e.target.value)}
        />
        <input
          type="number"
          min="1"
          max="255"
          step="1"
          value={addWeight}
          aria-label="Weight"
          onChange={(e) => setAddWeight(e.target.value)}
        />
        <button className="btn btn--primary" type="button" disabled={!addValue.trim()} onClick={addSigner}>
          Add
        </button>
      </div>

      {planned?.error && <p className="error">{planned.error}</p>}

      {planned?.analysis && (
        <div className="info-box">
          <span className="eyebrow">After this change</span>
          <ul className="signature-list">
            {LEVELS.map((level) => {
              const row = planned.analysis.levels[level];
              return (
                <li key={level}>
                  <strong>{level}</strong> (needs {row.needed}):{" "}
                  {row.reachable ? "reachable" : row.preAuthOnly ? "only by a pre-authorised tx" : "unreachable"}
                  {row.permanentlyUnusable && " — permanently unusable"}
                  {row.reachable && ` · your key alone: ${row.connectedAlone ? "yes" : "no"}`}
                  {row.combinations.length > 0 &&
                    ` · e.g. ${row.combinations
                      .slice(0, 3)
                      .map((combo) => combo.map(short).join(" + "))
                      .join("; ")}`}
                </li>
              );
            })}
          </ul>
          {planned.analysis.warnings.map((warning) => (
            <p key={warning} className="muted">
              ⚠ {warning}
            </p>
          ))}
          <p className="muted">
            Reserve: {planned.reserve.added} signer(s) added, {planned.reserve.removed} removed
            {planned.reserve.removedSponsored ? ` (${planned.reserve.removedSponsored} sponsored by others)` : ""}
            {planned.reserve.reserveDeltaStroops !== null &&
              ` · ${BigInt(planned.reserve.reserveDeltaStroops) < 0n ? "frees" : "locks"} ${formatStroops(
                (BigInt(planned.reserve.reserveDeltaStroops) < 0n
                  ? -BigInt(planned.reserve.reserveDeltaStroops)
                  : BigInt(planned.reserve.reserveDeltaStroops)
                ).toString()
              )} XLM`}
          </p>
        </div>
      )}

      {planned?.plan && (
        <div className="info-box">
          <span className="eyebrow">
            Operations, in order{planned.plan.transactions.length > 1 ? ` · ${planned.plan.transactions.length} transactions` : ""}
          </span>
          <ol>
            {planned.plan.steps.map((step, index) => (
              <li key={index}>{step.label}</li>
            ))}
          </ol>
        </div>
      )}

      {planned?.analysis?.locksOutHigh && planned.changes.length > 0 && (
        <div className="warning-box">
          <span className="eyebrow">Lockout</span>
          <p className="muted">
            This makes the high threshold unreachable: signers, thresholds and the master key could never be changed
            again. Type {LOCKOUT_CONFIRMATION} to allow it.
          </p>
          <input type="text" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
        </div>
      )}

      {error && <p className="error">{error}</p>}

      <div className="section__row">
        <button
          className="btn btn--primary"
          type="button"
          disabled={!planned?.plan || Boolean(busy)}
          onClick={() =>
            run("apply", async () => {
              assertPlanConfirmed(planned.analysis, confirmation);
              await applySignerPlanWithFreighter(publicKey, planned.plan.transactions);
              onToast?.("Signer change submitted.");
              setConfirmation("");
              onApplied?.();
            })
          }
        >
          {busy === "apply" ? "Signing in Freighter…" : "Sign and submit change"}
        </button>
        <button
          className="btn btn--secondary"
          type="button"
          disabled={!planned?.plan || Boolean(busy)}
          onClick={() => setDraft(draftFrom(current))}
        >
          Reset
        </button>
      </div>

      <div className="info-box">
        <span className="eyebrow">Recovery</span>
        <p className="muted">
          Pre-authorise a transaction that restores the current on-chain signers and thresholds, added in the same
          change as the edits above. Keep the exported envelope safe: any other transaction from this account after
          the set-up makes it unusable.
        </p>
        <div className="section__row">
          <button
            className="btn btn--secondary"
            type="button"
            disabled={!planned?.model || Boolean(busy)}
            onClick={() =>
              run("recovery", async () => {
                assertPlanConfirmed(planned.analysis, confirmation);
                setRecovery(
                  buildRecoveryPlan({
                    current,
                    sequence: account.sequence,
                    planned: planned.model,
                    knownGood: current,
                    networkPassphrase,
                  })
                );
              })
            }
          >
            Build recovery
          </button>
        </div>
        {recovery && (
          <>
            <p className="muted">
              Recovery envelope (sequence {recovery.recoverySequence}, pre-auth weight {recovery.preAuthWeight}):
            </p>
            <textarea className="input" rows={4} readOnly value={recovery.recoveryXdr} />
            <div className="section__row">
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => {
                  const blob = new Blob([recovery.recoveryXdr], { type: "text/plain" });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = `recovery-${current.accountId.slice(0, 8)}-${recovery.recoverySequence}.xdr.txt`;
                  link.click();
                  URL.revokeObjectURL(url);
                }}
              >
                Download envelope
              </button>
              <button
                className="btn btn--primary"
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  run("setup", async () => {
                    await setUpRecoveryWithFreighter(publicKey, recovery);
                    rememberPreAuth(preAuthSignerFromEnvelope(recovery.recoveryXdr, networkPassphrase));
                    onToast?.("Recovery set up. Keep the envelope safe.");
                    onApplied?.();
                  })
                }
              >
                {busy === "setup" ? "Signing in Freighter…" : "Sign and submit set-up"}
              </button>
            </div>
          </>
        )}
        <div className="section__row">
          <input
            type="text"
            value={checkXdr}
            placeholder="Paste a pre-authorised envelope to check it"
            onChange={(e) => setCheckXdr(e.target.value)}
          />
          <button
            className="btn btn--secondary"
            type="button"
            disabled={!checkXdr.trim()}
            onClick={() => {
              setError("");
              try {
                const info = preAuthSignerFromEnvelope(checkXdr, networkPassphrase);
                rememberPreAuth(info);
                const listed = current.signers.some((s) => s.key === info.key);
                onToast?.(
                  `${listed ? "Signer found" : "Not a signer on this account"} · ${preAuthStatus(info, account).message}`,
                  listed ? "success" : "info"
                );
                setCheckXdr("");
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            Check
          </button>
        </div>
      </div>
    </div>
  );
}
