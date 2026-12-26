import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import SignerPlanPanel from "./SignerPlanPanel";

// Throwaway public keys used only as fixtures.
const owner = "GBCZGNQZNLKGIHMSDO5OGOGGRNO5TUXKRF65DV3IROWRTWURO5OVOXYD";
const cosigner = "GAM737WISAOINEA7MAXBUP6TCNRDNH7LK647G3I4OSQHBJ77FIPHHE26";
const sponsor = "GADI6Q5USCKKS63CCRKLHY2VNHK2CUSK7YKTZHSBKK7LJ5NEPMQB7SRZ";
const passphrase = StellarSdk.Networks.TESTNET;

const accountDetails = {
  id: owner,
  sequence: "100",
  thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
  signers: [
    { key: owner, weight: 1, type: "ed25519_public_key" },
    { key: cosigner, weight: 1, type: "ed25519_public_key", sponsor },
  ],
};

function render(props) {
  return renderToStaticMarkup(
    h(SignerPlanPanel, { networkPassphrase: passphrase, baseReserveInStroops: "5000000", ...props })
  );
}

describe("SignerPlanPanel", () => {
  it("asks for a wallet, then for the account", () => {
    expect(render({ publicKey: "", accountDetails: null })).toContain("Connect Freighter");
    expect(render({ publicKey: owner, accountDetails: null })).toContain("Load the account");
  });

  it("lists the current signers with type and sponsor and analyses each level", () => {
    const html = render({ publicKey: owner, accountDetails });
    expect(html).toContain("master key (you)");
    expect(html).toContain(`${cosigner.slice(0, 6)}…${cosigner.slice(-6)} · public key`);
    expect(html).toContain(`sponsored by ${sponsor.slice(0, 6)}`);
    expect(html).toContain("high threshold (now 2)");
    expect(html).toContain("After this change");
    expect(html).toContain("your key alone: no");
    // Nothing is planned yet, so there is nothing to sign and no lockout prompt.
    expect(html).not.toContain("Operations, in order");
    expect(html).not.toContain("Lockout");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sign and submit change<\/button>/);
  });
});
