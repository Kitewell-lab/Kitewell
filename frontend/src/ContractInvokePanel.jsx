import { useMemo, useState } from "react";
import * as StellarSdk from "@stellar/stellar-sdk";
import { getRpcServerFor } from "./networkContext.js";
import { signTransactionWithWallet } from "./walletAdapter.js";
import { restoreContractWithFreighter } from "./freighter.js";
import { buildTransactionExplorerUrl } from "./explorerLink.js";
import { formatSimulationFee } from "./simulationFees.js";
import {
  defaultFormValueForType,
  defaultFormValuesForFunction,
  formatTypeLabel,
  invokeSpecFunction,
  loadContractSpecById,
  simulateSpecFunction,
} from "./contractSpecInvoke.js";

function SpecField({ id, label, schema, value, onChange, publicKey }) {
  const typeLabel = formatTypeLabel(schema);

  if (schema.kind === "void") {
    return (
      <div className="muted">
        {label} (<code>void</code>)
      </div>
    );
  }

  if (schema.kind === "bool") {
    return (
      <label className="label" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
        />{" "}
        {label} (<code>bool</code>)
      </label>
    );
  }

  if (schema.kind === "int") {
    return (
      <div>
        <label className="label" htmlFor={id}>
          {label} (<code>{schema.intType}</code>)
        </label>
        <input
          id={id}
          className="input"
          type="text"
          inputMode="numeric"
          placeholder={schema.signed ? "Whole integer (may be negative)" : "Non-negative integer"}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    );
  }

  if (schema.kind === "string" || schema.kind === "symbol") {
    return (
      <div>
        <label className="label" htmlFor={id}>
          {label} (<code>{schema.kind}</code>)
        </label>
        <input
          id={id}
          className="input"
          type="text"
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    );
  }

  if (schema.kind === "bytes" || schema.kind === "bytesN") {
    return (
      <div>
        <label className="label" htmlFor={id}>
          {label} (<code>{typeLabel}</code>)
        </label>
        <input
          id={id}
          className="input"
          type="text"
          placeholder={
            schema.kind === "bytesN"
              ? `Hex (${schema.length} bytes / ${schema.length * 2} hex chars)`
              : "Hex bytes (optional 0x prefix)"
          }
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    );
  }

  if (schema.kind === "address" || schema.kind === "muxedAddress") {
    return (
      <div>
        <label className="label" htmlFor={id}>
          {label} (<code>{typeLabel}</code>)
        </label>
        <div className="section__row">
          <input
            id={id}
            className="input"
            type="text"
            placeholder={schema.kind === "muxedAddress" ? "G…, M… or C…" : "G… or C…"}
            value={value ?? ""}
            onChange={(event) => onChange(event.target.value)}
          />
          {publicKey && (
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              onClick={() => onChange(publicKey)}
            >
              Use connected
            </button>
          )}
        </div>
      </div>
    );
  }

  if (schema.kind === "option") {
    const current = value && typeof value === "object"
      ? value
      : { present: false, value: defaultFormValueForType(schema.valueType) };
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{typeLabel}</code>)
        </legend>
        <label className="label" htmlFor={`${id}-present`}>
          <input
            id={`${id}-present`}
            type="checkbox"
            checked={Boolean(current.present)}
            onChange={(event) =>
              onChange({
                present: event.target.checked,
                value:
                  current.value !== undefined
                    ? current.value
                    : defaultFormValueForType(schema.valueType),
              })
            }
          />{" "}
          Provide value (<code>Some</code>)
        </label>
        {current.present && (
          <SpecField
            id={`${id}-inner`}
            label={`${label} value`}
            schema={schema.valueType}
            value={current.value}
            onChange={(next) => onChange({ present: true, value: next })}
            publicKey={publicKey}
          />
        )}
      </fieldset>
    );
  }

  if (schema.kind === "vec") {
    const items = Array.isArray(value) ? value : [];
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{typeLabel}</code>)
        </legend>
        {items.map((item, index) => (
          <div key={`${id}-${index}`} className="section__row">
            <SpecField
              id={`${id}-${index}`}
              label={`${label}[${index}]`}
              schema={schema.elementType}
              value={item}
              onChange={(next) =>
                onChange(items.map((entry, idx) => (idx === index ? next : entry)))
              }
              publicKey={publicKey}
            />
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              onClick={() => onChange(items.filter((_, idx) => idx !== index))}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          onClick={() => onChange([...items, defaultFormValueForType(schema.elementType)])}
        >
          Add {label} item
        </button>
      </fieldset>
    );
  }

  if (schema.kind === "map") {
    const entries = Array.isArray(value) ? value : [];
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{typeLabel}</code>)
        </legend>
        {entries.map((entry, index) => (
          <div key={`${id}-entry-${index}`} className="info-box">
            <SpecField
              id={`${id}-k-${index}`}
              label={`${label}[${index}] key`}
              schema={schema.keyType}
              value={entry?.key}
              onChange={(next) =>
                onChange(
                  entries.map((row, idx) => (idx === index ? { ...row, key: next } : row))
                )
              }
              publicKey={publicKey}
            />
            <SpecField
              id={`${id}-v-${index}`}
              label={`${label}[${index}] value`}
              schema={schema.valueType}
              value={entry?.value}
              onChange={(next) =>
                onChange(
                  entries.map((row, idx) => (idx === index ? { ...row, value: next } : row))
                )
              }
              publicKey={publicKey}
            />
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              onClick={() => onChange(entries.filter((_, idx) => idx !== index))}
            >
              Remove entry
            </button>
          </div>
        ))}
        <button
          className="btn btn--secondary btn--sm"
          type="button"
          onClick={() =>
            onChange([
              ...entries,
              {
                key: defaultFormValueForType(schema.keyType),
                value: defaultFormValueForType(schema.valueType),
              },
            ])
          }
        >
          Add {label} entry
        </button>
      </fieldset>
    );
  }

  if (schema.kind === "tuple" || schema.kind === "tupleStruct") {
    const types =
      schema.kind === "tuple"
        ? schema.valueTypes
        : schema.fields.map((field) => field.type);
    const items = Array.isArray(value) ? value : types.map((t) => defaultFormValueForType(t));
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{typeLabel}</code>)
        </legend>
        {types.map((itemType, index) => (
          <SpecField
            key={`${id}-t-${index}`}
            id={`${id}-t-${index}`}
            label={`${label}[${index}]`}
            schema={itemType}
            value={items[index]}
            onChange={(next) => {
              const copy = [...items];
              copy[index] = next;
              onChange(copy);
            }}
            publicKey={publicKey}
          />
        ))}
      </fieldset>
    );
  }

  if (schema.kind === "struct") {
    const obj = value && typeof value === "object" ? value : {};
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{schema.name}</code>)
        </legend>
        {schema.fields.map((field) => (
          <SpecField
            key={`${id}-${field.name}`}
            id={`${id}-${field.name}`}
            label={field.name}
            schema={field.type}
            value={obj[field.name]}
            onChange={(next) => onChange({ ...obj, [field.name]: next })}
            publicKey={publicKey}
          />
        ))}
      </fieldset>
    );
  }

  if (schema.kind === "enum") {
    return (
      <div>
        <label className="label" htmlFor={id}>
          {label} (<code>{schema.name}</code>)
        </label>
        <select
          id={id}
          className="input"
          value={String(value ?? "")}
          onChange={(event) => onChange(event.target.value)}
        >
          {schema.cases.map((item) => (
            <option key={item.name} value={String(item.value)}>
              {item.name} ({item.value})
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (schema.kind === "union") {
    const current = value && typeof value === "object"
      ? value
      : defaultFormValueForType(schema);
    const activeCase = schema.cases.find((item) => item.name === current.tag) || schema.cases[0];
    return (
      <fieldset className="info-box">
        <legend>
          {label} (<code>{schema.name}</code>)
        </legend>
        <label className="label" htmlFor={`${id}-variant`}>
          {label} variant
        </label>
        <select
          id={`${id}-variant`}
          className="input"
          value={activeCase?.name ?? ""}
          onChange={(event) => {
            const nextCase = schema.cases.find((item) => item.name === event.target.value);
            onChange({
              tag: nextCase?.name ?? "",
              values:
                nextCase?.kind === "tuple"
                  ? nextCase.types.map((t) => defaultFormValueForType(t))
                  : [],
            });
          }}
        >
          {schema.cases.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </select>
        {activeCase?.kind === "tuple" &&
          activeCase.types.map((itemType, index) => (
            <SpecField
              key={`${id}-u-${index}`}
              id={`${id}-u-${index}`}
              label={`${activeCase.name}[${index}]`}
              schema={itemType}
              value={current.values?.[index]}
              onChange={(next) => {
                const copy = [...(current.values || [])];
                copy[index] = next;
                onChange({ tag: activeCase.name, values: copy });
              }}
              publicKey={publicKey}
            />
          ))}
      </fieldset>
    );
  }

  // Raw ScVal XDR fallback (recursive types, max depth, or Val)
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label} (<code>{typeLabel}</code>)
      </label>
      <input
        id={id}
        className="input"
        type="text"
        placeholder="Base64 ScVal XDR"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
      />
      {schema.reason === "recursive" && (
        <p className="muted">Recursive type detected — enter raw base64 ScVal XDR.</p>
      )}
      {schema.reason === "max_depth" && (
        <p className="muted">Deeply nested type — enter raw base64 ScVal XDR.</p>
      )}
    </div>
  );
}

export default function ContractInvokePanel({
  initialContractId = "",
  publicKey = null,
  networkId = "TESTNET",
  networkContext,
  walletName = "Freighter",
  onToast,
  rpcServer = null,
  signer = null,
}) {
  const [contractId, setContractId] = useState(initialContractId);
  const [loaded, setLoaded] = useState(null);
  const [loadBusy, setLoadBusy] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [restoreStatus, setRestoreStatus] = useState("");

  const [selectedFnName, setSelectedFnName] = useState("");
  const [formValues, setFormValues] = useState({});
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState(null);
  const [simKey, setSimKey] = useState("");
  const [callError, setCallError] = useState("");

  const [invokeBusy, setInvokeBusy] = useState(false);
  const [invokeResult, setInvokeResult] = useState(null);
  const [history, setHistory] = useState([]);

  const validContractId = StellarSdk.StrKey.isValidContract(contractId.trim());
  const selectedFn = useMemo(
    () => loaded?.functions?.find((fn) => fn.name === selectedFnName) ?? null,
    [loaded, selectedFnName]
  );

  const currentFormKey = `${loaded?.contractId || ""}|${selectedFnName}|${JSON.stringify(formValues)}`;
  const simulationCurrent = Boolean(simResult && simKey === currentFormKey);

  function getRpc() {
    return rpcServer || getRpcServerFor(networkContext);
  }

  async function handleLoadSpec(event) {
    event?.preventDefault?.();
    if (!validContractId) {
      setLoadError({ message: "Enter a valid Soroban contract ID (C…).", archived: false });
      return;
    }
    setLoadBusy(true);
    setLoadError(null);
    setRestoreStatus("");
    setSimResult(null);
    setInvokeResult(null);
    setCallError("");
    try {
      const result = await loadContractSpecById(getRpc(), contractId.trim(), networkContext);
      setLoaded(result);
      const firstFn = result.functions[0] || null;
      setSelectedFnName(firstFn ? firstFn.name : "");
      setFormValues(firstFn ? defaultFormValuesForFunction(firstFn) : {});
    } catch (err) {
      setLoaded(null);
      setLoadError({
        message: err?.message || "Could not load contract spec.",
        archived: Boolean(err?.archived),
        code: err?.code || null,
      });
    } finally {
      setLoadBusy(false);
    }
  }

  async function handleRestore() {
    if (!publicKey) {
      setRestoreStatus("Connect a wallet to restore this contract.");
      return;
    }
    setRestoreStatus("Restoring contract footprint…");
    try {
      const result = await restoreContractWithFreighter(publicKey, contractId.trim());
      setRestoreStatus(`Restored in transaction ${result.hash}. Reload the spec to continue.`);
    } catch (err) {
      setRestoreStatus(err?.message || "Restore failed.");
    }
  }

  function handleSelectFunction(name) {
    setSelectedFnName(name);
    const fn = loaded?.functions?.find((item) => item.name === name);
    setFormValues(fn ? defaultFormValuesForFunction(fn) : {});
    setSimResult(null);
    setInvokeResult(null);
    setCallError("");
  }

  function recordHistory(entry) {
    setHistory((prev) => [
      {
        id: `${Date.now()}-${prev.length}`,
        at: new Date().toISOString(),
        ...entry,
      },
      ...prev.slice(0, 49),
    ]);
  }

  async function handleSimulate(event) {
    event?.preventDefault?.();
    if (!loaded || !selectedFn) return;
    setSimBusy(true);
    setCallError("");
    setSimResult(null);
    setInvokeResult(null);
    const snapshotArgs = structuredClone(formValues);
    const key = currentFormKey;
    try {
      const result = await simulateSpecFunction({
        contractId: loaded.contractId,
        spec: loaded.spec,
        fnSchema: selectedFn,
        formValues: snapshotArgs,
        publicKey,
        networkContext,
        server: rpcServer || undefined,
      });
      setSimResult(result);
      setSimKey(key);
      recordHistory({
        contractId: loaded.contractId,
        functionName: selectedFn.name,
        mode: "simulate",
        args: snapshotArgs,
        decodedResult: result.returnInfo.display,
        rawScVal: result.returnInfo.rawScVal.summary,
        txHash: null,
        error: null,
      });
    } catch (err) {
      const message = err?.message || "Simulation failed.";
      setCallError(message);
      recordHistory({
        contractId: loaded.contractId,
        functionName: selectedFn.name,
        mode: "simulate",
        args: snapshotArgs,
        decodedResult: null,
        rawScVal: null,
        txHash: null,
        error: message,
      });
    } finally {
      setSimBusy(false);
    }
  }

  async function handleInvoke() {
    if (!loaded || !selectedFn) return;
    if (!publicKey) {
      setCallError("Connect a wallet to sign and submit this contract call.");
      return;
    }
    setInvokeBusy(true);
    setCallError("");
    setInvokeResult(null);
    const snapshotArgs = structuredClone(formValues);
    const walletSigner =
      signer ||
      ((unsignedXdr) =>
        signTransactionWithWallet(unsignedXdr, {
          address: publicKey,
          networkPassphrase: networkContext.passphrase,
        }));
    try {
      const result = await invokeSpecFunction({
        contractId: loaded.contractId,
        spec: loaded.spec,
        fnSchema: selectedFn,
        formValues: snapshotArgs,
        publicKey,
        signer: walletSigner,
        networkContext,
        server: rpcServer || undefined,
        simulationState: simulationCurrent ? simResult : null,
      });
      setInvokeResult(result);
      onToast?.(`Submitted ${selectedFn.name} (${result.hash.slice(0, 10)}…).`);
      recordHistory({
        contractId: loaded.contractId,
        functionName: selectedFn.name,
        mode: "invoke",
        args: snapshotArgs,
        decodedResult: result.returnInfo.display,
        rawScVal: result.returnInfo.rawScVal.summary,
        txHash: result.hash,
        error: null,
      });
    } catch (err) {
      const message = err?.message || "Contract invoke failed.";
      setCallError(message);
      recordHistory({
        contractId: loaded.contractId,
        functionName: selectedFn.name,
        mode: "invoke",
        args: snapshotArgs,
        decodedResult: null,
        rawScVal: null,
        txHash: null,
        error: message,
      });
    } finally {
      setInvokeBusy(false);
    }
  }

  return (
    <section className="section" aria-labelledby="contract-invoke-title">
      <h2 id="contract-invoke-title">Contract invoke (spec-driven)</h2>
      <p className="muted">
        Load any deployed Soroban contract&apos;s on-chain Wasm spec to generate typed invoke forms,
        simulate reads, inspect fees and authorization entries, and submit signed calls.
      </p>

      <form className="form" onSubmit={handleLoadSpec}>
        <label className="label" htmlFor="spec-contract-id">
          Contract ID
        </label>
        <input
          id="spec-contract-id"
          className="input"
          type="text"
          placeholder="C…"
          value={contractId}
          onChange={(event) => setContractId(event.target.value)}
        />
        <button
          className="btn btn--primary"
          type="submit"
          disabled={loadBusy || !validContractId}
        >
          {loadBusy ? "Loading spec…" : "Load contract spec"}
        </button>
      </form>

      {loadError && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Contract spec</span>
          <p className="muted">{loadError.message}</p>
          {loadError.archived && (
            <div className="section__row">
              <button
                className="btn btn--secondary btn--sm"
                type="button"
                disabled={!publicKey}
                onClick={() => void handleRestore()}
              >
                Restore contract footprint
              </button>
              {!publicKey && (
                <span className="muted">Connect a wallet to run RestoreFootprint.</span>
              )}
            </div>
          )}
          {restoreStatus && (
            <p className="muted" role="status">
              {restoreStatus}
            </p>
          )}
        </div>
      )}

      {loaded && (
        <>
          <div className="info-box">
            <span className="eyebrow">
              Loaded spec · {loaded.cached ? "cached" : "fetched from chain"}
            </span>
            <div className="metadata-grid">
              <div>
                <span className="metadata-label">Wasm hash</span>
                <span className="metadata-value">
                  <code>{loaded.wasmHash}</code>
                </span>
              </div>
              <div>
                <span className="metadata-label">Functions</span>
                <span className="metadata-value">{loaded.functions.length}</span>
              </div>
              <div>
                <span className="metadata-label">Error codes</span>
                <span className="metadata-value">{Object.keys(loaded.errors).length}</span>
              </div>
            </div>
          </div>

          {loaded.functions.length > 0 ? (
            <form className="form" onSubmit={handleSimulate}>
              <label className="label" htmlFor="spec-function-select">
                Function
              </label>
              <select
                id="spec-function-select"
                className="input"
                value={selectedFnName}
                onChange={(event) => handleSelectFunction(event.target.value)}
              >
                {loaded.functions.map((fn) => {
                  const sig = fn.inputs
                    .map((arg) => `${arg.name}: ${formatTypeLabel(arg.type)}`)
                    .join(", ");
                  const out = fn.outputs.length
                    ? fn.outputs.map(formatTypeLabel).join(", ")
                    : "void";
                  return (
                    <option key={fn.name} value={fn.name}>
                      {fn.name}({sig}) -&gt; {out}
                    </option>
                  );
                })}
              </select>

              {selectedFn?.doc && <p className="muted">{selectedFn.doc}</p>}

              {selectedFn && selectedFn.inputs.length === 0 ? (
                <p className="muted">This function takes no arguments.</p>
              ) : (
                selectedFn?.inputs.map((input) => (
                  <SpecField
                    key={`${selectedFn.name}-${input.name}`}
                    id={`spec-arg-${input.name}`}
                    label={input.name}
                    schema={input.type}
                    value={formValues[input.name]}
                    onChange={(next) =>
                      setFormValues((prev) => ({ ...prev, [input.name]: next }))
                    }
                    publicKey={publicKey}
                  />
                ))
              )}

              <div className="section__row">
                <button className="btn btn--primary" type="submit" disabled={simBusy}>
                  {simBusy ? "Simulating…" : "Simulate"}
                </button>
                {simResult && !simResult.readOnly && (
                  <button
                    className="btn btn--secondary"
                    type="button"
                    disabled={invokeBusy || !publicKey || !simulationCurrent}
                    onClick={() => void handleInvoke()}
                  >
                    {invokeBusy
                      ? `Signing in ${walletName}…`
                      : `Sign & submit with ${walletName}`}
                  </button>
                )}
              </div>
              {simResult && !simResult.readOnly && !simulationCurrent && (
                <p className="muted">Inputs changed — re-simulate before signing.</p>
              )}
            </form>
          ) : (
            <p className="muted">This contract spec declares no callable functions.</p>
          )}
        </>
      )}

      {callError && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Contract call error</span>
          <p className="muted">{callError}</p>
        </div>
      )}

      {simResult && (
        <div className="info-box" role="status" aria-live="polite">
          <span className="eyebrow">
            Simulation result · {simResult.readOnly ? "Read-only" : "State-changing"}
          </span>
          <div className="subhead">Decoded return value</div>
          <pre>{simResult.returnInfo.display}</pre>
          <div className="subhead">Raw ScVal</div>
          <p className="muted">
            <code>{simResult.returnInfo.rawScVal.summary}</code>
          </p>
          <p className="muted">
            XDR: <code>{simResult.returnInfo.rawScVal.xdrBase64}</code>
          </p>

          {!simResult.readOnly && (
            <>
              <div className="subhead">Simulation cost &amp; resource limits</div>
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label">Inclusion fee</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.inclusionFee)} stroops
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Resource fee (with margin)</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.resourceFee)} stroops
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Total fee</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.totalFee)} stroops
                  </span>
                </div>
                <div>
                  <span className="metadata-label">CPU instructions</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.instructions)}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Read / Write bytes</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.readBytes)} /{" "}
                    {formatSimulationFee(simResult.margined.writeBytes)}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Footprint entries</span>
                  <span className="metadata-value">
                    {formatSimulationFee(simResult.margined.footprintEntries)}
                  </span>
                </div>
              </div>
              {simResult.restorePreamble && (
                <p className="muted" role="alert">
                  Simulation returned a restore preamble — archived ledger entries must be
                  restored before this call can succeed.
                </p>
              )}

              <div className="subhead">Authorisation entries</div>
              {simResult.authEntries.length > 0 ? (
                <ul className="balance-list">
                  {simResult.authEntries.map((entry) => (
                    <li key={`auth-${entry.index}`} className="balance-row">
                      <span>
                        <strong>{entry.address}</strong> ({entry.credentialsType})
                      </span>
                      <span className="muted">
                        {entry.functionName || "invocation"}
                        {entry.subInvocations > 0
                          ? ` · ${entry.subInvocations} sub-invocation(s)`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No additional authorisation entries required.</p>
              )}
            </>
          )}
        </div>
      )}

      {invokeResult && (
        <div className="info-box" role="status" aria-live="polite">
          <span className="eyebrow">Submitted transaction</span>
          <p>
            Hash: <code>{invokeResult.hash}</code>{" "}
            <a
              className="text-link"
              href={buildTransactionExplorerUrl(networkId, invokeResult.hash)}
              target="_blank"
              rel="noreferrer"
            >
              Explorer ↗
            </a>
          </p>
          <p className="muted">
            Confirmed: {invokeResult.confirmed ? "Yes" : "Pending"}
            {invokeResult.chargedFee ? ` · Charged fee: ${invokeResult.chargedFee} stroops` : ""}
          </p>
          <pre>{invokeResult.returnInfo.display}</pre>
        </div>
      )}

      <div className="subhead">Session call history</div>
      {history.length > 0 ? (
        <>
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            onClick={() => setHistory([])}
          >
            Clear session history
          </button>
          <ul className="balance-list" aria-label="Session contract call history">
            {history.map((item) => (
              <li key={item.id} className="info-box">
                <div className="section__row">
                  <strong>
                    {item.functionName} ({item.mode})
                  </strong>
                  <span className="muted">{item.at}</span>
                </div>
                <div className="muted">
                  Args: <code>{JSON.stringify(item.args)}</code>
                </div>
                {item.error ? (
                  <p className="muted" role="alert">
                    Error: {item.error}
                  </p>
                ) : (
                  <div className="muted">
                    Result: <code>{item.decodedResult}</code> ({item.rawScVal})
                  </div>
                )}
                {item.txHash && (
                  <div className="muted">
                    Tx: <code>{item.txHash}</code>
                  </div>
                )}
                {loaded?.contractId === item.contractId && (
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={() => {
                      setSelectedFnName(item.functionName);
                      setFormValues(structuredClone(item.args));
                    }}
                  >
                    Load inputs
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">No contract calls in this session yet.</p>
      )}
    </section>
  );
}
