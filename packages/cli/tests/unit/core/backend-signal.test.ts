/**
 * Backend signal helper (ticket la1kmhzlfbo368aor1497vnb).
 *
 * Pins the ONE shared shape every online task read/write emits: the three
 * JSON fields (`mode: "online"`, `board: {id, apiUrl}`, `localFile: false`)
 * and the one-line human tag.
 */
import { describe, it, expect } from "vitest";
import {
  onlineBackendFields,
  onlineModeTag,
  shortBoardId,
} from "../../../src/core/backend-signal.js";

describe("onlineBackendFields", () => {
  it("returns mode online, the full board ref, and localFile: false", () => {
    expect(
      onlineBackendFields({
        id: "o9qu6m9yr2e6ubpriyhxbfak",
        apiUrl: "https://app.vibeflow.tools",
      }),
    ).toEqual({
      mode: "online",
      board: {
        id: "o9qu6m9yr2e6ubpriyhxbfak",
        apiUrl: "https://app.vibeflow.tools",
      },
      localFile: false,
    });
  });

  it("never synthesises a missing board id to undefined", () => {
    expect(onlineBackendFields({ apiUrl: "https://app.vibeflow.tools" })).toEqual(
      {
        mode: "online",
        board: { id: "", apiUrl: "https://app.vibeflow.tools" },
        localFile: false,
      },
    );
  });
});

describe("shortBoardId / onlineModeTag", () => {
  it("truncates a long board id to 7 chars plus an ellipsis", () => {
    expect(shortBoardId("o9qu6m9yr2e6ubpriyhxbfak")).toBe("o9qu6m9…");
  });

  it("leaves a short board id untouched", () => {
    expect(shortBoardId("board-1")).toBe("board-1");
  });

  it("renders the one-line online tag", () => {
    expect(onlineModeTag({ id: "o9qu6m9yr2e6ubpriyhxbfak" })).toBe(
      "[online · board o9qu6m9… · no local file]",
    );
  });
});
