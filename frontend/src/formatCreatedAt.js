/** A ledger timestamp in the reader's locale, or null when it is missing or not a date. */
export function formatCreatedAt(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}
