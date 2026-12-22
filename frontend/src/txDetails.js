import { message } from "./i18n/core.js";
/** Display helpers for one transaction's operations and effects (read-only). */

const OPERATION_NAMES = Object.freeze({
  create_account: "operationName.create_account",
  payment: "operationName.payment",
  path_payment_strict_receive: "operationName.path_payment_strict_receive",
  path_payment_strict_send: "operationName.path_payment_strict_send",
  manage_sell_offer: "operationName.manage_sell_offer",
  manage_buy_offer: "operationName.manage_buy_offer",
  create_passive_sell_offer: "operationName.create_passive_sell_offer",
  set_options: "operationName.set_options",
  change_trust: "operationName.change_trust",
  allow_trust: "operationName.allow_trust",
  account_merge: "operationName.account_merge",
  manage_data: "operationName.manage_data",
  bump_sequence: "operationName.bump_sequence",
  create_claimable_balance: "operationName.create_claimable_balance",
  claim_claimable_balance: "operationName.claim_claimable_balance",
  begin_sponsoring_future_reserves: "operationName.begin_sponsoring_future_reserves",
  end_sponsoring_future_reserves: "operationName.end_sponsoring_future_reserves",
  revoke_sponsorship: "operationName.revoke_sponsorship",
  clawback: "operationName.clawback",
  clawback_claimable_balance: "operationName.clawback_claimable_balance",
  set_trust_line_flags: "operationName.set_trust_line_flags",
  liquidity_pool_deposit: "operationName.liquidity_pool_deposit",
  liquidity_pool_withdraw: "operationName.liquidity_pool_withdraw",
  invoke_host_function: "operationName.invoke_host_function",
  extend_footprint_ttl: "operationName.extend_footprint_ttl",
  restore_footprint: "operationName.restore_footprint",
});

function sentenceCase(snakeCase) {
  const text = String(snakeCase || "unknown").replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Human name for a Horizon operation type, e.g. `change_trust` -> `Change trust`. */
export function operationName(type, locale = "en") {
  return Object.hasOwn(OPERATION_NAMES, type) ? message(locale, OPERATION_NAMES[type]) : sentenceCase(type);
}

function assetLabel(record, prefix = "") {
  const type = record[`${prefix}asset_type`];
  if (type === "native") return "XLM";
  const code = record[`${prefix}asset_code`];
  return code || null;
}

/** One line describing a Horizon effect: its name plus account and amount. */
export function describeEffect(effect) {
  const parts = [sentenceCase(effect?.type)];
  const amount = effect?.amount;
  if (amount != null) {
    parts.push([amount, assetLabel(effect)].filter(Boolean).join(" "));
  }
  if (effect?.account) parts.push(effect.account);
  return parts.join(" · ");
}
