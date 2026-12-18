/**
 * The local registry's rules, as tests (ticket q1mccsp5, kotpo37lb).
 *
 * Each block pins a refusal, because the safety of the whole epic rests on the
 * board refusing two "Ana"s and a second orchestrator — not on a UI that
 * happens not to offer it.
 */
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgentRegistryError,
  addAgent,
  agentsPath,
  findAgentByName,
  getOrchestrator,
  listAgents,
  promoteAgent,
  readRegistry,
  removeAgent,
  updateAgent,
} from "../../src/core/agents/registry";
import { PROTO_DIR } from "../../src/core/types";
import { seedAgentRow, seedAgentRows } from "../helpers/agents-seed";

function project(): string {
  return mkdtempSync(join(tmpdir(), "vf-agents-"));
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof AgentRegistryError) return err.code;
    return `threw:${(err as Error).message}`;
  }
  return "no-throw";
}

describe("reading a registry", () => {
  it("a project that never had an agent reads empty, not as an error", () => {
    expect(readRegistry(project()).agents).toEqual([]);
  });

  it("a corrupt file refuses to be silently replaced", () => {
    const dir = project();
    mkdirSync(join(dir, PROTO_DIR), { recursive: true });
    writeFileSync(agentsPath(dir), "{not json", "utf8");
    expect(() => readRegistry(dir)).toThrow(/not valid JSON/);
    // The write path must fail BEFORE touching the file — a reset would delete
    // agents a human created.
    expect(() => addAgent(dir, { name: "Ana" })).toThrow(/not valid JSON/);
    expect(readFileSync(agentsPath(dir), "utf8")).toBe("{not json");
  });

  it("a file with no agents array is refused rather than overwritten", () => {
    const dir = project();
    mkdirSync(join(dir, PROTO_DIR), { recursive: true });
    writeFileSync(agentsPath(dir), JSON.stringify({ version: 1 }), "utf8");
    expect(() => readRegistry(dir)).toThrow(/no "agents" array/);
  });
});

describe("adding an agent", () => {
  it("defaults to a worker that is MUTED, with no stored presence", () => {
    const dir = project();
    const row = addAgent(dir, { name: "Ana" });
    expect(row.role).toBe("worker");
    // By ROLE, not by surface: a worker is created muted, an orchestrator
    // woken (ticket d4ma9souslh44k6c7dy6wqh8 — this used to be a flat `true`,
    // which is exactly how the local and hosted writers came to disagree).
    expect(row.notify).toBe(false);
    expect(row.harness).toBe("pi");
    expect(row.harnessVersion).toBeNull();
    expect(Object.keys(row)).not.toContain("live");
    const onDisk = JSON.parse(readFileSync(agentsPath(dir), "utf8"));
    expect(onDisk.agents[0]).not.toHaveProperty("live");
  });

  it("normalises the name it stores, so the mention and the row agree", () => {
    const dir = project();
    const row = addAgent(dir, { name: "  Ana   Lopez " });
    expect(row.name).toBe("Ana Lopez");
    expect(findAgentByName(dir, "ana lopez")?.id).toBe(row.id);
  });

  it("refuses a second name that only differs by case or spacing", () => {
    const dir = project();
    addAgent(dir, { name: "Ana Lopez" });
    expect(code(() => addAgent(dir, { name: " ana  LOPEZ " }))).toBe("AGENT_NAME_TAKEN");
    expect(listAgents(dir)).toHaveLength(1);
  });

  it("refuses an empty or invisible name as INVALID — never as a conflict", () => {
    const dir = project();
    // `AGENT_NAME_INVALID` says what is wrong (the name ITSELF); the old answer
    // was `AGENT_NAME_TAKEN`, which tells a caller to pick another name when the
    // real problem is that it sent none — and the route turned that into a 409
    // (ticket broce76v).
    expect(code(() => addAgent(dir, { name: "   " }))).toBe("AGENT_NAME_INVALID");
    expect(code(() => addAgent(dir, { name: `a${"\u0000"}b` }))).toBe(
      "AGENT_NAME_INVALID",
    );
    expect(listAgents(dir)).toHaveLength(0);
  });

  it("orders the list front door first, then by name (case-insensitively)", () => {
    const dir = project();
    // Three rows on a board that is PAST the local cap: a grandfathered
    // registry (ticket qns74pma) — the cap refuses a new addition, it never
    // hides or deletes an existing one, so ordering must still work with more
    // than two.
    // Insertion order deliberately disagrees with the answer, so this cannot
    // pass by accident on write order.
    seedAgentRows(dir, [{ name: "zoe" }, { name: "Ada" }, { name: "front" }]);
    promoteAgent(dir, findAgentByName(dir, "front")!.id);
    expect(listAgents(dir).map((a) => a.name)).toEqual(["front", "Ada", "zoe"]);
    // Recasing must not move a row: the comparison is on the lowercased form.
    const dir2 = project();
    addAgent(dir2, { name: "bo" });
    addAgent(dir2, { name: "Ada" });
    expect(listAgents(dir2).map((a) => a.name)).toEqual(["Ada", "bo"]);
  });

  it("gives the two roles the two answers the hosted route gives", () => {
    const dir = project();
    // The hosted `POST /api/v0/agents` answers `notify ?? role === "orchestrator"`;
    // the local writer must say the same thing for the same act.
    expect(addAgent(dir, { name: "Lead", role: "orchestrator" }).notify).toBe(true);
    expect(addAgent(dir, { name: "Ada", role: "worker" }).notify).toBe(false);
    // An explicit value wins over the role default. A SECOND board, because the
    // local team is capped at two (ticket qns74pma) and this is about the
    // default, not about capacity.
    const explicit = project();
    expect(
      addAgent(explicit, { name: "Quiet", role: "worker", notify: true }).notify,
    ).toBe(true);
  });

  it("allows an orchestrator only on a board that has none", () => {
    const dir = project();
    const first = addAgent(dir, { name: "Ada", role: "orchestrator" });
    expect(first.role).toBe("orchestrator");
    expect(code(() => addAgent(dir, { name: "Bo", role: "orchestrator" }))).toBe(
      "ORCHESTRATOR_EXISTS",
    );
    // Nothing was written by the refused call.
    expect(listAgents(dir)).toHaveLength(1);
  });
});

describe("updating an agent", () => {
  it("renames, and re-checks the identity rule", () => {
    const dir = project();
    const ana = addAgent(dir, { name: "Ana" });
    addAgent(dir, { name: "Bo" });
    expect(updateAgent(dir, ana.id, { name: "Ana L" }).name).toBe("Ana L");
    expect(code(() => updateAgent(dir, ana.id, { name: "bo" }))).toBe("AGENT_NAME_TAKEN");
    // A rename to an UNUSABLE name is a validation refusal, not a conflict.
    expect(code(() => updateAgent(dir, ana.id, { name: "  " }))).toBe(
      "AGENT_NAME_INVALID",
    );
  });

  it("refuses to become orchestrator through a plain update (that is a promotion)", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    const bo = addAgent(dir, { name: "Bo" });
    expect(code(() => updateAgent(dir, bo.id, { role: "orchestrator" }))).toBe(
      "ORCHESTRATOR_EXISTS",
    );
    expect(getOrchestrator(dir)?.name).toBe("Ada");
  });

  it("refuses an unknown id instead of creating a row", () => {
    const dir = project();
    expect(code(() => updateAgent(dir, "nope", { name: "X" }))).toBe("AGENT_NOT_FOUND");
  });

  it("can turn notifications off without touching identity", () => {
    const dir = project();
    const row = addAgent(dir, { name: "Ana" });
    expect(updateAgent(dir, row.id, { notify: false }).notify).toBe(false);
    expect(findAgentByName(dir, "Ana")?.id).toBe(row.id);
  });
});

describe("promotion is a swap in one write", () => {
  it("demotes the previous orchestrator and keeps both ids and names", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada", role: "orchestrator" });
    const bo = addAgent(dir, { name: "Bo" });

    const promoted = promoteAgent(dir, bo.id);

    expect(promoted.role).toBe("orchestrator");
    const roles = Object.fromEntries(listAgents(dir).map((a) => [a.name, a.role]));
    expect(roles).toEqual({ Ada: "worker", Bo: "orchestrator" });
    // The demoted agent keeps its identity: assignments and chat follow the row.
    expect(listAgents(dir).find((a) => a.name === "Ada")?.id).toBe(ada.id);
    expect(getOrchestrator(dir)?.id).toBe(bo.id);
  });

  it("promoting an agent on a board with no orchestrator simply makes one", () => {
    const dir = project();
    const solo = addAgent(dir, { name: "Solo" });
    expect(promoteAgent(dir, solo.id).role).toBe("orchestrator");
    expect(listAgents(dir).filter((a) => a.role === "orchestrator")).toHaveLength(1);
  });

  it("refuses an unknown target", () => {
    const dir = project();
    expect(code(() => promoteAgent(dir, "ghost"))).toBe("AGENT_NOT_FOUND");
  });
});

describe("removal is explicit and reversible by re-adding", () => {
  it("removes by id or by name, and a missing target is an error", () => {
    const dir = project();
    const ana = addAgent(dir, { name: "Ana" });
    addAgent(dir, { name: "Bo" });
    expect(removeAgent(dir, "bo").name).toBe("Bo");
    expect(removeAgent(dir, ana.id).name).toBe("Ana");
    expect(listAgents(dir)).toHaveLength(0);
    expect(code(() => removeAgent(dir, "Ana"))).toBe("AGENT_NOT_FOUND");
  });

  it("allows removing the orchestrator — the board then has no front door", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    removeAgent(dir, "Ada");
    expect(getOrchestrator(dir)).toBeNull();
    expect(existsSync(agentsPath(dir))).toBe(true);
  });
});

/**
 * THE LOCAL TEAM CAP (owner, 2026-12-13; ticket qns74pma): one orchestrator +
 * one worker, refused by the WRITER the local `POST /api/v0/agents` goes
 * through, and grandfathered — a board that already holds more keeps every row.
 */
describe("the local team cap — one orchestrator + one worker", () => {
  it("refuses a THIRD agent with the named code, and says where the full team runs", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    addAgent(dir, { name: "Bo" });
    let refusal: AgentRegistryError | null = null;
    try {
      addAgent(dir, { name: "Cy" });
    } catch (err) {
      refusal = err as AgentRegistryError;
    }
    // A NAMED code, not a sentence: the CLI, the route and the panel can all
    // branch on it without parsing prose.
    expect(refusal?.code).toBe("LOCAL_TEAM_FULL");
    // The message names the cap AND the way out — a refusal that only says "no"
    // leaves the human with nothing to do next.
    expect(refusal?.message).toContain("one orchestrator + one worker");
    expect(refusal?.message).toContain("https://app.vibeflow.tools");
    // Nothing was written by the refused call.
    expect(listAgents(dir)).toHaveLength(2);
  });

  it("GRANDFATHERS a board that already holds three: 3 listed, a 4th refused", () => {
    const dir = project();
    // A pre-cap board (or a restored backup): three rows on disk already.
    seedAgentRows(dir, [
      { name: "Ada", role: "orchestrator" },
      { name: "Bo" },
      { name: "Cy" },
    ]);
    expect(listAgents(dir)).toHaveLength(3);
    expect(code(() => addAgent(dir, { name: "Dee" }))).toBe("LOCAL_TEAM_FULL");
    // The cap refuses an ADDITION; it never deletes or hides an existing row.
    expect(listAgents(dir).map((a) => a.name)).toEqual(
      expect.arrayContaining(["Ada", "Bo", "Cy"]),
    );
    expect(listAgents(dir)).toHaveLength(3);
  });

  it("opens up again when a row is removed", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    addAgent(dir, { name: "Bo" });
    expect(code(() => addAgent(dir, { name: "Cy" }))).toBe("LOCAL_TEAM_FULL");
    removeAgent(dir, "Bo");
    expect(addAgent(dir, { name: "Cy" }).name).toBe("Cy");
    expect(listAgents(dir)).toHaveLength(2);
  });
});

/**
 * THE PER-AGENT MODEL (ticket kgtbuivd15bds6rz4o2t1xdi): optional configuration
 * at `settings.model`, never a column, and the wire reads it through the one
 * shared builder. Validation is a NAMED refusal, not a generic write error.
 */
describe("per-agent model — settings.model", () => {
  it("addAgent stores model in settings.model and preserves other settings", () => {
    const dir = project();
    const row = addAgent(dir, {
      name: "Ada",
      role: "orchestrator",
      model: "  opencode-go/mimo-v2.6-flash  ",
      settings: { notify: { filter: { type: ["task.comment"] } } },
    });
    expect(row.settings.model).toBe("opencode-go/mimo-v2.6-flash");
    // Other settings keys survive the model write.
    expect(row.settings.notify).toEqual({ filter: { type: ["task.comment"] } });
    // Never a new row field / column: the stored row is unchanged otherwise.
    expect(row).not.toHaveProperty("model");
    // The wire derives it from settings on every read.
    const onDisk = JSON.parse(readFileSync(agentsPath(dir), "utf8"));
    expect(onDisk.agents[0].settings.model).toBe("opencode-go/mimo-v2.6-flash");
  });

  it("addAgent with model: null stores no model (harness default)", () => {
    const dir = project();
    const row = addAgent(dir, { name: "Bo", model: null });
    expect(row.settings).toEqual({});
    expect(String(readFileSync(agentsPath(dir), "utf8"))).not.toContain('"model"');
  });

  it("updateAgent sets and clears model without touching notify, role or other settings", () => {
    const dir = project();
    const row = addAgent(dir, {
      name: "Bo",
      notify: false,
      settings: { notify: { filter: { status: "in-progress" } } },
    });
    const set = updateAgent(dir, row.id, { model: "provider/id:high" });
    expect(set.settings.model).toBe("provider/id:high");
    expect(set.role).toBe("worker");
    expect(set.notify).toBe(false);
    expect(set.settings.notify).toEqual({ filter: { status: "in-progress" } });

    const cleared = updateAgent(dir, row.id, { model: null });
    expect(cleared.settings).toEqual({ notify: { filter: { status: "in-progress" } } });
    expect("model" in cleared.settings).toBe(false);
    expect(cleared.role).toBe("worker");
    expect(cleared.notify).toBe(false);
  });

  it("refuses an invalid model with AGENT_MODEL_INVALID and leaves the row alone", () => {
    const dir = project();
    const row = addAgent(dir, { name: "Ada", model: "provider/good" });
    for (const bad of ["   ", "x".repeat(121), "bad\u0000model", "two tokens"]) {
      expect(code(() => addAgent(project(), { name: "Bo", model: bad })), bad).toBe(
        "AGENT_MODEL_INVALID",
      );
      expect(code(() => updateAgent(dir, row.id, { model: bad })), bad).toBe(
        "AGENT_MODEL_INVALID",
      );
    }
    expect(findAgentByName(dir, "Ada")?.settings.model).toBe("provider/good");
  });
});
