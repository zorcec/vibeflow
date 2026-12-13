/**
 * THE PRECEDENCE — `--filter-*` flag > machine file > user file > board >
 * shipped default (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn).
 *
 * This file exists because the lane's whole product IS the ordering: two
 * documents specified opposite rules for a session, and the resolution only
 * holds if one function owns the ladder and a test pins it rung by rung. The
 * two pairs that decide whether the product is what the ticket says:
 *
 *   - flag beats machine file   (an operator's one-off intent);
 *   - machine file beats board  (the file is the OVERRIDE — "no account, no
 *     server" is what it is for; a board that won would make it advisory).
 *
 * And the distinction the ticket calls out: a board answering `null` said
 * NOTHING. It must not override the machine file, and it must not be read as
 * "no filter at all" — the shipped default still applies underneath.
 *
 * Mutation not run (on-request only).
 */
import { describe, it, expect } from "vitest";

import {
  resolveNotificationFilter,
  SHIPPED_DEFAULT_FILTER,
} from "../../src/core/notifications-filter-config.js";

describe("resolveNotificationFilter — one test per rung", () => {
  it("RUNG 1 — a flag wins outright, and only for its own dimension", () => {
    const resolved = resolveNotificationFilter({
      flag: { actor: ["pi-a"] },
    });
    expect(resolved.filter).toEqual({
      status: ["!done", "!cancelled"],
      actor: ["pi-a"],
    });
    expect(resolved.sources).toEqual({ actor: "flag", status: "shipped" });
  });

  it("RUNG 1 over RUNG 2 — FLAG BEATS THE MACHINE FILE", () => {
    const resolved = resolveNotificationFilter({
      flag: { status: ["review"] },
      machineFile: { status: ["in-progress"], type: ["task.comment"] },
    });
    // The flagged dimension is the flag's; the file still supplies the rest.
    expect(resolved.filter).toEqual({
      status: ["review"],
      type: ["task.comment"],
    });
    expect(resolved.sources).toEqual({ status: "flag", type: "project" });
  });

  it("RUNG 2 — the machine file wins over the user file", () => {
    const resolved = resolveNotificationFilter({
      machineFile: { type: ["task.create"] },
      userFile: { type: ["task.comment"], actor: ["pi-b"] },
    });
    expect(resolved.filter).toEqual({
      status: ["!done", "!cancelled"],
      type: ["task.create"],
      actor: ["pi-b"],
    });
    expect(resolved.sources).toEqual({
      type: "project",
      actor: "user",
      status: "shipped",
    });
  });

  it("RUNG 2 over RUNG 4 — THE MACHINE FILE BEATS THE BOARD", () => {
    const resolved = resolveNotificationFilter({
      machineFile: { status: ["review"] },
      board: { status: ["in-progress"], type: ["task.comment"] },
    });
    // The file's dimension is the file's; the board supplies only what the
    // file is silent about. This is the ticket's order, and its whole point.
    expect(resolved.filter).toEqual({
      status: ["review"],
      type: ["task.comment"],
    });
    expect(resolved.sources).toEqual({ status: "project", type: "board" });
  });

  it("RUNG 3 — the user file wins over the board", () => {
    const resolved = resolveNotificationFilter({
      userFile: { actor: ["pi-a"] },
      board: { actor: ["pi-b"], status: ["review"] },
    });
    expect(resolved.filter).toEqual({
      actor: ["pi-a"],
      status: ["review"],
    });
    expect(resolved.sources).toEqual({ actor: "user", status: "board" });
  });

  it("RUNG 4 — the board applies when no flag and no file says anything", () => {
    const resolved = resolveNotificationFilter({
      board: { status: ["in-progress"], type: ["task.comment"] },
    });
    expect(resolved.filter).toEqual({
      status: ["in-progress"],
      type: ["task.comment"],
    });
    expect(resolved.sources).toEqual({ status: "board", type: "board" });
  });

  it("RUNG 5 — the shipped default is what an unspoken ladder means", () => {
    const resolved = resolveNotificationFilter({});
    expect(resolved.filter).toEqual(SHIPPED_DEFAULT_FILTER);
    expect(resolved.sources).toEqual({ status: "shipped" });
  });
});

describe("resolveNotificationFilter — `null` from the board means SILENCE, not `no filter`", () => {
  it("a null board does not override the machine file", () => {
    const resolved = resolveNotificationFilter({
      machineFile: { type: ["task.comment"] },
      board: null,
    });
    expect(resolved.filter).toEqual({
      status: ["!done", "!cancelled"],
      type: ["task.comment"],
    });
    expect(resolved.sources).toEqual({ type: "project", status: "shipped" });
  });

  it("a null board is not 'no filter at all' — the shipped default still applies", () => {
    const resolved = resolveNotificationFilter({ board: null });
    expect(resolved.filter).toEqual({
      status: ["!done", "!cancelled"],
    });
    expect(resolved.sources).toEqual({ status: "shipped" });
  });

  it("an ABSENT board rung (no board at all) answers exactly like a null one", () => {
    expect(resolveNotificationFilter({ machineFile: { type: ["verify"] } }).filter)
      .toEqual(resolveNotificationFilter({
        machineFile: { type: ["verify"] },
        board: null,
      }).filter);
    expect(resolveNotificationFilter({}).filter).toEqual(
      resolveNotificationFilter({ board: null }).filter,
    );
  });

  it("an explicit `[]` from a higher layer CLEARS the lower rung instead of exposing it", () => {
    const resolved = resolveNotificationFilter({
      machineFile: { status: [] },
      board: { status: ["review"] },
    });
    // Present-but-empty wins the rung (that is how a file clears a layer) and
    // emits nothing — the board value must NOT resurface underneath it.
    expect(resolved.filter).toEqual({});
    expect(resolved.sources).toEqual({});
  });
});

describe("resolveNotificationFilter — the bypass", () => {
  it("--no-filter honours NO layer: not the files, not the board, not the default", () => {
    const resolved = resolveNotificationFilter({
      bypass: true,
      machineFile: { type: ["task.comment"] },
      userFile: { type: ["task.verify"] },
      board: { status: ["review"] },
    });
    expect(resolved.filter).toEqual({});
    expect(resolved.sources).toEqual({});
  });

  it("--no-filter still honours a flag — the operator typed that value", () => {
    const resolved = resolveNotificationFilter({
      bypass: true,
      flag: { actor: ["pi-a"] },
      machineFile: { type: ["task.comment"] },
      board: { status: ["review"] },
    });
    expect(resolved.filter).toEqual({ actor: ["pi-a"] });
    expect(resolved.sources).toEqual({ actor: "flag" });
  });
});
