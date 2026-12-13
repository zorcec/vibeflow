/**
 * The BOARD rung of the follower filter, read from the LOCAL twin
 * (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn).
 *
 * `.vibeflow/agents.json` is the local board's row store, so the same value the
 * hosted route serves as `notificationFilter` is derived here from
 * `settings.notify.filter`. What this file pins:
 *
 * - a row WITH a filter contributes it;
 * - a row with NONE answers `null` — "the board said nothing", never the
 *   shipped default and never "no filter";
 * - an ANONYMOUS read (no `$VIBEFLOW_ACTOR`) asks no board at all;
 * - an unreadable registry is a WARNING, not a dead follower, and never a
 *   silent claim that the board had nothing to say;
 * - a dimension this follower cannot apply (`agent`) is named, not ignored in
 *   silence — a dropped constraint WIDENS the feed.
 *
 * Mutation not run (on-request only).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveBoardNotificationFilter } from "../../src/core/notifications-filter-board.js";

let projectDir: string;
const realActor = process.env.VIBEFLOW_ACTOR;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-notif-board-"));
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
  if (realActor === undefined) delete process.env.VIBEFLOW_ACTOR;
  else process.env.VIBEFLOW_ACTOR = realActor;
});

/** A row as the registry stores it — the shape is the shared `AgentRow`. */
function writeRegistry(
  agents: Array<{ name: string; settings?: Record<string, unknown> }>,
): void {
  const now = "2026-12-13T00:00:00.000Z";
  writeFileSync(
    join(projectDir, ".vibeflow", "agents.json"),
    JSON.stringify({
      version: 1,
      agents: agents.map((agent, index) => ({
        id: `ag_${index}`,
        name: agent.name,
        role: "worker",
        harness: "pi",
        harnessVersion: null,
        notify: false,
        settings: agent.settings ?? {},
        createdAt: now,
        updatedAt: now,
      })),
    }),
    "utf8",
  );
}

describe("resolveBoardNotificationFilter — the local twin", () => {
  it("answers the row's filter for the CALLING agent, and only that agent", async () => {
    process.env.VIBEFLOW_ACTOR = "Ada";
    writeRegistry([
      { name: "Ada", settings: { notify: { filter: { type: ["task.comment"] } } } },
      { name: "Bo", settings: { notify: { filter: { status: ["review"] } } } },
    ]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.agent).toBe("Ada");
    expect(answer.source).toBe("local");
    expect(answer.filter).toEqual({ type: ["task.comment"] });
    expect(answer.warnings).toEqual([]);
  });

  it("matches the name case-insensitively — the same key the registry's uniqueness rule uses", async () => {
    process.env.VIBEFLOW_ACTOR = "  ADA ";
    writeRegistry([
      { name: "Ada", settings: { notify: { filter: { type: ["verify"] } } } },
    ]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.filter).toEqual({ type: ["verify"] });
  });

  it("a row with NO filter answers null — the board said nothing, no default substituted", async () => {
    process.env.VIBEFLOW_ACTOR = "Ada";
    writeRegistry([{ name: "Ada" }]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.filter).toBeNull();
    expect(answer.warnings).toEqual([]);
  });

  it("an agent with no ROW on the board contributes nothing, without inventing one", async () => {
    process.env.VIBEFLOW_ACTOR = "Ghost";
    writeRegistry([{ name: "Ada", settings: { notify: { filter: { type: ["verify"] } } } }]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.filter).toBeNull();
  });

  it("an ANONYMOUS read asks no board — no identity, no rung", async () => {
    delete process.env.VIBEFLOW_ACTOR;
    writeRegistry([
      { name: "Ada", settings: { notify: { filter: { type: ["task.comment"] } } } },
    ]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.agent).toBeNull();
    expect(answer.filter).toBeNull();
    expect(answer.warnings).toEqual([]);
  });

  it("an unreadable registry WARNS and leaves the follower running one rung lower", async () => {
    process.env.VIBEFLOW_ACTOR = "Ada";
    writeFileSync(join(projectDir, ".vibeflow", "agents.json"), "{not json", "utf8");
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    expect(answer.filter).toBeNull();
    expect(answer.warnings).toHaveLength(1);
    expect(answer.warnings[0]).toContain("AGENT_REGISTRY_UNREADABLE");
    expect(answer.warnings[0]).toContain("still apply");
  });

  it("names a dimension it cannot apply instead of silently DROPPING it", async () => {
    process.env.VIBEFLOW_ACTOR = "Ada";
    writeRegistry([
      {
        name: "Ada",
        settings: {
          notify: { filter: { agent: ["Bo"], type: ["task.comment"] } },
        },
      },
    ]);
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    // `agent` is the board's, not the follower config's (self-suppression owns
    // it), so it is refused BY NAME — the rest of the value still applies.
    expect(answer.filter).toEqual({ type: ["task.comment"] });
    expect(answer.warnings.join(" ")).toContain("`agent`");
  });

  it("a hand-edited row with a junk value is refused whole, never half-applied", async () => {
    process.env.VIBEFLOW_ACTOR = "Ada";
    writeFileSync(
      join(projectDir, ".vibeflow", "agents.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            id: "ag_0",
            name: "Ada",
            role: "worker",
            harness: "pi",
            harnessVersion: null,
            notify: false,
            settings: { notify: { filter: { type: 42 } } },
            createdAt: "2026-12-13T00:00:00.000Z",
            updatedAt: "2026-12-13T00:00:00.000Z",
          },
        ],
      }),
      "utf8",
    );
    const answer = await resolveBoardNotificationFilter({
      projectDir,
      target: "local",
    });
    // `notificationFilterFromSettings` reads a shape it does not understand as
    // "nothing stored" — narrowing back to the default, never widening.
    expect(answer.filter).toBeNull();
  });
});
