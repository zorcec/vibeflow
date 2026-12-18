/**
 * `vibeflow agents run` — the lifecycle (P4-1).
 *
 * WHAT THIS SUITE PINS, and why each one earns a test:
 *  1. **ONE line**, and it carries the state an operator acts on (who, which
 *     board, whether the board may type into this session, and how to stop it).
 *     `--quiet` prints NOTHING — the guard flips the flag off and asserts
 *     exactly one line, so a silent regression in either direction fails.
 *  2. **Clean exit leaves nothing behind**: the socket is closed, the project's
 *     attach lock is GONE (so the next start is accepted immediately, which is
 *     the bug a stale lock causes after Ctrl-C), and the REGISTRY ROW SURVIVES —
 *     "deregister" is not "delete an agent a human created" (ADR-0008: presence
 *     is computed, a row is durable).
 *  3. **One attach per project**: a second run in the same project refuses
 *     `STREAM_EXTENSION_ATTACHED` NAMING the holder, and no second socket is
 *     opened. After the first stops, the second is accepted.
 *  4. **A failed attach releases the claim** — a board that is not listening
 *     must not leave the project locked for the next start.
 *  5. **Typing is off unless asked** (`stream.input`, absent = off) and the line
 *     says which setting turned it off.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  agentRunLine,
  resolveRunInputMode,
  startAgentRun,
} from "../../src/core/agents/run.js";
import {
  listAgents,
  setBoardBrief,
  clearBoardBrief,
  addAgent,
  updateAgent,
} from "../../src/core/agents/registry.js";
import { createTask, updateTask } from "../../src/core/tasks.js";
import {
  extensionLockPath,
  readExtensionLock,
} from "../../src/pi-extension/lock.js";
import {
  StreamRegistrationRefusedError,
  type StreamAdapter,
  type StreamAdapterOptions,
} from "../../src/core/agents/stream-adapter.js";
import { AGENT_REFUSAL_HINT } from "../../src/core/agents/refusal-hint.js";

let projectDir: string;
let printed: string[];
/** The session-start brief channel (P5-1) — separate from the one state line. */
let briefs: string[];
let adapters: StreamAdapterOptions[];
let stopped: number;

function fakeAdapter(options: StreamAdapterOptions, fail = false): StreamAdapter {
  adapters.push(options);
  return {
    start: async () => {
      if (fail) throw new Error("connect ECONNREFUSED 127.0.0.1:3700");
    },
    stop: () => {
      stopped += 1;
    },
    framesSent: () => 0,
    sessionRunning: () => false,
  };
}

/** The default seams: real lock + real registry, a fake socket. */
function deps(fail = false) {
  return {
    createAdapter: (options: StreamAdapterOptions) => fakeAdapter(options, fail),
    print: (line: string) => printed.push(line),
    printBrief: (text: string) => briefs.push(text),
  };
}

async function run(
  overrides: Partial<Parameters<typeof startAgentRun>[0]> = {},
  fail = false,
) {
  return startAgentRun({
    projectDir,
    url: "ws://localhost:3700/api/stream/agent",
    token: "not-a-real-token",
    target: "local",
    input: "off",
    identityName: "cli-123",
    pid: process.pid,
    deps: deps(fail),
    ...overrides,
  });
}

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "agents-run-"));
  printed = [];
  briefs = [];
  adapters = [];
  stopped = 0;
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

describe("agents run — the one line", () => {
  it("prints exactly ONE line carrying name, board, typing, pid and how to stop", async () => {
    const result = await run({ name: "Ada", input: "on" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(printed).toHaveLength(1);
    expect(printed[0]).toBe(result.line);
    // ONE line: no embedded newline, and the whole state is on it.
    expect(printed[0]).not.toContain("\n");
    expect(printed[0]).toBe(
      `registered Ada (worker) — the board lists it now · local board · input on · pid ${process.pid} · Ctrl-C to stop`,
    );
    // The credential NEVER reaches the line (it belongs in `hello`, nowhere else).
    expect(printed[0]).not.toContain("not-a-real-token");
    result.stop();
  });

  it("says WHICH setting turned typing off — view-only names stream.input", async () => {
    const result = await run({ name: "Ada", input: "off" });
    if (!result.ok) throw new Error("expected a started run");
    expect(result.line).toContain("view-only (stream.input off)");
    expect(result.line).not.toContain("input on");
    result.stop();
  });

  it("--quiet prints nothing and still attaches", async () => {
    const result = await run({ name: "Ada", announce: false });
    if (!result.ok) throw new Error("expected a started run");
    expect(printed).toEqual([]);
    expect(adapters).toHaveLength(1);
    // The line is still produced, so `--json` can carry it.
    expect(result.line).toContain("Ada");
    result.stop();
  });

  it("the line builder is pure and names the hosted board too", () => {
    expect(
      agentRunLine({
        agent: "Ada",
        target: "online",
        input: "off",
        pid: 7,
        registration: "attached as Ada",
      }),
    ).toBe("attached as Ada · online board · view-only (stream.input off) · pid 7 · Ctrl-C to stop");
    // A run with NO name registered nothing, so it has no sentence: the name
    // stays where it was rather than inventing a registry act that did not happen.
    expect(
      agentRunLine({ agent: "cli-7", target: "local", input: "off", pid: 7 }),
    ).toBe("cli-7 · local board · view-only (stream.input off) · pid 7 · Ctrl-C to stop");
  });
});

describe("agents run — clean exit", () => {
  it("stop() closes the socket, releases the lock, and KEEPS the registry row", async () => {
    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");
    expect(result.registered).toBe(true);
    expect(existsSync(extensionLockPath(projectDir))).toBe(true);
    expect(readExtensionLock(projectDir)).toMatchObject({
      pid: process.pid,
      agent: "Ada",
    });
    expect(listAgents(projectDir).map((a) => a.name)).toEqual(["Ada"]);

    result.stop();

    expect(stopped).toBe(1);
    // (b)+(c) of the ticket: the row is still the agent; the LOCK is gone, so
    // nothing tells the next start that this project is attached.
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
    expect(listAgents(projectDir).map((a) => a.name)).toEqual(["Ada"]);
  });

  it("stop() is idempotent — SIGINT then SIGTERM is ONE teardown", async () => {
    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");
    result.stop();
    result.stop();
    result.stop();
    expect(stopped).toBe(1);
  });

  it("a second start is accepted immediately after the first stopped", async () => {
    const first = await run({ name: "Ada" });
    if (!first.ok) throw new Error("expected a started run");
    first.stop();

    const second = await run({ name: "Ada" });
    expect(second.ok, "a released lock must not refuse the next start").toBe(true);
    if (!second.ok) return;
    // Presented, not re-registered: the row already exists.
    expect(second.registered).toBe(false);
    // ONE sentence, and it is the true one this time (ticket
    // x03nmltjryq2sl5jlntv8mei): the board already knew the name, so nothing was
    // registered — and the line does not say it was.
    expect(second.line).toContain("attached as Ada");
    expect(second.line).not.toContain("registered");
    second.stop();
  });

  it("the server closing the socket for good runs the SAME teardown", async () => {
    let finished: string | null = null;
    const result = await run({
      name: "Ada",
      onFinished: (reason) => {
        finished = reason;
      },
    });
    if (!result.ok) throw new Error("expected a started run");
    // Drive the adapter's own close callback, exactly as a dead board would.
    adapters[0]!.onFinished?.("agent-gone");
    expect(finished).toBe("agent-gone");
    expect(stopped).toBe(1);
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
  });

  it("a failed attach releases the claim instead of leaving a stale lock", async () => {
    const result = await run({ name: "Ada" }, true);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("STREAM_ATTACH_FAILED");
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
    // The row survives a board that was not listening: registering an agent is
    // not the same act as attaching one.
    expect(listAgents(projectDir).map((a) => a.name)).toEqual(["Ada"]);
  });
});

describe("agents run — the per-agent model reaches the adapter", () => {
  it("passes settings.model when set, and omits it when absent or cleared", async () => {
    const ada = addAgent(projectDir, { name: "Ada", model: "opencode-go/mimo-v2.6-flash" });
    const withModel = await run({ name: "Ada" });
    if (!withModel.ok) throw new Error("expected a started run");
    expect(adapters[0]?.model).toBe("opencode-go/mimo-v2.6-flash");
    withModel.stop();

    updateAgent(projectDir, ada.id, { model: null });
    adapters = [];
    const cleared = await run({ name: "Ada" });
    if (!cleared.ok) throw new Error("expected a started run");
    expect(adapters[0]?.model).toBeUndefined();
    cleared.stop();
  });
});

describe("agents run — a registration the BOARD refused (S12.2)", () => {
  /** An adapter whose `start()` rejects with the board's own refusal. */
  function refusing(code: string, message: string) {
    return {
      createAdapter: (options: StreamAdapterOptions) => {
        adapters.push(options);
        return {
          start: async () => {
            throw new StreamRegistrationRefusedError(code, message);
          },
          stop: () => {
            stopped += 1;
          },
          framesSent: () => 0,
          sessionRunning: () => false,
        };
      },
      print: (line: string) => printed.push(line),
      printBrief: (text: string) => briefs.push(text),
    };
  }

  it("exits with the NAMED refusal instead of 'the board is not running'", async () => {
    const message =
      '"Ada" is already streaming on this board from harness pi, pid 4242. ' +
      "One name is one agent: that session keeps the name, and this registration was refused.";
    const result = await run(
      { name: "Ada", deps: refusing("AGENT_ALREADY_LIVE", message) },
      false,
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The board's code travels unchanged — the same code the hosted route
    // answers, so a script can switch on ONE vocabulary.
    expect(result.code).toBe("AGENT_ALREADY_LIVE");
    // The board's sentence names which agent is live; nothing is re-explained.
    expect(result.message).toBe(message);
    expect(result.suggestion).toBe(AGENT_REFUSAL_HINT.AGENT_ALREADY_LIVE);
    // A LIVE board must not be described as unreachable, and the operator must
    // not be told to start a board that just answered.
    expect(result.suggestion).not.toContain("Is the board running");
    // Clean exit: the claim is released and the socket is stopped, so the
    // operator's next attempt starts from nothing rather than from a stale lock.
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
    expect(stopped).toBe(1);
  });

  it("a code this build does not know stays a generic attach failure, naming the board's code", async () => {
    const result = await run(
      { name: "Ada", deps: refusing("STREAM_FORBIDDEN", "invalid token") },
      false,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("STREAM_ATTACH_FAILED");
    // The reason is preserved — and the suggestion no longer accuses the board
    // of not running, because it answered.
    expect(result.message).toContain("STREAM_FORBIDDEN");
    expect(result.message).toContain("invalid token");
    expect(result.suggestion).not.toContain("Is the board running");
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
  });
});

describe("agents run — one attach per project", () => {
  it("the second run refuses STREAM_EXTENSION_ATTACHED by NAME and opens no socket", async () => {
    const first = await run({ name: "Ada" });
    if (!first.ok) throw new Error("expected a started run");

    const second = await run({ name: "Grace" });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe("STREAM_EXTENSION_ATTACHED");
    expect(second.message).toContain("Ada");
    expect(second.suggestion).toContain("--force");
    // The refusal is BEFORE the socket: one adapter, the first one.
    expect(adapters).toHaveLength(1);
    // ... and nothing was registered for the refused name.
    expect(listAgents(projectDir).map((a) => a.name)).toEqual(["Ada"]);

    // After SIGTERM-shaped teardown the second is accepted.
    first.stop();
    const after = await run({ name: "Grace" });
    expect(after.ok).toBe(true);
    if (after.ok) after.stop();
  });

  it("--force attaches despite a live lock and NEVER steals the survivor's claim", async () => {
    // An in-memory claim store, because this assertion is about OWNERSHIP and
    // two real processes would each have to be alive: the real reader
    // deliberately reaps a dead holder's file (the ghost-proofing in
    // pi-extension-lock.test.ts), so a made-up pid can never look "held".
    let held: { pid: number; agent: string } | null = null;
    const lockDeps = {
      readLock: () => (held === null ? null : { ...held, at: "" }),
      writeLock: (_dir: string, lock: { pid: number; agent: string }) => {
        held = { ...lock };
      },
      clearLock: (_dir: string, pid: number) => {
        if (held !== null && held.pid === pid) held = null;
      },
    };

    const first = await run({ name: "Ada", pid: 1111, deps: { ...deps(), ...lockDeps } });
    if (!first.ok) throw new Error("expected a started run");
    expect(held).toMatchObject({ pid: 1111, agent: "Ada" });

    const forced = await run({
      name: "Grace",
      force: true,
      pid: 2222,
      deps: { ...deps(), ...lockDeps },
    });
    if (!forced.ok) throw new Error("--force must attach");
    expect(adapters).toHaveLength(2);
    // The survivor keeps the claim: it is the survivor's to release.
    expect(held).toMatchObject({ pid: 1111, agent: "Ada" });

    // The forced agent's teardown is a no-op on that claim ...
    forced.stop();
    expect(held).toMatchObject({ pid: 1111, agent: "Ada" });
    // ... and the survivor's own exit clears it, so the next start is free.
    first.stop();
    expect(held).toBeNull();
  });
});

describe("agents run — presence is presented, never invented", () => {
  it("a name that already exists is PRESENTED with the row's spelling, not duplicated", async () => {
    await run({ name: "  Ada  " }).then((r) => {
      if (r.ok) r.stop();
    });
    expect(listAgents(projectDir)).toHaveLength(1);

    const again = await run({ name: "ada" });
    if (!again.ok) throw new Error("expected a started run");
    expect(again.registered).toBe(false);
    // The socket must use the ROW's spelling: the roster matches `live` by name.
    expect(again.agent).toBe("Ada");
    expect(adapters[1]!.agent).toBe("Ada");
    expect(listAgents(projectDir)).toHaveLength(1);
    again.stop();
  });

  it("with no --name nothing is registered — the machine identity is presented", async () => {
    const result = await run({ identityName: "pi-4242" });
    if (!result.ok) throw new Error("expected a started run");
    expect(result.agent).toBe("pi-4242");
    expect(result.registered).toBe(false);
    expect(result.role).toBeNull();
    expect(listAgents(projectDir)).toEqual([]);
    expect(adapters[0]!.agent).toBe("pi-4242");
    result.stop();
  });

  it("a read-only or corrupt registry is a NAMED refusal, never a silent overwrite", async () => {
    mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
    writeFileSync(join(projectDir, ".vibeflow", "agents.json"), "{not json");
    const result = await run({ name: "Ada" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_REGISTRY_UNREADABLE");
    // No lock was taken for a run that never attached…
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
    // …and NO SOCKET WAS OPENED: rule 8 of the ticket is "never attach to a row
    // that does not exist", and a socket opened before the registry answered
    // would present the agent on a board that never learned it.
    expect(adapters).toHaveLength(0);
  });

  it("--role orchestrator registers the front door; a second one is the named refusal", async () => {
    const boss = await run({ name: "Boss", role: "orchestrator" });
    if (!boss.ok) throw new Error("expected a started run");
    expect(boss.role).toBe("orchestrator");
    expect(boss.line).toContain("registered Boss (orchestrator) — the board lists it now");
    boss.stop();

    // A second attach has to pass the lock, so stop first is already done; the
    // registry rule is what refuses here.
    const second = await run({ name: "Second", role: "orchestrator" });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe("ORCHESTRATOR_EXISTS");
    expect(existsSync(extensionLockPath(projectDir))).toBe(false);
  });
});

describe("agents run — the typing permission", () => {
  it("follows the project's stream.input, and an explicit flag wins", () => {
    expect(resolveRunInputMode({ stored: undefined })).toBe("off");
    expect(resolveRunInputMode({ stored: true })).toBe("off");
    expect(resolveRunInputMode({ stored: { input: "on" } })).toBe("on");
    expect(resolveRunInputMode({ stored: { input: "on" }, flag: "off" })).toBe("off");
    expect(resolveRunInputMode({ stored: { input: "off" }, flag: "on" })).toBe("on");
  });

  it("an input-off agent declares stream-only capabilities on the socket", async () => {
    const result = await run({ name: "Ada", input: "off" });
    if (!result.ok) throw new Error("expected a started run");
    expect(adapters[0]!.input).toBe("off");
    result.stop();
  });
});

describe("agents run — the harness version lands ON THE ROW (P4-3)", () => {
  it("records the version when the run registers a new row", async () => {
    const result = await run({ name: "Ada", harnessVersion: "1.5.0" });
    if (!result.ok) throw new Error("expected a started run");
    expect(result.harnessVersion).toBe("1.5.0");
    expect(listAgents(projectDir)[0]?.harnessVersion).toBe("1.5.0");
    // A ROW fact, never presence: the row still has no stored live flag.
    expect(Object.keys(listAgents(projectDir)[0] ?? {})).not.toContain("live");
    result.stop();
  });

  it("refreshes the version on a later attach (drift becomes visible)", async () => {
    const first = await run({ name: "Ada", harnessVersion: "1.5.0" });
    if (!first.ok) throw new Error("expected a started run");
    first.stop();

    const second = await run({ name: "Ada", harnessVersion: "1.6.2" });
    if (!second.ok) throw new Error("expected a started run");
    expect(second.registered).toBe(false);
    expect(second.harnessVersion).toBe("1.6.2");
    expect(listAgents(projectDir)[0]?.harnessVersion).toBe("1.6.2");
    second.stop();
  });

  it("an unmeasurable harness (null) never erases a version the row already has", async () => {
    const first = await run({ name: "Ada", harnessVersion: "1.5.0" });
    if (!first.ok) throw new Error("expected a started run");
    first.stop();

    // `pi --version` timing out is "we could not ask", not "it changed to none".
    const second = await run({ name: "Ada", harnessVersion: null });
    if (!second.ok) throw new Error("expected a started run");
    expect(second.harnessVersion).toBe("1.5.0");
    expect(listAgents(projectDir)[0]?.harnessVersion).toBe("1.5.0");
    second.stop();
  });

  it("an unknown version is null on the row — never a fabricated number", async () => {
    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");
    expect(result.harnessVersion).toBeNull();
    expect(listAgents(projectDir)[0]?.harnessVersion).toBeNull();
    // The row is still complete and usable: an unknown version does not break it.
    expect(listAgents(projectDir)[0]?.name).toBe("Ada");
    result.stop();
  });
});

describe("agents run — the session-start brief (P5-1)", () => {
  it("injects the board's brief EXACTLY ONCE, before the one line", async () => {
    setBoardBrief(projectDir, "This board is for the v0 API. The front door is Ada.");
    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");

    // ONE block, not one per source and not one per line.
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toContain("BOARD BRIEF · from this board's .vibeflow/agents.json");
    expect(briefs[0]).toContain("The front door is Ada.");
    expect(briefs[0]).toContain("printed once at session start");
    // The state line is still exactly ONE line, and still the last thing printed.
    expect(printed).toHaveLength(1);
    expect(result.brief.blocks).toHaveLength(1);
    result.stop();
  });

  it("a resume/restart reads the SAME single block — nothing accumulates", async () => {
    setBoardBrief(projectDir, "Standing conventions.");
    const first = await run({ name: "Ada" });
    if (!first.ok) throw new Error("expected a started run");
    first.stop();

    const second = await run({ name: "Ada" });
    if (!second.ok) throw new Error("expected a started run");
    second.stop();
    const third = await run({ name: "Ada" });
    if (!third.ok) throw new Error("expected a started run");
    third.stop();

    // Three sessions, three blocks: one per session start. The brief is
    // COMPOSED from the board and never written back, so there is nowhere for a
    // second copy to accumulate.
    expect(briefs).toHaveLength(3);
    expect(briefs[0]).toBe(briefs[1]);
    expect(briefs[1]).toBe(briefs[2]);
    expect(briefs[0]!.match(/BOARD BRIEF/g)).toHaveLength(1);
    // And the board file still holds one copy of the text, not three.
    const stored = require("node:fs").readFileSync(
      join(projectDir, ".vibeflow", "agents.json"),
      "utf8",
    ) as string;
    expect(stored.match(/Standing conventions\./g)).toHaveLength(1);
  });

  it("no brief → NOTHING injected: no block, no placeholder, no refusal", async () => {
    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");
    expect(briefs).toEqual([]);
    expect(result.brief.text).toBe("");
    expect(result.brief.blocks).toEqual([]);
    // The attach is unaffected: the state line is still there.
    expect(printed).toHaveLength(1);
    result.stop();
  });

  it("a CLEARED brief stops being injected (and clearing does not error)", async () => {
    setBoardBrief(projectDir, "Temporary instructions.");
    const mentioned = await run({ name: "Ada" });
    if (!mentioned.ok) throw new Error("expected a started run");
    mentioned.stop();
    expect(briefs).toHaveLength(1);

    expect(clearBoardBrief(projectDir)).toBe(true);
    const after = await run({ name: "Ada" });
    if (!after.ok) throw new Error("expected a started run");
    after.stop();
    // Still exactly one: the session after the clear injected nothing.
    expect(briefs).toHaveLength(1);
    expect(after.brief.text).toBe("");
  });

  it("a ticket's ## Brief rides along, labelled with ITS source", async () => {
    setBoardBrief(projectDir, "Board-wide conventions.");
    addAgent(projectDir, { name: "Ada" });
    const assigned = createTask(projectDir, { title: "Fix the resolver" });
    updateTask(projectDir, assigned.id, {
      agent: "Ada",
      description: "Context paragraph.\n\n## Brief\n\nOnly touch core/agents.",
    });
    // Somebody else's ticket, and a finished one: neither is this session's brief.
    const foreign = createTask(projectDir, { title: "Not Ada's" });
    updateTask(projectDir, foreign.id, {
      agent: "Bo",
      description: "## Brief\n\nSomeone else's scope.",
    });
    const done = createTask(projectDir, { title: "Already finished" });
    updateTask(projectDir, done.id, {
      agent: "Ada",
      status: "done",
      statusChangedAt: new Date().toISOString(),
      description: "## Brief\n\nHistorical scope.",
    });

    const result = await run({ name: "Ada" });
    if (!result.ok) throw new Error("expected a started run");
    result.stop();

    expect(briefs).toHaveLength(1);
    const block = briefs[0]!;
    // BOTH sources, each labelled with where it came from...
    expect(block).toContain("BOARD BRIEF · from this board's .vibeflow/agents.json");
    expect(block).toContain("Board-wide conventions.");
    expect(block).toContain(`TICKET BRIEF ${assigned.id} "Fix the resolver"`);
    expect(block).toContain("from that ticket's own ## Brief section");
    expect(block).toContain("Only touch core/agents.");
    // ...and NOTHING unattributable: no foreign brief, no finished ticket's.
    expect(block).not.toContain("Someone else's scope.");
    expect(block).not.toContain("Historical scope.");
    expect(result.brief.blocks.map((b) => b.source)).toEqual(["board", "ticket"]);
  });

  it("--quiet suppresses the brief too (nothing on stdout means nothing)", async () => {
    setBoardBrief(projectDir, "Instructions nobody asked to see quietly.");
    const result = await run({ name: "Ada", announce: false });
    if (!result.ok) throw new Error("expected a started run");
    expect(briefs).toEqual([]);
    expect(printed).toEqual([]);
    // The block is still COMPOSED, so `--json` can carry it.
    expect(result.brief.text).toContain("Instructions nobody asked");
    result.stop();
  });

  it("an unreadable brief never blocks the attach — it injects nothing", async () => {
    mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
    writeFileSync(
      join(projectDir, ".vibeflow", "agents.json"),
      JSON.stringify({ version: 1, agents: [], brief: { text: 42 } }),
      "utf8",
    );
    const result = await run({ name: "Ada" });
    // The attach is why the operator ran this command; a bad brief is not it.
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(briefs).toEqual([]);
    result.stop();
  });
});
