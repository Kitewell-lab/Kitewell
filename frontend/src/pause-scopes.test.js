import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LabAdminPanel from "./LabAdminPanel";
import {
  SCOPE_ALL,
  SCOPE_REGISTER,
  SCOPE_RENAME,
  decodePauseState,
  pauseButtonState,
} from "./pauseScopes";

describe("pause scope decoding", () => {
  it("decodes snake_case pause_state fields", () => {
    expect(
      decodePauseState({
        scopes: SCOPE_REGISTER | SCOPE_RENAME,
        until_register: 12,
        until_rename: 0,
        until_unregister: 0,
        until_all: 0,
      })
    ).toEqual({
      scopes: SCOPE_REGISTER | SCOPE_RENAME,
      untilRegister: 12,
      untilRename: 0,
      untilUnregister: 0,
      untilAll: 0,
    });
  });

  it("disables only the buttons whose scopes are active", () => {
    const buttons = pauseButtonState(
      {
        scopes: SCOPE_REGISTER,
        until_register: 0,
        until_rename: 0,
        until_unregister: 0,
        until_all: 0,
      },
      20
    );
    expect(buttons).toEqual({
      register: true,
      rename: false,
      unregister: false,
    });
  });

  it("treats a same-ledger expiry as not paused", () => {
    expect(
      pauseButtonState(
        {
          scopes: SCOPE_ALL,
          until_all: 40,
          until_register: 0,
          until_rename: 0,
          until_unregister: 0,
        },
        40
      )
    ).toEqual({
      register: false,
      rename: false,
      unregister: false,
    });
  });
});

describe("Lab admin pause scopes", () => {
  it("offers scope checkboxes and an optional expiry for the admin", () => {
    const markup = renderToStaticMarkup(
      createElement(LabAdminPanel, {
        adminState: { admin: "GADMIN", pendingAdmin: null },
        publicKey: "GADMIN",
        proposeAdminForm: { address: "" },
        setProposeAdminForm: () => {},
        onProposeAdmin: () => {},
        onAcceptAdmin: () => {},
        loading: "",
        Spinner: () => null,
        pauseForm: {
          register: true,
          rename: false,
          unregister: false,
          all: false,
          untilLedger: "",
        },
        setPauseForm: () => {},
        onSetPause: () => {},
        onClearPause: () => {},
      })
    );

    expect(markup).toContain("Pause register");
    expect(markup).toContain("Pause rename");
    expect(markup).toContain("Pause unregister");
    expect(markup).toContain("Pause all builder writes");
    expect(markup).toContain("Expiry ledger");
  });
});
