/**
 * AN AUTHENTICATED ATTACH REGISTERS THE AGENT (ticket x03nmltjryq52sl5jlntv8mei).
 *
 * WHAT THIS SUITE PINS, and why each one earns its place:
 *  1. **A fresh board learns the name, and the board LISTS it** — `agents list`
 *     (the registry reader the CLI prints) shows the row straight after the
 *     attach, which is the whole ticket: no manual `agents add` first.
 *  2. **A second attach creates NO second row** (names are identifiers) and says
 *     `attached as …` instead of `registered …` — one sentence, never both.
 *  3. **The auto-created row is a muted worker** (`defaultNotifyForRole`), so it
 *     wakes nobody, and an EXISTING row keeps its `role` and `notify` while its
 *     stale `harnessVersion` is refreshed.
 *  4. **A read-only command registers nothing** — reading the roster is not an
 *     attach, and a `listAgents()` on a fresh project leaves no file behind.
 *  5. **A refusal is the BOARD's**, with the board's code and hint, and produces
 *     no row: rule 8 of the ticket. The attach then never opens a socket.
 *  6. **The hosted surface answers the same** — `POST /api/v0/agents` for a name
 *     the board does not know, `PATCH` only for harness drift, and a race
 *     (`AGENT_NAME_TAKEN` on the create) resolved by re-reading the board rather
 *     than by failing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  registerAttach,
  registerAttachLocal,
  attachRegistrationName,
  registerAttachOnline,
  type RegisterAttachDeps,
} from "../../src/core/agents/register-attach.js";
import { addAgent, agentsPath, listAgents } from "../../src/core/agents/registry.js";
import { AGENT_REFUSAL_HINT } from "../../src/core/agents/refusal-hint.js";
import type { AgentRole } from "@vibeflow-tools/shared";

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "register-attach-"));
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

/** The stored rows, as a human would read the file (evidence for a report). */
function stored(): Array<Record<string, unknown>> {
  return JSON.parse(readFileSync(agentsPath(projectDir), "utf8")).agents;
}

describe("the LOCAL surface — attaching registers the row", () => {
  it("a fresh project: the row appears, `agents list` shows it, and the line says registered", () => {
    const result = registerAttachLocal({
      projectDir,
      target: "local",
      name: "ada",
      harnessVersion: "1.6.2",
    });
    if (!result.ok) throw new Error(`expected a registration, got ${result.code}`);
    expect(result.registration.action).toBe("registered");
    expect(result.registration.line).toBe("registered ada (worker) — the board lists it now");

    // THE BOARD LISTS IT — the reader `vibeflow agents list` prints.
    const rows = listAgents(projectDir);
    expect(rows.map((r) => r.name)).toEqual(["ada"]);
    expect(rows[0]).toMatchObject({
      role: "worker",
      harness: "pi",
      harnessVersion: "1.6.2",
      // THE BY-ROLE DEFAULT: an auto-created worker wakes nobody.
      notify: false,
    });
  });

  it("a second attach creates NO second row and says `attached as`", () => {
    const first = registerAttachLocal({ projectDir, target: "local", name: "ada" });
    expect(first.ok && first.registration.line).toBe(
      "registered ada (worker) — the board lists it now",
    );
    const second = registerAttachLocal({ projectDir, target: "local", name: "ADA" });
    if (!second.ok) throw new Error("expected a presentation");
    // The ROW's spelling wins: the socket name must match the roster's `live`.
    expect(second.registration.name).toBe("ada");
    expect(second.registration.action).toBe("attached");
    expect(second.registration.line).toBe("attached as ada");
    expect(listAgents(projectDir)).toHaveLength(1);
  });

  it("refreshes a stale harnessVersion and touches NOTHING else", () => {
    // A row a human created, promoted-by-hand fields included.
    const row = addAgent(projectDir, {
      name: "Ada",
      role: "worker",
      harnessVersion: "1.0.0",
      notify: true,
    });
    const before = stored()[0];
    expect(before).toMatchObject({ role: "worker", notify: true, harnessVersion: "1.0.0" });

    const result = registerAttachLocal({
      projectDir,
      target: "local",
      name: "Ada",
      harnessVersion: "1.6.2",
    });
    if (!result.ok) throw new Error("expected a presentation");
    expect(result.registration.action).toBe("attached");
    expect(result.registration.refreshHarness).toBe(true);
    expect(result.registration.notify).toBeNull();

    const after = stored()[0]!;
    expect(after).toMatchObject({
      id: row.id,
      role: "worker",
      // NEVER touched by an attach, even though it differs from the default.
      notify: true,
      harnessVersion: "1.6.2",
    });
  });

  it("keeps a role a human set — an existing orchestrator stays the front door", () => {
    addAgent(projectDir, { name: "Boss", role: "orchestrator" });
    const result = registerAttachLocal({ projectDir, target: "local", name: "Boss" });
    if (!result.ok) throw new Error("expected a presentation");
    expect(result.registration.role).toBe("orchestrator");
    expect(result.registration.notify).toBeNull();
    expect(listAgents(projectDir)[0]).toMatchObject({ role: "orchestrator", notify: true });
  });

  it("READING the roster registers nothing", () => {
    expect(listAgents(projectDir)).toEqual([]);
    // Not even an empty document: a read is not a write (the same rule the
    // board brief follows — clearing it on a board with none creates no file).
    expect(existsSync(agentsPath(projectDir))).toBe(false);
  });

  it("a name that cannot be used fails with the BOARD's code and hint, and creates nothing", () => {
    const result = registerAttachLocal({
      projectDir,
      target: "local",
      name: "   ",
      harnessVersion: null,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_NAME_INVALID");
    expect(result.suggestion).toBe(AGENT_REFUSAL_HINT.AGENT_NAME_INVALID);
    expect(existsSync(agentsPath(projectDir))).toBe(false);
  });

  it("a second front door is refused by name, not created as a worker", () => {
    addAgent(projectDir, { name: "Boss", role: "orchestrator" });
    const result = registerAttachLocal({
      projectDir,
      target: "local",
      name: "Second",
      role: "orchestrator",
      harnessVersion: null,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("ORCHESTRATOR_EXISTS");
    expect(result.suggestion).toBe(AGENT_REFUSAL_HINT.ORCHESTRATOR_EXISTS);
    // Nothing was invented to attach to.
    expect(listAgents(projectDir).map((r) => r.name)).toEqual(["Boss"]);
  });

  it("a corrupt registry is a NAMED refusal, never a silent overwrite", () => {
    mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
    writeFileSync(agentsPath(projectDir), "{not json");
    const result = registerAttachLocal({ projectDir, target: "local", name: "Ada" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_REGISTRY_UNREADABLE");
    expect(readFileSync(agentsPath(projectDir), "utf8")).toBe("{not json");
  });
});

/** A hosted board, stubbed at the seam the module talks through. */
function hostedBoard(seed: Array<{
  id: string;
  name: string;
  role: AgentRole;
  harness: string;
  harnessVersion: string | null;
}> = []) {
  const rows = [...seed];
  const created: Array<Record<string, unknown>> = [];
  const patched: Array<{ id: string; patch: Record<string, unknown> }> = [];
  let createRefusal: { code?: string; message?: string } | null = null;
  let refreshRefusal: { code?: string; message?: string } | null = null;
  let listFails = false;

  const deps: RegisterAttachDeps = {
    local: {
      find: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
    },
    hosted: {
      list: async () => (listFails ? { ok: false } : { ok: true, rows }),
      create: async (_dir, input) => {
        created.push(input as unknown as Record<string, unknown>);
        if (createRefusal !== null) return { ok: false, ...createRefusal };
        const row = {
          id: `ag_${rows.length + 1}`,
          name: input.name,
          role: input.role ?? "worker",
          harness: input.harness ?? "pi",
          harnessVersion: input.harnessVersion ?? null,
        };
        rows.push(row);
        return { ok: true, row };
      },
      update: async (_dir, id, patch) => {
        patched.push({ id, patch: patch as Record<string, unknown> });
        if (refreshRefusal !== null) return { ok: false, ...refreshRefusal };
        const row = rows.find((r) => r.id === id);
        if (row !== undefined) {
          if (patch.harness !== undefined) row.harness = patch.harness;
          if (patch.harnessVersion !== undefined) {
            row.harnessVersion = patch.harnessVersion ?? null;
          }
        }
        return { ok: true };
      },
    },
  };
  return {
    deps,
    rows,
    created,
    patched,
    refuseCreate: (r: { code?: string; message?: string }) => {
      createRefusal = r;
    },
    refuseRefresh: (r: { code?: string; message?: string }) => {
      refreshRefusal = r;
    },
    failList: () => {
      listFails = true;
    },
  };
}

describe("the HOSTED surface — same rule, POST /api/v0/agents", () => {
  it("a name the board does not know is CREATED as a muted worker", async () => {
    const board = hostedBoard();
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada", harnessVersion: "1.6.2" },
      board.deps,
    );
    if (!result.ok) throw new Error(`expected a registration, got ${result.code}`);
    expect(result.registration.line).toBe("registered ada (worker) — the board lists it now");
    expect(board.created).toEqual([
      { name: "ada", role: "worker", harness: "pi", harnessVersion: "1.6.2", notify: false },
    ]);
    // The board lists it afterwards — the row the Team panel renders.
    expect(board.rows.map((r) => [r.name, r.role, r.harnessVersion])).toEqual([
      ["ada", "worker", "1.6.2"],
    ]);
  });

  it("an EXISTING row is presented: no create, and only drift is patched", async () => {
    const board = hostedBoard([
      { id: "ag_1", name: "Ada", role: "orchestrator", harness: "pi", harnessVersion: "1.0.0" },
    ]);
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada", harnessVersion: "1.6.2" },
      board.deps,
    );
    if (!result.ok) throw new Error("expected a presentation");
    expect(result.registration.action).toBe("attached");
    expect(result.registration.line).toBe("attached as Ada");
    expect(board.created).toEqual([]);
    // ONLY the harness fields — a `role` or `notify` in this body would be the
    // attach rewriting a human's configuration.
    expect(board.patched).toEqual([
      { id: "ag_1", patch: { harness: "pi", harnessVersion: "1.6.2" } },
    ]);
  });

  it("a matching row is not patched at all", async () => {
    const board = hostedBoard([
      { id: "ag_1", name: "Ada", role: "worker", harness: "pi", harnessVersion: "1.6.2" },
    ]);
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "Ada", harnessVersion: "1.6.2" },
      board.deps,
    );
    expect(result.ok).toBe(true);
    expect(board.patched).toEqual([]);
  });

  it("a REFUSED create fails the attach with the board's code and hint — nothing attached", async () => {
    const board = hostedBoard();
    board.refuseCreate({ code: "AGENT_NAME_INVALID", message: "A name cannot be empty." });
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada" },
      board.deps,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_NAME_INVALID");
    expect(result.message).toBe("A name cannot be empty.");
    expect(result.suggestion).toBe(AGENT_REFUSAL_HINT.AGENT_NAME_INVALID);
  });

  it("a create that fails WITHOUT a code is `AGENT_REGISTER_FAILED`, not a shared code", async () => {
    const board = hostedBoard();
    board.refuseCreate({ code: "NOT_AUTHENTICATED", message: "Unauthorized" });
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada" },
      board.deps,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_REGISTER_FAILED");
    expect(result.message).toBe("Unauthorized");
  });

  it("a board that cannot be read registers nothing and says so", async () => {
    const board = hostedBoard();
    board.failList();
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada" },
      board.deps,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AGENT_REGISTER_FAILED");
    expect(board.created).toEqual([]);
  });

  it("a RACING create (AGENT_NAME_TAKEN) re-reads the board instead of failing", async () => {
    const board = hostedBoard();
    board.refuseCreate({ code: "AGENT_NAME_TAKEN", message: "taken" });
    // The other machine got there first: the row exists on the next read.
    const original = board.deps.hosted.list;
    let calls = 0;
    board.deps.hosted.list = async (dir) => {
      calls += 1;
      if (calls === 2) {
        board.rows.push({
          id: "ag_1",
          name: "ada",
          role: "worker",
          harness: "pi",
          harnessVersion: null,
        });
      }
      return original(dir);
    };
    const result = await registerAttachOnline(
      { projectDir, target: "online", name: "ada" },
      board.deps,
    );
    if (!result.ok) throw new Error(`expected a presentation, got ${result.code}`);
    // One sentence, and it is the true one: the board already knew the name. The
    // socket's AGENT_ALREADY_LIVE is then what refuses the second live session.
    expect(result.registration.line).toBe("attached as ada");
    expect(board.rows).toHaveLength(1);
  });

  it("a refused harness REFRESH does not block the attach — the row exists", async () => {
    const board = hostedBoard([
      { id: "ag_1", name: "Ada", role: "worker", harness: "pi", harnessVersion: "1.0.0" },
    ]);
    board.refuseRefresh({ code: "FORBIDDEN", message: "This token cannot write." });
    const logged: string[] = [];
    const result = await registerAttachOnline(
      {
        projectDir,
        target: "online",
        name: "Ada",
        harnessVersion: "1.6.2",
        log: (line) => logged.push(line),
      },
      board.deps,
    );
    if (!result.ok) throw new Error("a drift refresh must never block an attach");
    expect(result.registration.line).toBe("attached as Ada");
    // The row keeps the version it had, and the failure is NAMED on the log.
    expect(result.registration.harnessVersion).toBe("1.0.0");
    expect(result.registration.refreshHarness).toBe(false);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("FORBIDDEN");
  });

  it("the dispatcher chooses the surface the attach is talking to", async () => {
    const board = hostedBoard();
    const online = await registerAttach(
      { projectDir, target: "online", name: "ada" },
      board.deps,
    );
    expect(online.ok).toBe(true);
    expect(board.created).toHaveLength(1);

    // A `--local` attach writes the FILE and never reaches the hosted board, so
    // the same name lives on both boards without either one learning the other.
    const local = await registerAttach({ projectDir, target: "local", name: "ada" });
    expect(local.ok).toBe(true);
    expect(listAgents(projectDir).map((r) => r.name)).toEqual(["ada"]);
    expect(board.created).toHaveLength(1);
  });
});

/**
 * A NAME registers; a session ALIAS does not (ticket x03nmltjryq2sl5jlntv8mei).
 *
 * `agents chat` and the pi extension attach with whatever `resolveAgentIdentity()`
 * answers, and that one field means two things: `VIBEFLOW_ACTOR=ada` is a name a
 * human chose, `pi-1479` is a per-process alias derived from the process tree. Only
 * the first can be a row — the alias dies with the session, so a row for it is a
 * row per session that nobody can ever chat to again.
 */
describe("attachRegistrationName — which attaches register", () => {
  it("an EXPLICIT name (VIBEFLOW_ACTOR) registers", () => {
    expect(attachRegistrationName({ id: "ada", source: "env" })).toBe("ada");
    expect(attachRegistrationName({ id: "  Ada  ", source: "env" })).toBe("Ada");
  });

  it("a DERIVED process alias does not — it is not an agent, it is this session", () => {
    expect(attachRegistrationName({ id: "pi-1479", source: "pi-session" })).toBeNull();
  });

  it("no identity at all registers nothing", () => {
    expect(attachRegistrationName({ source: "none" })).toBeNull();
    expect(attachRegistrationName(null)).toBeNull();
    expect(attachRegistrationName(undefined)).toBeNull();
    // An empty explicit name is not a name (and would be refused by the board).
    expect(attachRegistrationName({ id: "   ", source: "env" })).toBeNull();
  });
});
