import { describe, expect, it } from "vitest";
import {
  AGENT_ERROR_CODES,
  AGENT_ERROR_STATUS,
  AGENT_HARNESSES,
  AGENT_MODEL_MAX,
  AGENT_NAME_MAX,
  AGENT_ROLES,
  AGENT_WIRE_FIELDS,
  agentAlreadyLiveRefusal,
  attachRegistration,
  defaultNotifyForRole,
  agentErrorStatus,
  agentModelError,
  agentModelFromSettings,
  agentNameError,
  agentNameKey,
  normalizeAgentModel,
  agentWithPresenceSchema,
  compareAgentsForList,
  liveAgentConflict,
  createAgentSchema,
  notificationFilterFromSettings,
  parseAgentNotificationFilter,
  normalizeAgentName,
  normalizeBoardBriefText,
  resolveFrontDoor,
  BOARD_BRIEF_MAX_CHARS,
  boardBriefSchema,
  serializeAgentRow,
  updateAgentSchema,
} from "../agent-registry";

describe("agent identity — a name is an identifier", () => {
  it("collapses whitespace and trims, so a copied name matches a typed one", () => {
    expect(normalizeAgentName("  Ana\u00a0\u00a0Lopez ")).toBe("Ana Lopez");
  });

  it("builds the index key case-insensitively", () => {
    expect(agentNameKey(" Ana  LOPEZ ")).toBe("ana lopez");
  });

  it("refuses an empty, over-long or invisible name — with a reason a human can read", () => {
    expect(agentNameError("   ")).toMatch(/empty/);
    expect(agentNameError("a".repeat(AGENT_NAME_MAX + 1))).toMatch(/at most/);
    expect(agentNameError("bad\u0000name")).toMatch(/control/);
    expect(agentNameError("Ana")).toBeNull();
  });
});

describe("the stored row has no presence", () => {
  it("adds live only on the wire, never to the row", () => {
    const base = {
      id: "a1",
      name: "Ana",
      role: "worker" as const,
      harness: "pi" as const,
      harnessVersion: "1.2.3",
      notify: true,
      settings: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(
      agentWithPresenceSchema.parse({
        ...base,
        live: false,
        notificationFilter: null,
      }).live,
    ).toBe(false);
    // A stored `live` would be the last-seen bug again: the wire schema accepts
    // it, the row schema has no such field at all.
    expect(Object.keys(createAgentSchema.shape)).not.toContain("live");
  });

  it("keeps the closed sets closed", () => {
    expect(AGENT_ROLES).toEqual(["orchestrator", "worker"]);
    expect(AGENT_HARNESSES).toEqual(["pi", "hosted", "custom"]);
    expect(AGENT_ERROR_CODES).toContain("ORCHESTRATOR_EXISTS");
    expect(AGENT_ERROR_CODES).toContain("ASSIGNED_TO_OTHER");
    expect(AGENT_ERROR_CODES).toContain("AGENT_NAME_INVALID");
    expect(AGENT_ERROR_CODES).toContain("AGENT_ALREADY_LIVE");
    // The LOCAL team cap (ticket qns74pma): a named refusal with its own code,
    // so no surface has to parse a sentence to learn the team is full.
    expect(AGENT_ERROR_CODES).toContain("LOCAL_TEAM_FULL");
    // The per-agent model validation refusal (ticket kgtbuivd15bds6rz4o2t1xdi).
    expect(AGENT_ERROR_CODES).toContain("AGENT_MODEL_INVALID");
  });

  it("decides ONE status per refusal code (item 6)", () => {
    // 409 means "something exists that you collided with"; invalid input is 422
    // and a missing row is 404. A code with no status here is a code two
    // surfaces can answer differently — the bug this map removes.
    expect(AGENT_ERROR_STATUS).toEqual({
      AGENT_NAME_INVALID: 422,
      AGENT_NAME_TAKEN: 409,
      ORCHESTRATOR_EXISTS: 409,
      AGENT_NOT_FOUND: 404,
      AGENT_STREAMING: 409,
      AGENT_ALREADY_LIVE: 409,
      ASSIGNED_TO_OTHER: 409,
      LOCAL_TEAM_FULL: 409,
      AGENT_MODEL_INVALID: 422,
    });
    for (const code of AGENT_ERROR_CODES) {
      expect(agentErrorStatus(code), `${code} must have a status`).toBe(
        AGENT_ERROR_STATUS[code],
      );
    }
  });
});

describe("the per-agent model — settings.model, derived onto the wire", () => {
  it("accepts provider/id, plain ids and :<thinking>, trimming only the edges", () => {
    for (const good of [
      "opencode-go/mimo-v2.6-flash",
      "mimo-v2.6-flash",
      "opencode-go/deepseek-v4.1-flash:max",
      "  provider/model  ",
    ]) {
      expect(agentModelError(good), good).toBeNull();
    }
    expect(normalizeAgentModel("  provider/model  ")).toBe("provider/model");
  });

  it("refuses empty, over-long, control characters and inner whitespace", () => {
    expect(agentModelError("   ")).toMatch(/empty/);
    expect(agentModelError("m".repeat(AGENT_MODEL_MAX + 1))).toMatch(/at most/);
    expect(agentModelError("bad\u0000model")).toMatch(/control/);
    expect(agentModelError("two tokens")).toMatch(/whitespace/);
    expect(agentModelError("two\ttokens")).toMatch(/control|whitespace/);
  });

  it("reads settings.model, answering null when absent or blank", () => {
    expect(agentModelFromSettings({ model: " provider/id " })).toBe("provider/id");
    expect(agentModelFromSettings({})).toBeNull();
    expect(agentModelFromSettings({ model: "   " })).toBeNull();
    expect(agentModelFromSettings({ model: 42 })).toBeNull();
    expect(agentModelFromSettings(null)).toBeNull();
  });

  it("serializes the model from settings on the wire, and absent is null not missing", () => {
    const base = {
      id: "ag_model",
      name: "Ada",
      role: "orchestrator" as const,
      harness: "pi" as const,
      harnessVersion: "1.5.0",
      notify: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const withModel = serializeAgentRow(
      { ...base, settings: { model: "opencode-go/mimo-v2.6-flash" } },
      true,
    );
    expect(withModel.model).toBe("opencode-go/mimo-v2.6-flash");
    expect(AGENT_WIRE_FIELDS).toContain("model");
    const without = serializeAgentRow({ ...base, settings: {} }, false);
    expect("model" in without).toBe(true);
    expect(without.model).toBeNull();
  });

  it("create and update inputs accept model (string or null to clear)", () => {
    expect(createAgentSchema.parse({ name: "Ada", model: "provider/id" }).model).toBe(
      "provider/id",
    );
    expect(updateAgentSchema.parse({ model: null }).model).toBeNull();
    expect(updateAgentSchema.parse({ model: "id" }).model).toBe("id");
  });
});

describe("the wire shape is enumerated ONCE (item 6)", () => {
  it("pins AGENT_WIRE_FIELDS against the schema, in BOTH directions", () => {
    // A new schema field that is not listed fails here; a listed field that has
    // no schema entry fails here. That is what stops the next field from landing
    // on one surface only (ticket broce76v).
    expect([...AGENT_WIRE_FIELDS].sort()).toEqual(
      Object.keys(agentWithPresenceSchema.shape).sort(),
    );
    // The create body may only name fields the wire actually carries — a field
    // the schema accepts but the row never answers is the other half of drift.
    expect([...AGENT_WIRE_FIELDS]).toEqual(
      expect.arrayContaining(Object.keys(createAgentSchema.shape)),
    );
  });

  it("serializes a row into exactly that set, in that order", () => {
    const wire = serializeAgentRow(
      {
        id: "ag_1",
        name: "Ada",
        role: "orchestrator",
        harness: "pi",
        harnessVersion: null,
        notify: true,
        settings: { notify: { filter: { status: "in-progress" } } },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      true,
    );
    expect(Object.keys(wire)).toEqual([...AGENT_WIRE_FIELDS]);
    // Derived, not stored: the board's filter rides along as a VALUE.
    expect(wire.notificationFilter).toEqual({ status: "in-progress" });
    expect(wire.live).toBe(true);
  });

  it("answers `notificationFilter: null` for a row that stores none — never absent", () => {
    const wire = serializeAgentRow(
      {
        id: "ag_2",
        name: "Bo",
        role: "worker",
        harness: "pi",
        harnessVersion: null,
        notify: false,
        settings: {},
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      false,
    );
    // "The board said nothing" is a VALUE, so a follower can tell it from a
    // surface that predates filters (a missing key is neither).
    expect("notificationFilter" in wire).toBe(true);
    expect(wire.notificationFilter).toBeNull();
  });
});

describe("row order — front door first, then name (item 6)", () => {
  const row = (name: string, role: "orchestrator" | "worker" = "worker") => ({
    name,
    role,
  });

  it("puts the orchestrator first, whatever its name", () => {
    const rows = [row("Ada"), row("zoe"), row("bo", "orchestrator")];
    expect(rows.sort(compareAgentsForList).map((r) => r.name)).toEqual([
      "bo",
      "Ada",
      "zoe",
    ]);
  });

  it("sorts by name case-insensitively and deterministically", () => {
    const rows = [row("zoe"), row("Bo"), row("ada")];
    expect(rows.sort(compareAgentsForList).map((r) => r.name)).toEqual([
      "ada",
      "Bo",
      "zoe",
    ]);
    // A total order: the comparator never returns 0 for two different spellings,
    // so two hosts cannot shuffle equal keys differently.
    expect(compareAgentsForList(row("Ada"), row("ada"))).not.toBe(0);
    expect(compareAgentsForList(row("Ada"), row("Ada"))).toBe(0);
  });
});

describe("create defaults never silently take the front door", () => {
  it("makes a worker unless told otherwise", () => {
    const parsed = createAgentSchema.parse({ name: "Bo" });
    expect(parsed.role).toBeUndefined();
  });

  it("refuses an empty update instead of accepting a no-op", () => {
    expect(updateAgentSchema.safeParse({}).success).toBe(false);
    expect(updateAgentSchema.safeParse({ name: "Bo" }).success).toBe(true);
  });
});

describe("front door — the registry wins, the seed only bootstraps", () => {
  it("prefers the orchestrator row", () => {
    expect(
      resolveFrontDoor({
        orchestrator: { id: "a1", name: "Ada" },
        frontAgent: "Stale",
        live: ["Stale"],
      }),
      // Presence rides along because the caller OBSERVED it: Ada is a row, and
      // the roster says she is not connected.
    ).toEqual({ id: "a1", name: "Ada", live: false });
  });

  it("carries observed presence for a row, and none at all when unobserved", () => {
    expect(
      resolveFrontDoor({ orchestrator: { id: "a1", name: "Ada" }, live: ["Ada"] }),
    ).toEqual({ id: "a1", name: "Ada", live: true });
    expect(resolveFrontDoor({ orchestrator: { id: "a1", name: "Ada" } })).toEqual({
      id: "a1",
      name: "Ada",
    });
  });

  it("never claims presence for a SEED — no row means nothing was observed", () => {
    expect(resolveFrontDoor({ frontAgent: "Bo", live: ["Bo"] })).toEqual({ name: "Bo" });
  });

  it("falls back to the seed when the registry has no orchestrator", () => {
    expect(resolveFrontDoor({ orchestrator: null, frontAgent: " Ada " })).toEqual({
      name: "Ada",
    });
  });

  it("never guesses from presence, and answers null when there is no decision", () => {
    expect(resolveFrontDoor({ live: ["SomeWorker"] })).toBeNull();
    expect(resolveFrontDoor({ frontAgent: "   ", live: ["X"] })).toBeNull();
  });
});

/**
 * The board's notification filter (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn).
 *
 * The rule this module owns is small and absolute: WHAT THE ROW STORES OR
 * NOTHING. No default is filled in, and a shape that is only half understood is
 * refused whole — a half-applied filter would WIDEN the feed the board asked to
 * narrow, while `null` merely falls back to the follower's own precedence.
 */
describe("the board's notification filter — read, never defaulted", () => {
  it("reads settings.notify.filter as stored", () => {
    expect(
      notificationFilterFromSettings({
        notify: { filter: { type: ["task.comment"], status: "in-progress" } },
      }),
    ).toEqual({ type: ["task.comment"], status: "in-progress" });
  });

  it("answers null for every kind of silence — absent settings, absent notify, absent filter", () => {
    expect(notificationFilterFromSettings(undefined)).toBeNull();
    expect(notificationFilterFromSettings(null)).toBeNull();
    expect(notificationFilterFromSettings({})).toBeNull();
    expect(notificationFilterFromSettings({ notify: true })).toBeNull();
    expect(notificationFilterFromSettings({ notify: { filter: null } })).toBeNull();
    // Deliberately NOT the shipped default (`!done`): "the board said nothing"
    // and "the board said the default" must stay different answers, or the
    // follower's precedence cannot tell when its own file is the override.
    expect(notificationFilterFromSettings({})).not.toEqual({ status: ["!done"] });
  });

  it("refuses a half-understood filter WHOLE rather than half-applying it", () => {
    expect(
      notificationFilterFromSettings({ notify: { filter: { type: 42 } } }),
    ).toBeNull();
    expect(
      notificationFilterFromSettings({
        notify: { filter: { type: ["task.comment", null] } },
      }),
    ).toBeNull();
    expect(parseAgentNotificationFilter(["type"])).toBeNull();
    expect(parseAgentNotificationFilter("type=task.comment")).toBeNull();
    // Keeping the readable dimension and dropping the broken one would widen
    // the read; nothing is kept.
    expect(
      parseAgentNotificationFilter({ type: ["verify"], status: {} }),
    ).toBeNull();
  });

  it("`{}` is a filter that narrows nothing — distinct from null on the row", () => {
    expect(notificationFilterFromSettings({ notify: { filter: {} } })).toEqual({});
  });
});

describe("the board brief — an artifact of the board, not a message (P5-1)", () => {
  it("trims the ends and keeps the author's markdown exactly", () => {
    const authored = "  What this board is.\n\n- v0 only\n- one front door\n";
    expect(normalizeBoardBriefText(authored)).toBe(
      "What this board is.\n\n- v0 only\n- one front door",
    );
    // Blank lines and indentation are the author's structure, not whitespace to
    // tidy: a reflow would edit their document on the way to the store.
    expect(normalizeBoardBriefText("a\n\n    indented\n")).toBe("a\n\n    indented");
  });

  it("empty is NULL — there is no blank brief, only no brief", () => {
    expect(normalizeBoardBriefText("")).toBeNull();
    expect(normalizeBoardBriefText(" \n\t ")).toBeNull();
  });

  it("the stored shape is text + updatedAt, and nothing else", () => {
    expect(boardBriefSchema.parse({ text: "x", updatedAt: "2026-12-12T00:00:00.000Z" })).toEqual({
      text: "x",
      updatedAt: "2026-12-12T00:00:00.000Z",
    });
    // No recipient, no sender, no read flag: a brief with a mailbox would be the
    // message store ADR-0008 item 7 forbids, wearing a different name.
    expect(Object.keys(boardBriefSchema.shape).sort()).toEqual(["text", "updatedAt"]);
    expect(boardBriefSchema.safeParse({ text: "" }).success).toBe(false);
  });

  it("an over-long brief is capped rather than refused (a limit, not a gate)", () => {
    const long = "x".repeat(BOARD_BRIEF_MAX_CHARS + 50);
    const normalized = normalizeBoardBriefText(long);
    expect(normalized).toHaveLength(BOARD_BRIEF_MAX_CHARS);
  });
});

describe("one name, one LIVE session (S12.2)", () => {
  const TTL = 90_000;
  const NOW = 1_000_000_000;

  it("refuses a SECOND registration for a name a live socket holds", () => {
    const refusal = liveAgentConflict({
      name: "Ada",
      holder: { harness: "pi", pid: 1479, lastSeen: NOW - 1_000, socketOpen: true },
      now: NOW,
      ttlMs: TTL,
      sameSocket: false,
    });
    expect(refusal?.code).toBe("AGENT_ALREADY_LIVE");
    // Which agent is live, and from where — only facts the holder reported.
    expect(refusal?.message).toContain('"Ada"');
    expect(refusal?.message).toContain("harness pi");
    expect(refusal?.message).toContain("pid 1479");
    // …and that the FIRST session keeps the name: the loser is told, not left
    // believing it is attached.
    expect(refusal?.message).toContain("keeps the name");
  });

  it("names no holder facts it was never given", () => {
    const refusal = liveAgentConflict({
      name: "Ada",
      holder: { lastSeen: NOW, socketOpen: true },
      now: NOW,
      ttlMs: TTL,
      sameSocket: false,
    });
    expect(refusal?.message).not.toContain("harness");
    expect(refusal?.message).not.toContain("pid");
    expect(refusal?.message).not.toMatch(/undefined|null/);
  });

  it("lets the SAME connection say hello again — one socket is one agent", () => {
    expect(
      liveAgentConflict({
        name: "Ada",
        holder: { harness: "pi", lastSeen: NOW, socketOpen: true },
        now: NOW,
        ttlMs: TTL,
        sameSocket: true,
      }),
    ).toBeNull();
  });

  it("frees the name when the transport is gone — presence is not a row", () => {
    // A half-closed socket cannot be streaming; blocking on it would lock the
    // name out of the machine that can actually serve it.
    expect(
      liveAgentConflict({
        name: "Ada",
        holder: { lastSeen: NOW, socketOpen: false },
        now: NOW,
        ttlMs: TTL,
        sameSocket: false,
      }),
    ).toBeNull();
  });

  it("frees the name of a registration that stopped heartbeating (the TTL)", () => {
    // The same TTL that already ends this agent's chats: a crashed laptop must
    // not hold its name forever.
    expect(
      liveAgentConflict({
        name: "Ada",
        holder: { lastSeen: NOW - TTL - 1, socketOpen: true },
        now: NOW,
        ttlMs: TTL,
        sameSocket: false,
      }),
    ).toBeNull();
    // …and one heartbeat inside the window still holds it.
    expect(
      liveAgentConflict({
        name: "Ada",
        holder: { lastSeen: NOW - TTL, socketOpen: true },
        now: NOW,
        ttlMs: TTL,
        sameSocket: false,
      })?.code,
    ).toBe("AGENT_ALREADY_LIVE");
  });

  it("says nothing about a name nobody holds", () => {
    expect(
      liveAgentConflict({ name: "Ada", holder: null, now: NOW, ttlMs: TTL, sameSocket: false }),
    ).toBeNull();
  });

  it("the refusal builder is the ONLY wording — both surfaces send this", () => {
    expect(agentAlreadyLiveRefusal("Bo", { harness: "pi", pid: 7 })).toEqual({
      code: "AGENT_ALREADY_LIVE",
      message:
        '"Bo" is already streaming on this board from harness pi, pid 7. ' +
        "One name is one agent: that session keeps the name, and this registration was refused.",
    });
  });
});

/**
 * AN AUTHENTICATED ATTACH REGISTERS THE AGENT (ticket x03nmltjryq5jlntv8mei).
 *
 * The decision both surfaces call. Each assertion here is a rule from the ticket,
 * and each one is a thing a surface could otherwise decide for itself — which is
 * how the two surfaces came to disagree about the wake default before.
 */
describe("attachRegistration — what an attach does to the registry", () => {
  const NEW = attachRegistration({
    name: "ada",
    existing: null,
    harness: "pi",
    harnessVersion: "1.6.2",
  });

  it("creates a WORKER — an attach never claims the front door", () => {
    expect(NEW.action).toBe("registered");
    expect(NEW.role).toBe("worker");
    // Not by convention: the only way to get an orchestrator here is a human
    // typing `--role orchestrator`, and the board still refuses a second one.
    expect(
      attachRegistration({ name: "x", existing: null, harness: "pi", harnessVersion: null })
        .role,
    ).toBe("worker");
  });

  it("mutes the new row by the BY-ROLE default, so it wakes nobody", () => {
    expect(NEW.notify).toBe(defaultNotifyForRole("worker"));
    expect(NEW.notify).toBe(false);
    // The map is the source, not a literal copied beside it: an orchestrator
    // created the same way follows, because that is what the role means.
    expect(
      attachRegistration({
        name: "boss",
        existing: null,
        harness: "pi",
        harnessVersion: null,
        role: "orchestrator",
      }).notify,
    ).toBe(defaultNotifyForRole("orchestrator"));
  });

  it("records the harness it measured on a new row", () => {
    expect(NEW.harness).toBe("pi");
    expect(NEW.harnessVersion).toBe("1.6.2");
    expect(NEW.refreshHarness).toBe(true);
  });

  it("says what happened, once, in the operator's words", () => {
    expect(NEW.line).toBe("registered ada (worker) — the board lists it now");
  });

  it("an EXISTING row is attached, and its role and notify are not touched", () => {
    const attached = attachRegistration({
      name: "Ada",
      existing: { role: "orchestrator", harness: "pi", harnessVersion: "1.0.0" },
      harness: "pi",
      harnessVersion: null,
    });
    expect(attached.action).toBe("attached");
    expect(attached.role).toBe("orchestrator");
    // `null` is the decision NOT to touch it — not "false", which would mute a
    // row a human woken.
    expect(attached.notify).toBeNull();
    expect(attached.line).toBe("attached as Ada");
  });

  it("refreshes a STALE harness/version, and leaves a matching one alone", () => {
    const stale = attachRegistration({
      name: "Ada",
      existing: { role: "worker", harness: "pi", harnessVersion: "1.0.0" },
      harness: "pi",
      harnessVersion: "1.6.2",
    });
    expect(stale.refreshHarness).toBe(true);
    expect(stale.harnessVersion).toBe("1.6.2");

    const same = attachRegistration({
      name: "Ada",
      existing: { role: "worker", harness: "pi", harnessVersion: "1.6.2" },
      harness: "pi",
      harnessVersion: "1.6.2",
    });
    expect(same.refreshHarness).toBe(false);
    expect(same.harnessVersion).toBe("1.6.2");

    // A DIFFERENT HARNESS is drift too, even with no version to report (P4-3).
    const swapped = attachRegistration({
      name: "Ada",
      existing: { role: "worker", harness: "custom", harnessVersion: null },
      harness: "pi",
      harnessVersion: null,
    });
    expect(swapped.refreshHarness).toBe(true);
    expect(swapped.harness).toBe("pi");
  });

  it("an UNMEASURED version never erases the one the row already knows", () => {
    const unknown = attachRegistration({
      name: "Ada",
      existing: { role: "worker", harness: "pi", harnessVersion: "1.6.2" },
      harness: "pi",
      harnessVersion: null,
    });
    expect(unknown.harnessVersion).toBe("1.6.2");
    expect(unknown.refreshHarness).toBe(false);
  });
});
