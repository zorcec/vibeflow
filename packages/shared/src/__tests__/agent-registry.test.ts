import { describe, expect, it } from "vitest";
import {
  AGENT_ERROR_CODES,
  AGENT_HARNESSES,
  AGENT_NAME_MAX,
  AGENT_ROLES,
  agentNameError,
  agentNameKey,
  agentWithPresenceSchema,
  createAgentSchema,
  notificationFilterFromSettings,
  parseAgentNotificationFilter,
  normalizeAgentName,
  resolveFrontDoor,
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
