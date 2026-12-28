/**
 * `steer_agent` — the POLICY half, without a socket (ADR-0008 item 7; ticket
 * kr4dkgqumwwfegvmacq2w7tx).
 *
 * Every acceptance line this ticket is judged by is a refusal or a degradation,
 * so they are asserted here as pure functions over a real `.vibeflow/` board
 * (registry + config + ticket store) and a FAKE transport that records what
 * would have been sent. The live half — the board relaying into a real socket —
 * is `tests/integration/stream-socket.test.ts`.
 *
 * The lines, in the ticket's own order:
 *  1. a non-live target answers with the BOARD ACTS and writes nothing;
 *  2. non-downward is refused BY NAME (worker → orchestrator AND worker → peer);
 *  3. input-disabled is refused with its own name;
 *  4. a second steer in the same turn does not queue up;
 *  5. a pure correction touches no ticket, and a scope steer must name a ticket
 *     the target already owns.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planSteer, steerAgentCall, STEER_LOCAL_PATH } from "../../src/core/agents/steer.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { seedAgentRow } from "../helpers/agents-seed.js";
import { assignTaskToAgent } from "../../src/core/agents/assignments.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { createTask } from "../../src/core/operations.js";
import type { OperationContext } from "../../src/core/operations.js";

let projectDir: string;
let ctx: OperationContext;

/** Every hit on the fake board, in order. */
interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

/** A board that answers with a fixed status/body, or throws (not running). */
function board(
  answer: { status: number; body: unknown } | { thrown: string },
  calls: Call[] = [],
): (url: string, init: RequestInit) => Promise<Response> {
  return async (url, init) => {
    calls.push({
      url,
      init,
      body: JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>,
    });
    if ("thrown" in answer) throw new Error(answer.thrown);
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

/** The whole `.vibeflow` tree as bytes — the "writes nothing" proof. */
function snapshot(dir: string): Record<string, string> {
  if (!existsSync(dir)) return {};
  const out: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const entry of readdirSync(at)) {
      const full = join(at, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out[full.slice(dir.length)] = readFileSync(full, "utf-8");
    }
  };
  walk(dir);
  return out;
}

beforeEach(async () => {
  projectDir = mkdtempSync(join(tmpdir(), "steer-"));
  ctx = { projectDir, mode: "local" };
  // The board: an orchestrator (Carl) with two workers (Bilbo, Dora), and the
  // project's own input permission ON — the same setting the human chat needs.
  addAgent(projectDir, { name: "Carl", role: "orchestrator" });
  addAgent(projectDir, { name: "Bilbo" });
  // A THIRD row is SEEDED: the local team is capped at one orchestrator + one
  // worker (ADR-0009, ticket qns74pma), and this suite needs a second worker to
  // tell "a peer" from "the front door". A board past the cap is the
  // GRANDFATHERED case — every row it already holds keeps working.
  seedAgentRow(projectDir, { name: "Dora" });
  writeConfig(projectDir, { ...readConfig(projectDir), stream: { extension: true, input: "on" } });
  await createTask(ctx, { title: "Bilbo's ticket", status: "in-progress" });
});

afterEach(() => {
  if (existsSync(projectDir)) rmSync(projectDir, { recursive: true, force: true });
});

describe("line 2 — downward only, refused BY NAME in both non-downward directions", () => {
  it("worker → orchestrator is STEER_NOT_DOWNWARD, not a silent drop", () => {
    const planned = planSteer({
      projectDir,
      caller: "Bilbo",
      agent: "Carl",
      text: "stop what you are doing",
    });
    expect(planned.ok).toBe(false);
    expect(!planned.ok && planned.error.code).toBe("STEER_NOT_DOWNWARD");
    expect(!planned.ok && planned.error.message).toContain("never goes up");
  });

  it("worker → PEER worker is STEER_NOT_DOWNWARD", () => {
    const planned = planSteer({
      projectDir,
      caller: "Bilbo",
      agent: "Dora",
      text: "take the login bug",
    });
    expect(planned.ok).toBe(false);
    expect(!planned.ok && planned.error.code).toBe("STEER_NOT_DOWNWARD");
    // The refusal says WHY (a worker is not above anybody), so the caller
    // cannot read it as a typo.
    expect(!planned.ok && planned.error.message).toContain("is a worker");
  });

  it("an agent cannot steer ITSELF either", () => {
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Carl", text: "carry on" });
    expect(!planned.ok && planned.error.code).toBe("STEER_NOT_DOWNWARD");
    expect(!planned.ok && planned.error.message).toContain("cannot steer itself");
  });

  it("a caller that is not registered is not above anybody", () => {
    const planned = planSteer({ projectDir, caller: "ghost", agent: "Bilbo", text: "hello" });
    expect(!planned.ok && planned.error.code).toBe("STEER_NOT_DOWNWARD");
    expect(!planned.ok && planned.error.message).toContain("not a registered agent");
  });

  it("the orchestrator → worker direction is ALLOWED (the rule bites one way only)", () => {
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Bilbo", text: "drop the nav fix" });
    expect(planned.ok).toBe(true);
    expect(planned.ok && planned.caller).toBe("Carl");
    expect(planned.ok && planned.agent).toBe("Bilbo");
  });

  it("resolves the caller from $VIBEFLOW_ACTOR when the caller is not passed", () => {
    const saved = process.env.VIBEFLOW_ACTOR;
    process.env.VIBEFLOW_ACTOR = "Bilbo";
    try {
      const planned = planSteer({ projectDir, caller: undefined, agent: "Dora", text: "hi" });
      expect(!planned.ok && planned.error.code).toBe("STEER_NOT_DOWNWARD");
    } finally {
      if (saved === undefined) delete process.env.VIBEFLOW_ACTOR;
      else process.env.VIBEFLOW_ACTOR = saved;
    }
  });

  // Ticket prrdscuqf4cr1rgwao81lc6b: the caller is resolved by the SAME rule the
  // claim and `tasks --mine` use — env first, then this project's LIVE attach —
  // and the confirmation says which one answered.
  it("resolves the caller from this project's LIVE ATTACH when the env is unset", () => {
    const saved = process.env.VIBEFLOW_ACTOR;
    delete process.env.VIBEFLOW_ACTOR;
    mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
    writeFileSync(
      join(projectDir, ".vibeflow", "pi-extension.lock"),
      JSON.stringify({ pid: process.pid, agent: "Carl", at: "" }),
      "utf8",
    );
    try {
      const planned = planSteer({ projectDir, caller: undefined, agent: "Bilbo", text: "drop the nav fix" });
      expect(planned.ok).toBe(true);
      expect(planned.ok && planned.caller).toBe("Carl");
      // The confirmation names the SOURCE, so a surprising caller is traceable.
      expect(planned.ok && planned.callerSource).toBe("attach");
    } finally {
      rmSync(join(projectDir, ".vibeflow", "pi-extension.lock"), { force: true });
      if (saved !== undefined) process.env.VIBEFLOW_ACTOR = saved;
    }
  });

  it("names the ENV as the source when the variable answered", () => {
    const planned = planSteer({
      projectDir,
      caller: undefined,
      agent: "Bilbo",
      text: "drop the nav fix",
      env: { VIBEFLOW_ACTOR: "Carl" },
    });
    expect(planned.ok && planned.caller).toBe("Carl");
    expect(planned.ok && planned.callerSource).toBe("env");
  });

  it("refuses with STEER_REQUIRES_ACTOR when no identity is set at all", () => {
    const saved = process.env.VIBEFLOW_ACTOR;
    delete process.env.VIBEFLOW_ACTOR;
    try {
      const planned = planSteer({ projectDir, caller: undefined, agent: "Bilbo", text: "hi" });
      expect(!planned.ok && planned.error.code).toBe("STEER_REQUIRES_ACTOR");
      expect(!planned.ok && String(planned.error.suggestion)).toContain("VIBEFLOW_ACTOR");
    } finally {
      if (saved !== undefined) process.env.VIBEFLOW_ACTOR = saved;
    }
  });
});

describe("line 3 — the input permission is the SAME one the human path needs", () => {
  it("is refused with its own name while stream.input is off (the default)", () => {
    // Absent `stream` entirely = the default = OFF.
    writeConfig(projectDir, { ...readConfig(projectDir), stream: undefined });
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Bilbo", text: "hi" });
    expect(!planned.ok && planned.error.code).toBe("STEER_INPUT_DISABLED");
    expect(!planned.ok && planned.error.message).toContain("stream.input");
  });

  it("is refused when the object shape says input:off", () => {
    writeConfig(projectDir, {
      ...readConfig(projectDir),
      stream: { extension: true, input: "off" },
    });
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Bilbo", text: "hi" });
    expect(!planned.ok && planned.error.code).toBe("STEER_INPUT_DISABLED");
  });

  it("is allowed once the project turns it on", () => {
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Bilbo", text: "hi" });
    expect(planned.ok).toBe(true);
  });
});

describe("line 1 — a non-live target answers with the BOARD ACTS and writes nothing", () => {
  it("names delegate_task AND the ticket edit, and touches no file at all", async () => {
    const before = snapshot(join(projectDir, ".vibeflow"));
    const calls: Call[] = [];
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "drop the nav fix", caller: "Carl" },
      { fetchImpl: board({ status: 409, body: { code: "STREAM_AGENT_OFFLINE", error: "off" } }, calls) },
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("unreachable");
    expect(outcome.delivered).toBe(false);
    if (outcome.delivered) throw new Error("unreachable");
    expect(outcome.boardActs.reason).toBe("no-live-socket");
    const text = outcome.boardActs.acts.join("\n");
    expect(text).toContain("delegate_task");
    expect(text).toContain("update_task");
    expect(text).toContain("vibeflow tasks --edit");
    // NOT an error: a dead target is a normal board shape.
    expect(snapshot(join(projectDir, ".vibeflow"))).toEqual(before);
  });

  it("treats a never-attached agent (STREAM_AGENT_UNKNOWN from the socket store) the same way", async () => {
    // Measured against a real board: the stream store only knows sockets, so an
    // agent that has never attached answers 404 STREAM_AGENT_UNKNOWN — which is
    // the commonest non-live case and must name the board acts.
    const before = snapshot(join(projectDir, ".vibeflow"));
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", caller: "Carl" },
      { fetchImpl: board({ status: 404, body: { code: "STREAM_AGENT_UNKNOWN", error: "no such streaming agent" } }) },
    );
    expect(outcome.ok && !outcome.delivered && outcome.boardActs.reason).toBe("no-live-socket");
    expect(snapshot(join(projectDir, ".vibeflow"))).toEqual(before);
  });

  it("treats 'connected but no session' the same way", async () => {
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", caller: "Carl" },
      { fetchImpl: board({ status: 409, body: { code: "STREAM_NO_LIVE_TURN", error: "no session" } }) },
    );
    expect(outcome.ok && !outcome.delivered && outcome.boardActs.reason).toBe("no-live-turn");
  });

  it("treats a board that is not RUNNING as not-live, not as a failure to retry", async () => {
    const before = snapshot(join(projectDir, ".vibeflow"));
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", caller: "Carl" },
      { fetchImpl: board({ thrown: "connect ECONNREFUSED 127.0.0.1:3700" }) },
    );
    expect(outcome.ok && !outcome.delivered && outcome.boardActs.reason).toBe("board-not-running");
    expect(snapshot(join(projectDir, ".vibeflow"))).toEqual(before);
  });

  it("posts to the project's own board, at the agent's own name, with the caller as actor", async () => {
    const calls: Call[] = [];
    await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "drop the nav fix", caller: "Carl" },
      {
        fetchImpl: board({ status: 200, body: { chatId: "chat_1", seq: 4, turn: 0 } }, calls),
      },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `http://localhost:${readConfig(projectDir).port}${STEER_LOCAL_PATH}/Bilbo/steer`,
    );
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].body).toEqual({ text: "drop the nav fix", actor: "Carl" });
  });

  it("reports a delivered steer with the chat, seq and turn the board answered", async () => {
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", caller: "Carl" },
      { fetchImpl: board({ status: 200, body: { chatId: "chat_1", seq: 7, turn: 2 } }) },
    );
    expect(outcome.ok && outcome.delivered).toBe(true);
    expect(outcome.ok && outcome.delivered && outcome.chatId).toBe("chat_1");
    expect(outcome.ok && outcome.delivered && outcome.turn).toBe(2);
  });

  it("a VIEW-ONLY agent is refused by name too — a steer is not a back door", async () => {
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", caller: "Carl" },
      { fetchImpl: board({ status: 409, body: { code: "STREAM_INPUT_NOT_ALLOWED" } }) },
    );
    expect(!outcome.ok && outcome.error.code).toBe("STEER_TARGET_VIEW_ONLY");
  });
});

describe("line 4 — one steer per turn, and it does not queue", () => {
  it("maps the board's second-steer refusal to STEER_ALREADY_THIS_TURN", async () => {
    const calls: Call[] = [];
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "again", caller: "Carl" },
      {
        fetchImpl: board(
          { status: 409, body: { code: "STEER_ALREADY_THIS_TURN", error: "one per turn" } },
          calls,
        ),
      },
    );
    expect(!outcome.ok && outcome.error.code).toBe("STEER_ALREADY_THIS_TURN");
    // The refusal does NOT come back as a degraded "board acts" answer, and the
    // line was sent exactly once — nothing retried it into a queue.
    expect(calls).toHaveLength(1);
    expect(calls[0].body.text).toBe("again");
  });
});

describe("line 5 — the scope rule: a pure correction touches no ticket", () => {
  it("a correction with no taskId writes NOTHING (byte-identical store)", async () => {
    const before = snapshot(join(projectDir, ".vibeflow"));
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "the nav fix is fine, carry on", caller: "Carl" },
      { fetchImpl: board({ status: 200, body: { chatId: "c", seq: 1, turn: 0 } }) },
    );
    expect(outcome.ok && outcome.delivered).toBe(true);
    expect(snapshot(join(projectDir, ".vibeflow"))).toEqual(before);
  });

  it("a scope steer naming a ticket the worker does NOT own is refused instead of delivered", async () => {
    const created = await createTask(ctx, { title: "Nobody's ticket", status: "todo" });
    const id = created.ok ? String(created.data.id) : "";
    const calls: Call[] = [];
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "take this instead", taskId: id, caller: "Carl" },
      { fetchImpl: board({ status: 200, body: { chatId: "c", seq: 1, turn: 0 } }, calls) },
    );
    expect(!outcome.ok && outcome.error.code).toBe("STEER_TASK_NOT_STATED");
    // Refused BEFORE the relay: nothing was sent into the session.
    expect(calls).toHaveLength(0);
  });

  it("a scope steer naming the worker's OWN ticket is delivered and echoes the ticket", async () => {
    const created = await createTask(ctx, { title: "Second ticket", status: "todo" });
    const id = created.ok ? String(created.data.id) : "";
    await assignTaskToAgent({ projectDir, mode: "local" }, id, "Bilbo");
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "do this one now", taskId: id, caller: "Carl" },
      { fetchImpl: board({ status: 200, body: { chatId: "c", seq: 1, turn: 0 } }) },
    );
    expect(outcome.ok && outcome.delivered).toBe(true);
    expect(outcome.ok && outcome.taskId).toBe(id);
  });

  it("an unknown ticket id is TASK_NOT_FOUND, not a steer about nothing", async () => {
    const outcome = await steerAgentCall(
      { projectDir, agent: "Bilbo", text: "hi", taskId: "nope123", caller: "Carl" },
      { fetchImpl: board({ status: 200, body: { chatId: "c", seq: 1, turn: 0 } }) },
    );
    expect(!outcome.ok && outcome.error.code).toBe("TASK_NOT_FOUND");
  });
});

describe("unknown target", () => {
  it("an invented agent name is AGENT_NOT_FOUND — a steer to nobody reads as silence", async () => {
    const outcome = await steerAgentCall(
      { projectDir, agent: "Nina", text: "hi", caller: "Carl" },
      { fetchImpl: board({ status: 200, body: {} }) },
    );
    expect(!outcome.ok && outcome.error.code).toBe("AGENT_NOT_FOUND");
  });

  it("empty text is refused before anything is planned", () => {
    const planned = planSteer({ projectDir, caller: "Carl", agent: "Bilbo", text: "   " });
    expect(!planned.ok && planned.error.code).toBe("STEER_EMPTY_TEXT");
  });
});
