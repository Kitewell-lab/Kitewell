import { verificationLabel, verificationTitle } from "./verificationBadge.js";

/**
 * Display-only verification badge. Status is carried by both text/icon and
 * colour; the tooltip and focus title explain what was checked and when.
 */
export default function VerificationBadge({ verification }) {
  if (!verification) return null;
  const status = verification.status || "fetch_failed";
  const label = verification.status === "verified" && verification.homeDomain
    ? `✓ Verified · ${verification.homeDomain}`
    : verificationLabel(status);
  const title = verificationTitle(verification);
  return (
    <span
      className={`badge badge--${status}`}
      title={title}
      tabIndex={0}
      aria-label={title}
    >
      {label}
    </span>
  );
}
