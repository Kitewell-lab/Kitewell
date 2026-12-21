import { useCallback, useSyncExternalStore } from "react";

export const TABS = [
  "Wallet",
  "Fund",
  "Assets",
  "Send",
  "Path",
  "Order",
  "Book",
  "Fees",
  "History",
  "Trades",
  "Inspect",
  "Muxed",
  "Decode",
  "Issuer",
  "Web auth",
  "Offers",
  "Lab",
  "Liquidity",
];

export function tabSlug(tab) {
  return tab.toLowerCase().replace(/\s+/g, "-");
}

export function tabFromHash(hash) {
  const slug = String(hash ?? "")
    .replace(/^#\/?/, "")
    .toLowerCase();
  return TABS.find((tab) => tabSlug(tab) === slug) ?? "Wallet";
}

function subscribe(listener) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}

export function useHashTab() {
  const activeTab = useSyncExternalStore(
    subscribe,
    () => tabFromHash(window.location.hash),
    () => "Wallet",
  );
  const navigate = useCallback((tab) => {
    if (TABS.includes(tab)) {
      const hash = `#${tabSlug(tab)}`;
      if (window.location.hash !== hash) window.location.hash = hash;
    }
  }, []);
  return [activeTab, navigate];
}
