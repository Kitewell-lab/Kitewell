import { useMemo, useRef, useState } from "react";
import {
  MAX_COMPOSED_OPERATIONS,
  buildOperationFromEntry,
  describeOperationEntry,
  deriveRequiredSigners,
  exportCompositionJson,
  getOperationDefaults,
  getOperationDefinition,
  importCompositionJson,
  importOperationsFromXdr,
  listOperationDefinitions,
  validateCompositionStructure,
  buildSep7TransactionUri,
} from "./operationRegistry";
import {
  buildComposedEnvelope,
  submitComposedOperations,
} from "./freighter";
import { explorerTxUrl } from "./stellar";

const definitions = listOperationDefinitions();

function fieldInputValue(values, name, fallback = "") {
  return values[name] ?? fallback;
}

function buildEntryFromForm(type, values, source) {
  const definition = getOperationDefinition(type);
  if (!definition) return { type };
  const entry = { type };
  const sourceText = String(source ?? "").trim();
  if (sourceText) entry.source = sourceText;

  for (const schema of definition.fields) {
    const raw = values[schema.name];
    if (schema.kind === "checkbox") {
      entry[schema.name] = Boolean(raw);
      continue;
    }
    if (raw === undefined || raw === null) continue;
    const text = String(raw);
    if (text.trim() === "") continue;
    entry[schema.name] = schema.name === "value" ? text : text.trim();
  }
  return entry;
}

export default function OperationComposer({ publicKey, balances = [], showToast, network }) {
  const [formType, setFormType] = useState("payment");
  const [formValues, setFormValues] = useState(() => getOperationDefaults("payment"));
  const [formSource, setFormSource] = useState("");
  const [operations, setOperations] = useState([]);
  const [importText, setImportText] = useState("");
  const [exportText, setExportText] = useState("");
  const [unsignedXdr, setUnsignedXdr] = useState("");
  const [sep7Uri, setSep7Uri] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState("");
  const nextId = useRef(0);

  const definition = getOperationDefinition(formType);

  const assetOptions = useMemo(() => {
    const seen = new Set(["XLM"]);
    const options = ["XLM"];
    for (const balance of balances || []) {
      if (!balance || balance.isNative || balance.isPoolShare) continue;
      if (!balance.code || !balance.issuer) continue;
      const label = `${balance.code}:${balance.issuer}`;
      if (seen.has(label)) continue;
      seen.add(label);
      options.push(label);
    }
    return options;
  }, [balances]);

  const structureError = useMemo(() => {
    if (operations.length === 0) return "";
    try {
      validateCompositionStructure(operations, { source: publicKey || undefined });
      return "";
    } catch (err) {
      return err.message || "Composition has a structural error.";
    }
  }, [operations, publicKey]);

  const requiredSigners = useMemo(
    () => deriveRequiredSigners(operations, publicKey || undefined),
    [operations, publicKey]
  );
  const otherSigners = publicKey
    ? requiredSigners.filter((signer) => signer !== publicKey)
    : [];

  const handleTypeChange = (type) => {
    setFormType(type);
    setFormValues(getOperationDefaults(type));
  };

  const handleFieldChange = (name, value) => {
    setFormValues((previous) => ({ ...previous, [name]: value }));
  };

  const handleAdd = (event) => {
    event.preventDefault();
    if (operations.length >= MAX_COMPOSED_OPERATIONS) {
      return showToast?.(
        `A transaction can contain at most ${MAX_COMPOSED_OPERATIONS} operations.`,
        "error"
      );
    }
    const entry = buildEntryFromForm(formType, formValues, formSource);
    try {
      buildOperationFromEntry(entry);
    } catch (err) {
      return showToast?.(err.message, "error");
    }
    nextId.current += 1;
    setOperations((previous) => [...previous, { ...entry, id: nextId.current }]);
    setFormValues(getOperationDefaults(formType));
    setFormSource("");
    setError("");
    setResult(null);
    setUnsignedXdr("");
    setSep7Uri("");
  };

  const moveOperation = (index, offset) => {
    setOperations((previous) => {
      const target = index + offset;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setUnsignedXdr("");
    setSep7Uri("");
    setResult(null);
  };

  const duplicateOperation = (index) => {
    if (operations.length >= MAX_COMPOSED_OPERATIONS) {
      return showToast?.(
        `A transaction can contain at most ${MAX_COMPOSED_OPERATIONS} operations.`,
        "error"
      );
    }
    const original = operations[index];
    const copy = { ...original };
    delete copy.id;
    try {
      buildOperationFromEntry(copy);
    } catch (err) {
      return showToast?.(err.message, "error");
    }
    nextId.current += 1;
    setOperations((previous) => {
      const next = [...previous];
      next.splice(index + 1, 0, { ...copy, id: nextId.current });
      return next;
    });
    setUnsignedXdr("");
    setSep7Uri("");
    setResult(null);
  };

  const removeOperation = (index) => {
    setOperations((previous) => previous.filter((_, i) => i !== index));
    setUnsignedXdr("");
    setSep7Uri("");
    setResult(null);
  };

  const handleImport = () => {
    const text = String(importText ?? "").trim();
    if (!text) {
      return showToast?.("Paste composition JSON or an envelope XDR first.", "error");
    }
    try {
      const imported =
        text.startsWith("{") || text.startsWith("[")
          ? importCompositionJson(text, { passphrase: network?.passphrase })
          : importOperationsFromXdr(text, network?.passphrase);
      const withIds = imported.map((entry) => {
        nextId.current += 1;
        return { ...entry, id: nextId.current };
      });
      setOperations(withIds);
      setError("");
      setResult(null);
      setUnsignedXdr("");
      setSep7Uri("");
      showToast?.(`Imported ${withIds.length} operation${withIds.length === 1 ? "" : "s"}.`, "success");
    } catch (err) {
      setError(err.message || "Import failed.");
      showToast?.(err.message || "Import failed.", "error");
    }
  };

  const handleExportJson = () => {
    if (operations.length === 0) {
      return showToast?.("Add at least one operation before exporting.", "error");
    }
    try {
      setExportText(exportCompositionJson(operations, { network }));
      showToast?.("Composition JSON is ready to copy.", "success");
    } catch (err) {
      setError(err.message || "Export failed.");
      showToast?.(err.message || "Export failed.", "error");
    }
  };

  const handleBuildUnsigned = async () => {
    if (!publicKey) return showToast?.("Connect Freighter first.", "error");
    if (operations.length === 0) {
      return showToast?.("Add at least one operation before building.", "error");
    }
    setLoading("unsigned");
    setError("");
    try {
      const xdr = await buildComposedEnvelope(publicKey, operations);
      setUnsignedXdr(xdr);
      setSep7Uri(buildSep7TransactionUri(xdr));
      showToast?.("Unsigned envelope built.", "success");
    } catch (err) {
      setError(err.message || "Could not build the unsigned envelope.");
      showToast?.(err.message || "Could not build the unsigned envelope.", "error");
    } finally {
      setLoading("");
    }
  };

  const handleSubmit = async () => {
    if (!publicKey) return showToast?.("Connect Freighter first.", "error");
    if (operations.length === 0) {
      return showToast?.("Add at least one operation before signing.", "error");
    }
    setLoading("submit");
    setError("");
    setResult(null);
    try {
      const response = await submitComposedOperations(publicKey, operations);
      setResult({
        hash: response.hash,
        explorerUrl: explorerTxUrl(response.hash),
      });
      setOperations([]);
      setUnsignedXdr("");
      setSep7Uri("");
      showToast?.(`Composed transaction submitted · ${response.hash.slice(0, 12)}…`);
    } catch (err) {
      setError(err.message || "Composed transaction failed.");
      showToast?.(err.message || "Composed transaction failed.", "error");
    } finally {
      setLoading("");
    }
  };

  const copyText = async (text, label) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast?.(`${label} copied.`, "success");
    } catch {
      showToast?.("Copy failed. Select the text and copy it manually.", "error");
    }
  };

  return (
    <div className="section">
      <div className="section__row">
        <h2>Multi-operation composer</h2>
        <span className="muted">
          {operations.length} / {MAX_COMPOSED_OPERATIONS}
        </span>
      </div>
      <p className="muted">
        Combine classic Stellar operations into one transaction with one fee and
        one hash. Each operation can set its own source account. Reorder, duplicate,
        or remove rows; export the composition as JSON or import JSON or envelope XDR.
      </p>

      <form className="form" onSubmit={handleAdd}>
        <label className="label" htmlFor="compose-type">
          Operation type
        </label>
        <select
          id="compose-type"
          className="input"
          value={formType}
          onChange={(event) => handleTypeChange(event.target.value)}
        >
          {definitions.map((item) => (
            <option key={item.type} value={item.type}>
              {item.label}
            </option>
          ))}
        </select>

        {definition?.fields.map((schema) => {
          const id = `compose-field-${schema.name}`;
          if (schema.kind === "checkbox") {
            return (
              <label key={schema.name} className="checkbox-row" htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  checked={Boolean(formValues[schema.name])}
                  onChange={(event) =>
                    handleFieldChange(schema.name, event.target.checked)
                  }
                />
                {schema.label}
              </label>
            );
          }
          if (schema.kind === "select") {
            return (
              <div key={schema.name}>
                <label className="label" htmlFor={id}>
                  {schema.label}
                </label>
                <select
                  id={id}
                  className="input"
                  value={fieldInputValue(formValues, schema.name, schema.defaultValue ?? "")}
                  onChange={(event) =>
                    handleFieldChange(schema.name, event.target.value)
                  }
                >
                  {(schema.options || []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          }
          const listId = schema.kind === "asset" ? `${id}-options` : undefined;
          return (
            <div key={schema.name}>
              <label className="label" htmlFor={id}>
                {schema.label}
                {schema.required ? " *" : ""}
              </label>
              <input
                id={id}
                className="input"
                type="text"
                list={listId}
                placeholder={schema.placeholder || ""}
                value={fieldInputValue(formValues, schema.name)}
                onChange={(event) =>
                  handleFieldChange(schema.name, event.target.value)
                }
              />
              {schema.kind === "asset" && (
                <datalist id={listId}>
                  {assetOptions.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              )}
            </div>
          );
        })}

        <label className="label" htmlFor="compose-source">
          Source account (optional)
        </label>
        <input
          id="compose-source"
          className="input"
          type="text"
          placeholder="G… (defaults to the transaction source)"
          value={formSource}
          onChange={(event) => setFormSource(event.target.value)}
        />

        <div className="section__row">
          <button className="btn btn--secondary" type="submit">
            Add operation
          </button>
        </div>
      </form>

      {operations.length > 0 && (
        <div className="compose-list">
          {operations.map((operation, index) => (
            <div key={operation.id ?? index} className="compose-row">
              <div>
                <strong>
                  {index + 1}. {describeOperationEntry(operation)}
                </strong>
                {operation.source && (
                  <div className="muted">Source: {operation.source}</div>
                )}
              </div>
              <span>
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => moveOperation(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move operation ${index + 1} up`}
                >
                  ↑
                </button>{" "}
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => moveOperation(index, 1)}
                  disabled={index === operations.length - 1}
                  aria-label={`Move operation ${index + 1} down`}
                >
                  ↓
                </button>{" "}
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => duplicateOperation(index)}
                  aria-label={`Duplicate operation ${index + 1}`}
                >
                  Duplicate
                </button>{" "}
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={() => removeOperation(index)}
                  aria-label={`Remove operation ${index + 1}`}
                >
                  Remove
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {operations.length > 0 && (
        <div className="info-box">
          <span className="eyebrow">Accounts that must sign</span>
          <p className="muted">
            {requiredSigners.length > 0
              ? requiredSigners.join(", ")
              : "Connect Freighter so the transaction source is included."}
          </p>
          {otherSigners.length > 0 && (
            <p className="muted">
              This composition also needs signatures from other accounts. Build the
              unsigned XDR and collect those signatures separately; Freighter signs
              only for the connected account.
            </p>
          )}
        </div>
      )}

      {structureError && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Structural check failed</span>
          <p className="muted">{structureError}</p>
        </div>
      )}

      <div className="section__row">
        <button
          className="btn btn--primary"
          type="button"
          onClick={handleSubmit}
          disabled={loading === "submit" || operations.length === 0 || !publicKey}
        >
          {loading === "submit" ? "Signing in Freighter…" : "Sign & submit all"}
        </button>{" "}
        <button
          className="btn btn--secondary"
          type="button"
          onClick={handleBuildUnsigned}
          disabled={loading === "unsigned" || operations.length === 0 || !publicKey}
        >
          {loading === "unsigned" ? "Building…" : "Build unsigned XDR"}
        </button>
      </div>

      {error && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Composed transaction failed</span>
          <p className="muted">{error}</p>
        </div>
      )}

      {result && (
        <div className="info-box">
          <span className="eyebrow">Submitted · one transaction</span>
          <code>{result.hash}</code>{" "}
          <a
            href={result.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="text-link"
          >
            Explorer ↗
          </a>
        </div>
      )}

      {unsignedXdr && (
        <div className="info-box">
          <span className="eyebrow">Unsigned envelope XDR</span>
          <textarea
            className="input"
            readOnly
            rows={4}
            value={unsignedXdr}
          />{" "}
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => copyText(unsignedXdr, "Unsigned XDR")}
          >
            Copy unsigned XDR
          </button>
          {sep7Uri && (
            <div>
              <label className="label" htmlFor="compose-sep7-link">
                SEP-7 transaction request link
              </label>
              <input
                id="compose-sep7-link"
                className="input"
                readOnly
                value={sep7Uri}
              />{" "}
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => copyText(sep7Uri, "SEP-7 link")}
              >
                Copy SEP-7 link
              </button>
            </div>
          )}
        </div>
      )}

      <div className="form">
        <label className="label" htmlFor="compose-import">
          Import composition JSON or envelope XDR
        </label>
        <textarea
          id="compose-import"
          className="input"
          rows={4}
          placeholder="Paste composition JSON or a transaction envelope XDR"
          value={importText}
          onChange={(event) => setImportText(event.target.value)}
        />{" "}
        <div className="section__row">
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleImport}
          >
            Import
          </button>{" "}
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleExportJson}
          >
            Export as JSON
          </button>
        </div>
        {exportText && (
          <>
            <label className="label" htmlFor="compose-export">
              Composition JSON
            </label>
            <textarea
              id="compose-export"
              className="input"
              rows={6}
              readOnly
              value={exportText}
            />{" "}
            <button
              className="btn btn--secondary"
              type="button"
              onClick={() => copyText(exportText, "Composition JSON")}
            >
              Copy JSON
            </button>
          </>
        )}
      </div>
    </div>
  );
}
