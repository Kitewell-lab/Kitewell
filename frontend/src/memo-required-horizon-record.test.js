import { beforeEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { MEMO_REQUIRED_DATA_KEY, checkMemoRequired, clearMemoRequiredCache } from "./memoRequired";

const DESTINATION = StellarSdk.Keypair.random().publicKey();

beforeEach(() => {
  clearMemoRequiredCache();
});

/**
 * The SDK's Horizon account response carries the data entries in `data_attr`
 * and exposes `data` as a loader for one entry, which requests
 * `/accounts/{id}/data/{key}` and rejects with 404 when called without a key.
 */
describe("checkMemoRequired with a Horizon account response", () => {
  it("does not call the data loader when data_attr has no memo flag", async () => {
    const data = vi.fn(() => Promise.reject(new Error("Not Found")));
    const server = { loadAccount: vi.fn(async () => ({ id: DESTINATION, data_attr: {}, data })) };

    const result = await checkMemoRequired(DESTINATION, { server });

    expect(result).toMatchObject({ memoRequired: false, accountExists: true });
    expect(data).not.toHaveBeenCalled();
  });

  it("still reads the flag from data_attr next to a data loader", async () => {
    const data = vi.fn(() => Promise.reject(new Error("Not Found")));
    const server = {
      loadAccount: vi.fn(async () => ({ id: DESTINATION, data_attr: { [MEMO_REQUIRED_DATA_KEY]: "MQ==" }, data })),
    };

    expect(await checkMemoRequired(DESTINATION, { server })).toMatchObject({ memoRequired: true });
    expect(data).not.toHaveBeenCalled();
  });

  it("keeps reading a data() object on shapes without data_attr", async () => {
    const server = {
      loadAccount: vi.fn(async () => ({ id: DESTINATION, data: () => ({ [MEMO_REQUIRED_DATA_KEY]: "MQ==" }) })),
    };

    expect(await checkMemoRequired(DESTINATION, { server })).toMatchObject({ memoRequired: true });
  });
});
