import { describe, expect, it } from "vitest";
import {
  CONTRACT_STATUS,
  canCallContract,
  contractStatusLabel,
  resolveContractStatus,
  rpcCallBlockReason,
} from "./contractStatus";

const CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

describe("resolveContractStatus with archive kinds", () => {
  it("keeps the instance status when the read only knows 'archived'", () => {
    expect(
      resolveContractStatus({ contractId: CONTRACT_ID, state: { archived: true } })
    ).toBe(CONTRACT_STATUS.ARCHIVED);
  });

  it("reports the code entry separately", () => {
    expect(
      resolveContractStatus({
        contractId: CONTRACT_ID,
        state: { archived: true, archivedKind: "code" },
      })
    ).toBe(CONTRACT_STATUS.CODE_ARCHIVED);
  });

  it("reports a data entry separately", () => {
    expect(
      resolveContractStatus({
        contractId: CONTRACT_ID,
        state: { archived: true, archivedKind: "entry" },
      })
    ).toBe(CONTRACT_STATUS.ENTRY_ARCHIVED);
  });

  it("still reports live when nothing archived", () => {
    expect(
      resolveContractStatus({ contractId: CONTRACT_ID, state: { archived: false } })
    ).toBe(CONTRACT_STATUS.LIVE);
  });
});

describe("labels and block reasons for each archive kind", () => {
  it("labels each archive state differently", () => {
    const labels = [
      contractStatusLabel(CONTRACT_STATUS.ARCHIVED),
      contractStatusLabel(CONTRACT_STATUS.CODE_ARCHIVED),
      contractStatusLabel(CONTRACT_STATUS.ENTRY_ARCHIVED),
    ];

    expect(new Set(labels).size).toBe(3);
  });

  it("gives each archive state its own sentence", () => {
    const reasons = [
      rpcCallBlockReason(CONTRACT_STATUS.ARCHIVED),
      rpcCallBlockReason(CONTRACT_STATUS.CODE_ARCHIVED),
      rpcCallBlockReason(CONTRACT_STATUS.ENTRY_ARCHIVED),
    ];

    expect(new Set(reasons).size).toBe(3);
    expect(reasons[1]).toMatch(/code entry/);
    expect(reasons[2]).toMatch(/data entry/);
  });

  it("blocks calls in every archive state", () => {
    for (const status of [
      CONTRACT_STATUS.ARCHIVED,
      CONTRACT_STATUS.CODE_ARCHIVED,
      CONTRACT_STATUS.ENTRY_ARCHIVED,
    ]) {
      expect(canCallContract(status)).toBe(false);
    }
  });
});
