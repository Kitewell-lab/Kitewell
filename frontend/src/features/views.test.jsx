// @vitest-environment jsdom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations } from "../a11y";
import { renderFlow } from "../test-harness/renderFlow";
import { createWalletStore, WalletStoreProvider } from "../walletStore.jsx";
import FeesView from "./fees/View.jsx";
import MuxedView from "./muxed/View.jsx";
import PendingView from "./pending/View.jsx";
import TradesView from "./trades/View.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const OTHER = "GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37";
const NETWORK = {
  id: "TESTNET",
  label: "Testnet",
  explorerUrl: "https://stellar.expert/explorer/testnet",
};

function withStore(element, state = {}) {
  const store = createWalletStore({
    publicKey: null,
    networkId: "TESTNET",
    balances: [],
    accountDetails: null,
    loading: "",
    ...state,
  });
  return { store, tree: <WalletStoreProvider store={store}>{element}</WalletStoreProvider> };
}

const html = (element, state) => renderToStaticMarkup(withStore(element, state).tree);

let view;
afterEach(() => {
  view?.unmount();
  view = undefined;
});

function mount(element, state) {
  const { store, tree } = withStore(element, state);
  view = renderFlow(() => tree);
  return store;
}

describe("PendingView", () => {
  const props = { pendingError: "", pendingTransactions: [], onRefresh: () => {} };

  it("asks for a wallet until the store has an account", () => {
    const markup = html(<PendingView {...props} />);
    expect(markup).toContain("Connect Freighter to read the pending transaction queue.");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Refresh<\/button>/);
  });

  it("lists the queue, the empty state and an error for a connected account", () => {
    expect(html(<PendingView {...props} />, { publicKey: ACCOUNT })).toContain("No pending transactions.");
    const listed = html(
      <PendingView {...props} pendingTransactions={[{ hash: "abc123", fee: "100", status: "pending" }, { hash: "def456", status: "queued" }]} />,
      { publicKey: ACCOUNT }
    );
    expect(listed).toContain("<code>abc123</code>");
    expect(listed).toContain("Fee 100 · pending");
    expect(listed).toContain("Fee — · queued");
    const failed = html(<PendingView {...props} pendingError="Horizon is unreachable." />, { publicKey: ACCOUNT });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Horizon is unreachable.");
  });

  it("follows the store when the wallet connects", async () => {
    const onRefresh = vi.fn();
    const store = mount(<PendingView {...props} onRefresh={onRefresh} />);
    expect(view.button("Refresh").disabled).toBe(true);
    act(() => store.publish({ publicKey: ACCOUNT }));
    expect(view.button("Refresh").disabled).toBe(false);
    await view.click("Refresh");
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("MuxedView", () => {
  const props = {
    error: "",
    buildForm: { gAddress: "", id: "" },
    onBuildFormChange: () => {},
    buildResult: "",
    onBuild: (event) => event.preventDefault(),
    splitForm: { mAddress: "" },
    onSplitFormChange: () => {},
    splitResult: null,
    onSplit: (event) => event.preventDefault(),
  };

  it("shows both forms and no result at first", () => {
    const markup = renderToStaticMarkup(<MuxedView {...props} />);
    expect(markup).toContain("Build an M address");
    expect(markup).toContain("Split an M address");
    expect(markup).not.toContain("Base account and id");
    expect(markup).not.toContain('role="alert"');
  });

  it("shows the error and both results", () => {
    const markup = renderToStaticMarkup(
      <MuxedView {...props} error="Not a muxed address." buildResult="MAAAA" splitResult={{ gAddress: ACCOUNT, id: "42" }} />
    );
    expect(markup).toContain("Not a muxed address.");
    expect(markup).toContain("<code>MAAAA</code>");
    expect(markup).toContain(ACCOUNT);
    expect(markup).toContain(">42<");
  });

  it("reports edits and submits to its owner", async () => {
    const onBuildFormChange = vi.fn();
    const onSplitFormChange = vi.fn();
    const onBuild = vi.fn((event) => event.preventDefault());
    const onSplit = vi.fn((event) => event.preventDefault());
    view = renderFlow(MuxedView, { ...props, buildForm: { gAddress: ACCOUNT, id: "" }, onBuildFormChange, onSplitFormChange, onBuild, onSplit });
    await view.type("Id (unsigned 64-bit)", "7");
    expect(onBuildFormChange).toHaveBeenLastCalledWith({ gAddress: ACCOUNT, id: "7" });
    await view.type("Muxed address (M…)", "MABC");
    expect(onSplitFormChange).toHaveBeenLastCalledWith({ mAddress: "MABC" });
    await view.click("Build M address");
    await view.click("Split M address");
    expect(onBuild).toHaveBeenCalledTimes(1);
    expect(onSplit).toHaveBeenCalledTimes(1);
  });

  it("is accessible", async () => {
    await expectNoA11yViolations(<MuxedView {...props} />);
  });
});

describe("FeesView", () => {
  const props = {
    feeSetting: null,
    feeStats: null,
    feeStatsError: "",
    onRefresh: () => {},
    onApplyPreset: () => {},
    customFee: "",
    onCustomFeeChange: () => {},
    onCustomFeeSubmit: (event) => event.preventDefault(),
    sorobanFeeControls: { contractFee: "", instructionMarginPercent: "10", resourceMarginPercent: "15", maxFee: "" },
    onSorobanFeeControlsChange: () => {},
    onSaveSorobanFeeControls: (event) => event.preventDefault(),
  };

  it("shows the SDK default until a fee is chosen", () => {
    const markup = html(<FeesView {...props} />);
    expect(markup).toContain("SDK default (100 stroops per operation)");
    expect(markup).toContain("Refresh stats");
    expect(markup).not.toContain("Last ledger");
  });

  it("shows the chosen fee, its source, the percentiles and an error", () => {
    const markup = html(
      <FeesView {...props} feeSetting={{ source: "p99", stroops: "900" }} feeStats={{ lastLedger: 77, mode: "100", p10: "100", p99: "900" }} feeStatsError="Fee stats failed." />
    );
    expect(markup).toContain("900 stroops per operation");
    expect(markup).toContain("Horizon p99");
    expect(markup).toContain("Last ledger · 77");
    expect(markup).toContain("Use 99th percentile");
    expect(markup).toContain("Fee stats failed.");
    expect(html(<FeesView {...props} feeSetting={{ source: "custom", stroops: "250" }} />)).toContain("Source: custom");
  });

  it("disables the refresh button while the store reports the fee stats loading", () => {
    const store = mount(<FeesView {...props} />);
    expect(view.button("Refresh stats").disabled).toBe(false);
    act(() => store.publish({ loading: "feestats" }));
    expect(view.host.textContent).toContain("Loading…");
    expect(view.host.querySelector(".section__row button").disabled).toBe(true);
  });

  it("reports presets, edits and submits to its owner", async () => {
    const onApplyPreset = vi.fn();
    const onCustomFeeChange = vi.fn();
    const onSorobanFeeControlsChange = vi.fn();
    const onRefresh = vi.fn();
    mount(
      <FeesView
        {...props}
        feeStats={{ mode: "100", p10: "100", p99: "900" }}
        onApplyPreset={onApplyPreset}
        onCustomFeeChange={onCustomFeeChange}
        onSorobanFeeControlsChange={onSorobanFeeControlsChange}
        onRefresh={onRefresh}
      />
    );
    await view.click("Use Mode");
    expect(onApplyPreset).toHaveBeenCalledWith("mode");
    await view.type("Custom fee (stroops per operation)", "500");
    expect(onCustomFeeChange).toHaveBeenLastCalledWith("500");
    await view.type("Total fee ceiling (stroops)", "9000");
    expect(onSorobanFeeControlsChange).toHaveBeenLastCalledWith({ ...props.sorobanFeeControls, maxFee: "9000" });
    await view.click("Refresh stats");
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("TradesView", () => {
  const trade = {
    id: "t1",
    base_account: ACCOUNT,
    counter_account: OTHER,
    base_asset_type: "native",
    base_amount: "10.0000000",
    counter_asset_code: "USDC",
    counter_amount: "2.5000000",
    price: { n: "1", d: "4" },
    ledger_close_time: "2026-01-02T03:04:05Z",
  };
  const unmarked = () => ({ marked: false, matches: [] });
  const props = {
    trades: [],
    displayedTrades: [],
    hideLookalikeRows: false,
    onToggleHideLookalikeRows: () => {},
    classifyTradeRow: unmarked,
    tradesNextCursor: null,
    onRefresh: () => {},
    onLoadMore: () => {},
    network: NETWORK,
  };

  it("shows the empty state and keeps refresh disabled without a wallet", () => {
    const markup = html(<TradesView {...props} />);
    expect(markup).toContain("No trades yet.");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Refresh<\/button>/);
    expect(markup).not.toContain("Load more");
  });

  it("says when every trade is hidden by the look-alike setting", () => {
    expect(html(<TradesView {...props} trades={[trade]} hideLookalikeRows />, { publicKey: ACCOUNT }))
      .toContain("Look-alike trades are hidden by the setting.");
  });

  it("describes a trade from the connected account's side", () => {
    const markup = html(<TradesView {...props} trades={[trade]} displayedTrades={[trade]} tradesNextCursor="c1" />, { publicKey: ACCOUNT });
    expect(markup).toContain("Sold 10 XLM");
    expect(markup).toContain("Bought 2.5 USDC");
    expect(markup).toContain("Price: 0.2500000");
    expect(markup).toContain("Counterparty:");
    expect(markup).toContain("Load more");
    const asBuyer = html(<TradesView {...props} trades={[trade]} displayedTrades={[trade]} />, { publicKey: OTHER });
    expect(asBuyer).toContain("Sold 2.5 USDC");
    expect(asBuyer).toContain("Bought 10 XLM");
  });

  it("marks a look-alike counterparty", () => {
    const classifyTradeRow = () => ({ marked: true, accessibleLabel: "Look-alike of Alice", matches: [{ label: "Alice" }] });
    const markup = html(<TradesView {...props} trades={[trade]} displayedTrades={[trade]} classifyTradeRow={classifyTradeRow} />, { publicKey: ACCOUNT });
    expect(markup).toContain("tx-item--lookalike");
    expect(markup).toContain('aria-label="Look-alike of Alice"');
    expect(markup).toContain("This address resembles Alice");
  });

  it("follows the store's loading state and reports actions to its owner", async () => {
    const onRefresh = vi.fn();
    const onLoadMore = vi.fn();
    const onToggleHideLookalikeRows = vi.fn();
    const store = mount(
      <TradesView {...props} trades={[trade]} displayedTrades={[trade]} tradesNextCursor="c1" onRefresh={onRefresh} onLoadMore={onLoadMore} onToggleHideLookalikeRows={onToggleHideLookalikeRows} />,
      { publicKey: ACCOUNT }
    );
    await view.click("Refresh");
    await view.click("Load more");
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    await act(async () => view.host.querySelector('input[type="checkbox"]').click());
    expect(onToggleHideLookalikeRows).toHaveBeenCalledWith(true);
    act(() => store.publish({ loading: "trades-more" }));
    const buttons = [...view.host.querySelectorAll("button")];
    expect(buttons.at(-1).disabled).toBe(true);
    expect(buttons.at(-1).textContent).toContain("Loading…");
  });
});
