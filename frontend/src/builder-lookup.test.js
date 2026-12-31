import { describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  canEndorseFromLookup,
  decodeBuilderName,
  decodeEndorsementCounts,
  describeBuilderLookup,
  lookupRegisteredBuilder,
  normalizeBuilderAddress,
} from "./builderLookup";

const REGISTERED = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const UNREGISTERED = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

/** Option<String>::Some(name) */
function someName(name) {
  return StellarSdk.nativeToScVal([name]);
}

/** Option<String>::None */
function noName() {
  return StellarSdk.nativeToScVal([]);
}

describe("normalizeBuilderAddress", () => {
  it("accepts a G… address and trims surrounding whitespace", () => {
    expect(normalizeBuilderAddress(`  ${REGISTERED}  `)).toBe(REGISTERED);
  });

  it("accepts a contract account's C… address", () => {
    const contract = "CAVBHYLI2EWICEZLMDDO5YYRSGDXFFHMDODMRXOXNGI2W7GDD4FIXJYZ";
    expect(normalizeBuilderAddress(contract)).toBe(contract);
  });

  it("rejects anything that is not a Stellar public key before the call", () => {
    expect(() => normalizeBuilderAddress("")).toThrow(/public key/);
    expect(() => normalizeBuilderAddress("CAAAA")).toThrow(/public key/);
    expect(() => normalizeBuilderAddress(undefined)).toThrow(/public key/);
  });
});

describe("decodeBuilderName", () => {
  it("reads Some(name) and treats None as unregistered", () => {
    expect(decodeBuilderName(someName("stellar-alice"))).toBe("stellar-alice");
    expect(decodeBuilderName(noName())).toBeNull();
    expect(decodeBuilderName(null)).toBeNull();
  });
});

describe("lookupRegisteredBuilder", () => {
  it("shows the stored name for a registered builder", async () => {
    const simulate = vi.fn(async () => someName("stellar-alice"));

    const result = await lookupRegisteredBuilder(simulate, REGISTERED);

    expect(simulate).toHaveBeenCalledWith(REGISTERED);
    expect(result).toEqual({
      address: REGISTERED,
      name: "stellar-alice",
      registered: true,
      label: "stellar-alice",
      received: 0,
      given: 0,
      hasEndorsed: false,
    });
  });

  it("shows a clear message for an unregistered address", async () => {
    const simulate = vi.fn(async () => noName());

    const result = await lookupRegisteredBuilder(simulate, UNREGISTERED);

    expect(result.registered).toBe(false);
    expect(result.name).toBeNull();
    expect(result.label).toBe("Not registered");
  });

  it("does not call the contract when the address is invalid", async () => {
    const simulate = vi.fn();

    await expect(lookupRegisteredBuilder(simulate, "not-an-address")).rejects.toThrow(
      /public key/
    );
    expect(simulate).not.toHaveBeenCalled();
  });

  it("labels a builder whose stored name is blank as unregistered", () => {
    expect(describeBuilderLookup(REGISTERED, "   ").label).toBe("Not registered");
  });

  it("shows removed by moderator with the reason for a blocked address", async () => {
    const simulate = vi.fn(async () => noName());
    const simulateRemoval = vi.fn(async () =>
      StellarSdk.nativeToScVal([
        {
          moderator: REGISTERED,
          reason: 2,
          ledger: 1234,
        },
      ])
    );

    const result = await lookupRegisteredBuilder(
      simulate,
      UNREGISTERED,
      simulateRemoval
    );

    expect(result.registered).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe(2);
    expect(result.label).toBe("removed by moderator (reason 2)");
  });
});

describe("decodeEndorsementCounts", () => {
  it("reads received and given from a struct, array, or ScVal", () => {
    expect(decodeEndorsementCounts({ received: 3, given: 1 })).toEqual({
      received: 3,
      given: 1,
    });
    expect(decodeEndorsementCounts([2, 4])).toEqual({ received: 2, given: 4 });
    expect(
      decodeEndorsementCounts(
        StellarSdk.nativeToScVal(
          { received: 5, given: 2 },
          { type: { received: ["symbol", "u32"], given: ["symbol", "u32"] } }
        )
      )
    ).toEqual({ received: 5, given: 2 });
    expect(decodeEndorsementCounts(null)).toEqual({ received: 0, given: 0 });
  });

  it("reads a value that is not a struct or array as zero", () => {
    expect(decodeEndorsementCounts("7")).toEqual({ received: 0, given: 0 });
    expect(decodeEndorsementCounts(7)).toEqual({ received: 0, given: 0 });
  });
});

describe("describeBuilderLookup endorsements", () => {
  it("carries the counts and the viewer's endorsement for a registered builder", () => {
    expect(
      describeBuilderLookup(REGISTERED, "cem", null, { received: 3, given: 1 }, true)
    ).toMatchObject({ registered: true, received: 3, given: 1, hasEndorsed: true });
  });

  it("shows no endorsements for an address removed by a moderator", () => {
    expect(
      describeBuilderLookup(REGISTERED, null, { reason: 2 }, { received: 3, given: 1 }, true)
    ).toMatchObject({ blocked: true, received: 0, given: 0, hasEndorsed: false });
  });
});

describe("canEndorseFromLookup", () => {
  const lookup = { address: UNREGISTERED, registered: true };

  it("allows a registered viewer to endorse a different registered builder", () => {
    expect(canEndorseFromLookup(REGISTERED, true, lookup)).toBe(true);
  });

  it("blocks self, unregistered viewers, and unregistered targets", () => {
    expect(canEndorseFromLookup(UNREGISTERED, true, lookup)).toBe(false);
    expect(canEndorseFromLookup(REGISTERED, false, lookup)).toBe(false);
    expect(
      canEndorseFromLookup(REGISTERED, true, {
        address: UNREGISTERED,
        registered: false,
      })
    ).toBe(false);
  });
});
