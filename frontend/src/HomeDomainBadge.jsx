import { useId } from "react";
import {
  buildSelfVerificationGuide,
  describeVerificationBadge,
} from "./homeDomainBadge";

/**
 * Display-only verified home-domain badge.
 *
 * Focusable and hoverable: hovering or focusing reveals a plain-text tooltip
 * explaining what two-way check ran and when it was checked. Never renders
 * raw HTML from stellar.toml.
 */
export function HomeDomainBadge({ verification }) {
  const tooltipId = useId();
  if (!verification) return null;

  const badge = describeVerificationBadge(verification);

  return (
    <span className="domain-badge-wrap">
      <span
        className={`domain-badge domain-badge--${badge.tone}`}
        tabIndex={0}
        aria-describedby={tooltipId}
      >
        {badge.status === "verified" && (
          <span className="domain-badge__check" aria-hidden="true">
            ✓
          </span>
        )}
        <span>{badge.label}</span>
      </span>
      <span
        id={tooltipId}
        role="tooltip"
        className="domain-badge__tooltip"
      >
        {badge.tooltip}
      </span>
    </span>
  );
}

/**
 * Guided check shown when a connected builder views their own registry entry.
 * Explains what to configure via `setOptions`, what to publish in
 * `stellar.toml`, and provides a "Check again" action that bypasses cache.
 */
export function BuilderVerificationGuide({
  address,
  verification,
  checking = false,
  onCheckAgain,
}) {
  if (!address) return null;
  const guide = buildSelfVerificationGuide(address, verification);

  return (
    <div className="info-box verify-guide">
      <div className="section__row">
        <span className="eyebrow">Your domain verification</span>
        {verification && <HomeDomainBadge verification={verification} />}
      </div>
      <p className="muted">{guide.summary}</p>
      {!guide.notApplicable && (
        <ol className="verify-guide__steps">
          <li>
            <strong>Set home_domain on-chain:</strong>{" "}
            <span>{guide.setOptionsInstruction}</span>
          </li>
          <li>
            <strong>List your account in stellar.toml:</strong>{" "}
            <span>
              Publish <code>{guide.tomlPath}</code> over HTTPS (no redirects) with:
            </span>
            <pre className="verify-guide__code">
              <code>{guide.tomlSnippet}</code>
            </pre>
          </li>
        </ol>
      )}
      <div className="section__row">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onCheckAgain}
          disabled={checking}
        >
          {checking ? "Checking…" : "Check again"}
        </button>
        <span className="muted" style={{ fontSize: 11 }}>
          Display-only check — never changes on-chain registration or ordering.
        </span>
      </div>
    </div>
  );
}
