import { timingSafeEqual } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";

const isAddress = (address) => typeof address === "string"
  && (StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address));

export function addRegistryRoutes(app, { indexer, network, adminToken }) {
  const withRegistry = (handler) => async (req, res) => {
    const requested = req.query.network ?? req.get("x-kitewell-network") ?? network;
    if (typeof requested !== "string" || requested.toUpperCase() !== network) {
      return res.status(400).json({ error: "Registry index is configured for another network" });
    }
    if (!indexer) return res.status(503).json({ error: "Registry index is not configured" });
    try {
      return await handler(req, res);
    } catch (error) {
      console.error("Registry index request failed", error.message);
      return res.status(503).json({ error: "Registry index is temporarily unavailable" });
    }
  };

  app.get("/api/registry/events", withRegistry(async (req, res) => {
    const { limit = "50", cursor, address, kind } = req.query;
    if (typeof limit !== "string" || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 200
        || (cursor !== undefined && typeof cursor !== "string")
        || (address !== undefined && !isAddress(address))
        || (kind !== undefined && !["register", "rename", "unregister", "paused"].includes(kind))) {
      return res.status(400).json({ error: "Invalid registry event query" });
    }
    const state = await indexer.read();
    const start = cursor ? state.events.findIndex((event) => event.id === cursor) + 1 : 0;
    if (cursor && start === 0) return res.status(400).json({ error: "Unknown event cursor" });
    const events = state.events.slice(start).filter((event) =>
      (!address || event.address === address) && (!kind || event.kind === kind));
    const page = events.slice(0, Number(limit));
    return res.json({
      events: page, cursor: events.length > page.length ? page.at(-1).id : null,
      gaps: state.gaps, nextLedger: state.nextLedger, snapshotLedger: state.snapshotLedger,
    });
  }));

  app.get(["/api/registry/builders", "/api/registry/builders/:address"], withRegistry(async (req, res) => {
    const { address } = req.params;
    if (address && !isAddress(address)) return res.status(400).json({ error: "Invalid builder address" });
    const state = await indexer.read();
    const coverage = { gaps: state.gaps, nextLedger: state.nextLedger, snapshotLedger: state.snapshotLedger };
    if (address) {
      const builder = state.builders.find((row) => row.address === address);
      return builder ? res.json({ builder, ...coverage })
        : res.status(404).json({ error: "Builder not found", ...coverage });
    }
    return res.json({ builders: state.builders, ...coverage });
  }));

  app.post("/api/registry/snapshot", withRegistry(async (req, res) => {
    if (!adminToken) return res.status(404).json({ error: "Registry refresh is disabled" });
    const supplied = Buffer.from(req.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${adminToken}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.status(401).json({ error: "Registry admin token required" });
    }
    const state = await indexer.refresh();
    return res.json({ snapshotLedger: state.snapshotLedger, gaps: state.gaps });
  }));
}
