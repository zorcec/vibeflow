/**
 * The local registry API (ADR-0008; tickets kotpo37lb, bbhdhsx2, kd7tccvr).
 *
 * Exercised at the HANDLER level with a real project directory: the claim that
 * matters is not "express can route" but "the payload is the shared contract"
 * and "the three refusals fire". `/api/agents` and the v0 table mount these same
 * handlers, so a test here covers both paths.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { AGENT_WIRE_FIELDS, agentErrorStatus, listAgentsResponseSchema } from "@vibeflow-tools/shared";
import { createAgentRoutes } from "../../../src/server/agents-api";
import { addAgent, listAgents } from "../../../src/core/agents/registry";
import { createTask, listTasks, updateTask } from "../../../src/core/tasks";
import { seedAgentRows } from "../../helpers/agents-seed";

function project(): string {
  return mkdtempSync(join(tmpdir(), "vf-agents-api-"));
}

/** Minimal express stand-ins: the handlers only read body/params and write json. */
function fakeRes() {
  const out: { status: number; body: unknown } = { status: 200, body: undefined };
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
  } as unknown as Response;
  return { res, out };
}

const req = (body?: unknown, agentId?: string): Request =>
  ({ body, params: agentId ? { agentId } : {} }) as unknown as Request;

describe("GET /api/v0/agents — the shape both surfaces share", () => {
  it("answers the shared contract, with presence computed and no stored live flag", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    const parsed = listAgentsResponseSchema.parse(out.body);
    expect(parsed.orchestrator).toBe("Ada");
    expect(parsed.agents.map((a) => a.name)).toEqual(["Ada"]);
    // live is false because nothing is streaming — a computed fact, not a column.
    expect(parsed.agents[0]?.live).toBe(false);
    expect(Object.keys(out.body as object).sort()).toEqual([
      "agents",
      "frontDoor",
      "orchestrator",
    ]);
  });

  it("answers ONE field set per row — the shared AGENT_WIRE_FIELDS, in order", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    const rows = (out.body as { agents: Record<string, unknown>[] }).agents;
    // The SET and the ORDER, from the single enumeration in shared. A field that
    // lands on one surface only (the hosted route had `notificationFilter` while
    // this one spread the raw row and dropped it) fails HERE (ticket broce76v).
    expect(Object.keys(rows[0] ?? {})).toEqual([...AGENT_WIRE_FIELDS]);
    expect(AGENT_WIRE_FIELDS).toContain("notificationFilter");
  });

  it("orders rows FRONT DOOR FIRST, then by name — the contract, not an accident", () => {
    const dir = project();
    // A GRANDFATHERED registry: three rows on disk, past the local cap (ticket
    // qns74pma). The cap refuses a new addition; it never hides one, so the
    // served order must still be stated for more than two.
    seedAgentRows(dir, [
      { name: "zoe" },
      { name: "Ada" },
      { name: "front", role: "orchestrator" },
    ]);
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    const names = (out.body as { agents: { name: string }[] }).agents.map((a) => a.name);
    expect(names).toEqual(["front", "Ada", "zoe"]);
    // The first row IS the front door — the reason the order exists at all.
    expect((out.body as { orchestrator: string }).orchestrator).toBe(names[0]);
  });

  it("carries the front door, falling back to the config seed", async () => {
    const dir = project();
    const { writeConfig, readConfig } = await import("../../../src/core/config");
    writeConfig(dir, { ...readConfig(dir), frontAgent: "Bo" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    expect((out.body as { frontDoor: unknown }).frontDoor).toEqual({ name: "Bo" });
    expect((out.body as { orchestrator: unknown }).orchestrator).toBeNull();
  });

  it("carries the board's NOTIFICATION FILTER, derived from settings.notify.filter (P3-2)", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada" });
    addAgent(dir, { name: "Bo" });
    createAgentRoutes(dir).patchAgent(
      req({ settings: { notify: { filter: { type: ["task.comment"], status: "in-progress" } } } }, ada.id),
      fakeRes().res,
    );
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    const parsed = listAgentsResponseSchema.parse(out.body);
    const rows = parsed.agents as Array<{
      name: string;
      notificationFilter: unknown;
    }>;
    expect(rows.find((r) => r.name === "Ada")?.notificationFilter).toEqual({
      type: ["task.comment"],
      status: "in-progress",
    });
    // The local twin of the hosted field: a row that stores none answers NULL —
    // never the shipped default, because the follower's precedence has to be
    // able to tell "the board said nothing" from "the board said the default".
    expect(rows.find((r) => r.name === "Bo")?.notificationFilter).toBeNull();
    expect(Object.keys(out.body as object).sort()).toEqual([
      "agents",
      "frontDoor",
      "orchestrator",
    ]);
  });

  it("carries the harness VERSION on the wire — a row fact, not presence (P4-3)", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", harnessVersion: "1.5.0" });
    addAgent(dir, { name: "Bo" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).getAgents(req(), res);
    const parsed = listAgentsResponseSchema.parse(out.body);
    const rows = parsed.agents as Array<{
      name: string;
      harnessVersion: string | null;
      live: boolean;
    }>;
    expect(rows.find((r) => r.name === "Ada")?.harnessVersion).toBe("1.5.0");
    // An unmeasured row answers NULL (its own "unknown"), never a fake number
    // and never `true`-ish presence — the version must not be read as liveness.
    expect(rows.find((r) => r.name === "Bo")?.harnessVersion).toBeNull();
    expect(rows.every((r) => r.live === false)).toBe(true);
  });
});

describe("POST — a duplicate or a second orchestrator is a named refusal", () => {
  it("refuses a THIRD agent as 409 LOCAL_TEAM_FULL, through the shared status map", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    addAgent(dir, { name: "Bo" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Cy" }), res);
    // The local cap is the board's, so the ROUTE answers it — never the panel.
    // 409 comes from `AGENT_ERROR_STATUS`, not from this route choosing one.
    expect(out.status).toBe(agentErrorStatus("LOCAL_TEAM_FULL"));
    expect(out.status).toBe(409);
    const body = out.body as { code: string; error: string };
    expect(body.code).toBe("LOCAL_TEAM_FULL");
    expect(body.error).toContain("https://app.vibeflow.tools");
    expect(listAgents(dir)).toHaveLength(2);
  });

  it("refuses a BLANK name 422 AGENT_NAME_INVALID — invalid input, not a conflict", () => {
    const dir = project();
    addAgent(dir, { name: "Ada" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "   " }), res);
    // 409 claimed "something already exists" about a request that collided with
    // nothing, and `AGENT_NAME_TAKEN` told the caller to pick another name when
    // the real problem was that it sent none (ticket broce76v).
    expect(out.status).toBe(422);
    expect((out.body as { code: string }).code).toBe("AGENT_NAME_INVALID");
    // The status comes from the shared map, so it cannot drift from hosted again.
    expect(agentErrorStatus("AGENT_NAME_INVALID")).toBe(422);
    expect(agentErrorStatus("AGENT_NAME_TAKEN")).toBe(409);
    expect(listAgents(dir)).toHaveLength(1);
  });

  it("answers the full wire field set on CREATE, not the stored row", () => {
    const dir = project();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Ana" }), res);
    expect(out.status).toBe(201);
    // Same set and same order as the list answer and the hosted row: the create
    // answer used to be the raw row plus `live`, so `notificationFilter` was
    // present on GET and absent on POST for the same agent (probe 1/2).
    expect(Object.keys(out.body as object)).toEqual([...AGENT_WIRE_FIELDS]);
    expect((out.body as { notificationFilter: unknown }).notificationFilter).toBeNull();
  });

  it("creates a worker MUTED — the same default the hosted route gives", () => {
    const dir = project();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Ana" }), res);
    expect(out.status).toBe(201);
    expect((out.body as { role: string; notify: boolean }).role).toBe("worker");
    // By role, not by surface (ticket d4ma9souslh44k6c7dy6wqh8): the hosted
    // route answers `notify ?? role === "orchestrator"`, so this twin must too.
    expect((out.body as { notify: boolean }).notify).toBe(false);
  });

  it("creates an orchestrator WOKEN, and an explicit notify still wins", () => {
    const dir = project();
    const first = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Lead", role: "orchestrator" }), first.res);
    expect(first.out.status).toBe(201);
    expect((first.out.body as { notify: boolean }).notify).toBe(true);

    const other = project();
    const explicit = fakeRes();
    createAgentRoutes(other).postAgents(
      req({ name: "Woken", role: "worker", notify: true }),
      explicit.res,
    );
    expect((explicit.out.body as { notify: boolean }).notify).toBe(true);
  });

  it("refuses a case-insensitive duplicate with AGENT_NAME_TAKEN", () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: " ana " }), res);
    expect(out.status).toBe(409);
    expect((out.body as { code: string }).code).toBe("AGENT_NAME_TAKEN");
    expect(listAgents(dir)).toHaveLength(1);
  });

  it("refuses a second orchestrator with ORCHESTRATOR_EXISTS", () => {
    const dir = project();
    addAgent(dir, { name: "Ada", role: "orchestrator" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Bo", role: "orchestrator" }), res);
    expect(out.status).toBe(409);
    expect((out.body as { code: string }).code).toBe("ORCHESTRATOR_EXISTS");
  });

  it("refuses a malformed body instead of writing a nameless row", () => {
    const dir = project();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "" }), res);
    expect(out.status).toBe(422);
    expect(listAgents(dir)).toHaveLength(0);
  });
});

describe("PATCH — promotion is a swap, and a rename re-checks identity", () => {
  it("promotes and demotes in one write", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada", role: "orchestrator" });
    const bo = addAgent(dir, { name: "Bo" });
    const { res } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ role: "orchestrator" }, bo.id), res);
    const roles = Object.fromEntries(listAgents(dir).map((a) => [a.name, a.role]));
    expect(roles).toEqual({ Ada: "worker", Bo: "orchestrator" });
    expect(listAgents(dir).find((a) => a.name === "Ada")?.id).toBe(ada.id);
  });

  it("refuses a rename onto an existing name", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada" });
    addAgent(dir, { name: "Bo" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ name: "bo" }, ada.id), res);
    expect(out.status).toBe(409);
    expect((out.body as { code: string }).code).toBe("AGENT_NAME_TAKEN");
  });

  it("answers the same field set on PATCH, so the field cannot depend on the verb", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ notify: true }, ada.id), res);
    expect(out.status).toBe(200);
    expect(Object.keys(out.body as object)).toEqual([...AGENT_WIRE_FIELDS]);
  });

  it("404s an unknown agent rather than inventing one", () => {
    const dir = project();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ notify: false }, "ghost"), res);
    expect(out.status).toBe(404);
    expect((out.body as { code: string }).code).toBe("AGENT_NOT_FOUND");
  });
});

describe("DELETE — releases tickets, and the removal says how many", () => {
  it("clears the agent's tickets and reports the count", () => {
    const dir = project();
    const ana = addAgent(dir, { name: "Ana" });
    const t1 = createTask(dir, { title: "one" });
    const t2 = createTask(dir, { title: "two" });
    updateTask(dir, t1.id, { agent: "Ana" });
    updateTask(dir, t2.id, { agent: "Ana" });
    const { res, out } = fakeRes();
    createAgentRoutes(dir).deleteAgent(req(undefined, ana.id), res);
    expect(out.body).toEqual({ removed: "Ana", unassigned: 2 });
    expect(listTasks(dir).every((t) => t.agent === undefined)).toBe(true);
    expect(listAgents(dir)).toHaveLength(0);
  });

  it("404s a name that was never registered", () => {
    const dir = project();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).deleteAgent(req(undefined, "Ana"), res);
    expect(out.status).toBe(404);
  });
});

describe("per-agent model on the local v0 route", () => {
  it("POST accepts model and the GET row answers it on the wire", () => {
    const dir = project();
    const created = fakeRes();
    createAgentRoutes(dir).postAgents(
      req({ name: "Ada", model: "opencode-go/mimo-v2.6-flash" }),
      created.res,
    );
    expect(created.out.status).toBe(201);
    expect((created.out.body as { model: unknown }).model).toBe(
      "opencode-go/mimo-v2.6-flash",
    );
    // Stored at settings.model, never a column.
    expect(listAgents(dir)[0]?.settings.model).toBe("opencode-go/mimo-v2.6-flash");
    expect(listAgents(dir)[0]).not.toHaveProperty("model");

    const listed = fakeRes();
    createAgentRoutes(dir).getAgents(req(), listed.res);
    const parsed = listAgentsResponseSchema.parse(listed.out.body);
    expect(parsed.agents[0]?.model).toBe("opencode-go/mimo-v2.6-flash");
  });

  it("PATCH sets and clears the model, preserving notify and the filter", () => {
    const dir = project();
    const ada = addAgent(dir, {
      name: "Ada",
      role: "orchestrator",
      settings: { notify: { filter: { status: "in-progress" } } },
    });
    const set = fakeRes();
    createAgentRoutes(dir).patchAgent(
      req({ model: "provider/id:max" }, ada.id),
      set.res,
    );
    expect((set.out.body as { model: unknown }).model).toBe("provider/id:max");
    expect(listAgents(dir)[0]?.notify).toBe(true);
    expect(listAgents(dir)[0]?.settings.notify).toEqual({
      filter: { status: "in-progress" },
    });

    const cleared = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ model: null }, ada.id), cleared.res);
    expect((cleared.out.body as { model: unknown }).model).toBeNull();
    expect("model" in (listAgents(dir)[0]?.settings ?? {})).toBe(false);
  });

  it("a bad model is 422 AGENT_MODEL_INVALID through the shared status map", () => {
    const dir = project();
    const ada = addAgent(dir, { name: "Ada" });
    for (const bad of ["  ", "two tokens", "bad\u0000model", "m".repeat(121)]) {
      const { res, out } = fakeRes();
      createAgentRoutes(dir).patchAgent(req({ model: bad }, ada.id), res);
      expect(out.status).toBe(agentErrorStatus("AGENT_MODEL_INVALID"));
      expect(out.status).toBe(422);
      expect((out.body as { code: string }).code).toBe("AGENT_MODEL_INVALID");
    }
    const post = fakeRes();
    createAgentRoutes(dir).postAgents(req({ name: "Bo", model: " " }), post.res);
    expect(post.out.status).toBe(422);
    expect((post.out.body as { code: string }).code).toBe("AGENT_MODEL_INVALID");
  });
});

describe("PATCH notificationFilter — the local twin of the hosted field (d7hb4f5i)", () => {
  /**
   * A row carrying a model AND an unrelated settings key, so a write that
   * REPLACED the blob would lose them both and the test could not pass by
   * accident. This is the acceptance line the ticket's premise got wrong: the
   * local PATCH accepts `settings`, but `settings` is a full replacement.
   */
  const seeded = (): { dir: string; id: string } => {
    const dir = project();
    const ada = addAgent(dir, {
      name: "Ada",
      settings: { model: "provider/id:max", timezone: "Europe/Zagreb" },
    });
    return { dir, id: ada.id };
  };

  it("stores the filter at settings.notify.filter by DEEP-MERGE — the model survives", () => {
    const { dir, id } = seeded();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(
      req({ notificationFilter: { type: ["task.comment"], status: "in-progress" } }, id),
      res,
    );
    expect(out.status).toBe(200);
    // The SERVER's own read-back, on the wire field both boards answer.
    expect((out.body as { notificationFilter: unknown }).notificationFilter).toEqual({
      type: ["task.comment"],
      status: "in-progress",
    });
    expect((out.body as { model: unknown }).model).toBe("provider/id:max");
    // `settings` was never sent as a whole, so nothing in it was replaced —
    // the filter went INTO the existing blob.
    expect(listAgents(dir)[0]?.settings).toEqual({
      model: "provider/id:max",
      timezone: "Europe/Zagreb",
      notify: { filter: { type: ["task.comment"], status: "in-progress" } },
    });
  });

  it("clearing ONE dimension leaves the model and the other dimensions intact", () => {
    const { dir, id } = seeded();
    const routes = createAgentRoutes(dir);
    const set = fakeRes();
    routes.patchAgent(
      req({ notificationFilter: { type: "task.comment", status: "in-progress" } }, id),
      set.res,
    );
    expect(set.out.status).toBe(200);

    const cleared = fakeRes();
    routes.patchAgent(req({ notificationFilter: { status: "in-progress" } }, id), cleared.res);
    expect(cleared.out.status).toBe(200);
    expect((cleared.out.body as { notificationFilter: unknown }).notificationFilter).toEqual({
      status: "in-progress",
    });
    expect(listAgents(dir)[0]?.settings).toEqual({
      model: "provider/id:max",
      timezone: "Europe/Zagreb",
      notify: { filter: { status: "in-progress" } },
    });
  });

  it("clearing the LAST dimension answers null and still keeps the model", () => {
    const { dir, id } = seeded();
    const routes = createAgentRoutes(dir);
    const set = fakeRes();
    routes.patchAgent(req({ notificationFilter: { status: "in-progress" } }, id), set.res);
    expect(set.out.status).toBe(200);

    const cleared = fakeRes();
    routes.patchAgent(req({ notificationFilter: null }, id), cleared.res);
    expect(cleared.out.status).toBe(200);
    expect((cleared.out.body as { notificationFilter: unknown }).notificationFilter).toBeNull();
    // The key is REMOVED, not stored as null, and the rest of the blob is whole.
    expect(listAgents(dir)[0]?.settings).toEqual({
      model: "provider/id:max",
      timezone: "Europe/Zagreb",
    });
  });

  it("refuses an unknown dimension BY NAME — 400 INVALID_FILTER, nothing written", () => {
    const { dir, id } = seeded();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ notificationFilter: { bogus: "x" } }, id), res);
    expect(out.status).toBe(400);
    expect((out.body as { code: string }).code).toBe("INVALID_FILTER");
    expect(JSON.stringify(out.body)).toContain("unknown dimension");
    expect(JSON.stringify(out.body)).toContain("bogus");
    // The refusal names the accepted vocabulary, like the hosted route.
    expect(JSON.stringify(out.body)).toContain("taskId");
    expect(listAgents(dir)[0]?.settings).toEqual({
      model: "provider/id:max",
      timezone: "Europe/Zagreb",
    });
  });

  it("refuses BOTH spellings of one filter in one body instead of picking a winner", () => {
    const { dir, id } = seeded();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(
      req(
        {
          settings: { notify: { filter: { status: "in-progress" } } },
          notificationFilter: { status: "in-progress" },
        },
        id,
      ),
      res,
    );
    expect(out.status).toBe(400);
    expect((out.body as { code: string }).code).toBe("INVALID_FILTER");
    // NEITHER spelling was applied.
    expect(listAgents(dir)[0]?.settings).toEqual({
      model: "provider/id:max",
      timezone: "Europe/Zagreb",
    });
  });

  it("a filter-ONLY body is an update, not `Nothing to update.`", () => {
    const { dir, id } = seeded();
    const { res, out } = fakeRes();
    createAgentRoutes(dir).patchAgent(req({ notificationFilter: { status: "todo" } }, id), res);
    expect(out.status).toBe(200);
    expect((out.body as { notificationFilter: unknown }).notificationFilter).toEqual({
      status: "todo",
    });
    expect((out.body as { model: unknown }).model).toBe("provider/id:max");
  });
});
