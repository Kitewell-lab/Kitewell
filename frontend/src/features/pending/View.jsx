import { useWalletSelector } from "../../walletStore.jsx";

/** The pending transaction queue of the connected account. */
export default function PendingView({ pendingError, pendingTransactions, onRefresh }) {
  const publicKey = useWalletSelector((state) => state.publicKey);
  return (
    <div className="section">
      <div className="section__row">
        <h2>Pending transactions</h2>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={onRefresh}
          disabled={!publicKey}
        >
          Refresh
        </button>
      </div>
      {!publicKey ? (
        <p className="muted">Connect Freighter to read the pending transaction queue.</p>
      ) : pendingError ? (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Pending queue</span>
          <p className="muted">{pendingError}</p>
        </div>
      ) : pendingTransactions.length ? (
        <ul className="balance-list">
          {pendingTransactions.map((tx) => (
            <li key={tx.hash} className="balance-row">
              <code>{tx.hash}</code>
              <span className="muted">Fee {tx.fee || "—"} · {tx.status}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No pending transactions.</p>
      )}
    </div>
  );
}
