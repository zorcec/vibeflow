/**
 * `vibeflow agents run` — the attach an operator STARTS AND FORGETS (P4-1).
 *
 * WHY THIS EXISTS ON TOP OF `agents chat`: chat is a conversation command (flag
 * salad, a JSON envelope, notes on stderr); run is the one line an operator
 * reads once and then stops thinking about. It presents an agent (registering
 * the row when the name is new), holds the same chat/stream attach, prints
 * exactly ONE line of state, and on Ctrl-C or SIGTERM leaves NOTHING behind: the
 * socket is closed, the presence is gone by construction (a socket IS presence),
 * and the project's attach lock is already cleared.
 *
 * WHAT IT IS NOT — and this is the design, not a missing feature:
 *   - **Not a daemon.** It does not fork, detach, double-fork or write a pidfile
 *     of its own. The shell's process management (foreground, `&`, systemd, a
 *     terminal tab) is the supervisor; inventing a second one would fight it.
 *   - **Not a harness.** It spawns no `pi`: the harness the operator is sitting
 *     in is the harness. `agents run` only makes this machine's terminal
 *     PRESENT on the board (the same socket `agents chat` opens), which is what
 *     a row needs to be clickable and what a chat needs to reach a human.
 *   - **Deregistering is NOT deleting the row.** ADR-0008: a row is the durable
 *     identity, presence is computed at read time and never stored. So "clean
 *     exit" means the socket closes and the board stops listing the agent as
 *     live — never that the registry loses an agent a human created.
 *
 * WHAT IT *DOES* NOW SAY, once, before the line: the board's brief and this
 * agent's ticket briefs (P5-1, ./brief.ts). That is the one thing a session
 * cannot be useful without, it is composed from the board rather than inherited
 * from whatever the harness happened to load, and it is printed once — never
 * written back — so resuming cannot stack copies. A board with no brief injects
 * nothing at all.
 *
 * THE LOCK IS THE ONE-ATTACH RULE, reused verbatim (`.vibeflow/pi-extension.lock`,
 * the file the pi extension writes). A second `agents run` in the same project
 * refuses `STREAM_EXTENSION_ATTACHED` naming the holder, `--force` is the
 * deliberate override, and a dead holder's file is removed on read — a ghost can
 * never block a real attach.
 */
import {
  AGENT_ERROR_CODES,
  agentModelFromSettings,
  type AgentErrorCode,
  type AgentRole,
} from "@vibeflow-tools/shared";
import {
  clearExtensionLock,
  readExtensionLock,
  writeExtensionLock,
  type ExtensionLock,
} from "../../pi-extension/lock.js";
import { readStreamConfig, type StreamConfig } from "../../pi-extension/target.js";
import { readBoardBrief, findAgentByName, AgentRegistryError } from "./registry.js";
import { registerAttach, type RegisterAttachDeps } from "./register-attach.js";
import { sessionBrief, type SessionBrief } from "./brief.js";
import { agentRefusalHint } from "./refusal-hint.js";
import { listTasks } from "../tasks.js";
import { agentNameKey } from "@vibeflow-tools/shared";
import {
  StreamRegistrationRefusedError,
  createStreamAdapter,
  type StreamAdapter,
  type StreamAdapterOptions,
} from "./stream-adapter.js";

/**
 * The refusal codes this command can produce, all named for the fix.
 *
 * The registry's own codes ride through UNCHANGED (`AgentErrorCode`): a code
 * this command invents for a registry refusal is a code that can disagree with
 * the same refusal on the route, which is how `AGENT_NAME_INVALID` used to
 * arrive as `AGENT_NAME_TAKEN` here (ticket broce76v).
 */
export type AgentRunRefusalCode =
  | "STREAM_EXTENSION_ATTACHED"
  | "STREAM_ATTACH_FAILED"
  | "AGENT_REGISTRY_UNREADABLE"
  | "AGENT_REGISTER_FAILED"
  | AgentErrorCode;

export interface AgentRunRefusal {
  ok: false;
  code: AgentRunRefusalCode;
  message: string;
  suggestion: string;
}

export interface AgentRunStarted {
  ok: true;
  /** The name the board will show — the registry row's spelling when there is one. */
  agent: string;
  /** True when THIS run created the row (a new name), false when it presented one. */
  registered: boolean;
  /** The row's role when it is registered, else null (an unregistered identity). */
  role: AgentRole | null;
  /**
   * The harness version the row now carries (P4-3), or null when it is not
   * knowable. A ROW FACT, never presence: an absent version means "unmeasured",
   * so every surface renders "unknown" rather than inventing a number.
   */
  harnessVersion: string | null;
  input: "on" | "off";
  target: "local" | "online";
  /** The ONE line of state. Empty when `announce` is false. */
  line: string;
  /**
   * The board's standing instructions plus this agent's ticket briefs, injected
   * once at session start (P5-1). Present-and-empty is the honest answer when
   * the board authored no brief — `text: ""` means NOTHING was injected and no
   * placeholder was printed, which is a different fact from "the brief is empty"
   * and must never be rendered as if the board had spoken.
   */
  brief: SessionBrief;
  /**
   * Stop everything, idempotent: close the socket, then release the lock. Safe
   * to call twice (SIGINT followed by SIGTERM is one shutdown, not two).
   */
  stop: () => void;
}

export type AgentRunResult = AgentRunStarted | AgentRunRefusal;

/** Seams. Every one of them is a filesystem/process boundary a test must not touch. */
export interface AgentRunDeps {
  createAdapter: (options: StreamAdapterOptions) => StreamAdapter;
  readLock: (projectDir: string) => ExtensionLock | null;
  writeLock: (projectDir: string, lock: { pid: number; agent: string }) => void;
  clearLock: (projectDir: string, pid: number) => void;
  print: (line: string) => void;
  /**
   * The session-start brief channel, deliberately SEPARATE from `print`: the
   * state line is pinned to exactly one line, and a brief must be able to be
   * several without making that pin a lie. Same stream (stdout) by default —
   * the block is context the session starts with, not a diagnostic.
   */
  printBrief: (text: string) => void;
  /** Read the board's brief + this agent's tickets. Seam: tests must not need a board. */
  readBrief: (projectDir: string, agent: string) => SessionBrief;
  /**
   * The registration seam. Absent ⇒ the real writers (the local registry, or
   * `POST /api/v0/agents` on a hosted board). Present so a unit suite can prove
   * the ATTACH treats a refusal as a failed attach without a board anywhere.
   */
  registerAttach?: RegisterAttachDeps | undefined;
}

const defaultDeps: AgentRunDeps = {
  createAdapter: createStreamAdapter,
  readLock: readExtensionLock,
  writeLock: writeExtensionLock,
  clearLock: clearExtensionLock,
  print: (line) => process.stdout.write(`${line}\n`),
  printBrief: (text) => process.stdout.write(`${text}\n`),
  readBrief: readSessionBrief,
};

/**
 * What this session starts with: the board's brief, plus the `## Brief` of every
 * UNFINISHED ticket assigned to this agent (P5-1).
 *
 * WHOSE tickets: the ones this agent owns and has not finished — a `done`
 * ticket's brief is history, not an instruction, and another agent's ticket is
 * not this session's business. The cap lives in ./brief.ts.
 *
 * A FAILURE HERE NEVER FAILS THE ATTACH. "A missing brief must be silent and
 * harmless" also covers an unreadable one: the attach is why the operator ran
 * this command, and refusing to present an agent because a file has a stray
 * comma would make the brief the most brittle thing on the board. The diagnostic
 * goes to the log channel (stderr), never to the injected block.
 */
function readSessionBrief(projectDir: string, agent: string): SessionBrief {
  let brief: ReturnType<typeof readBoardBrief> = null;
  let tickets: Array<{ id: string; title: string; description: string }> = [];
  try {
    brief = readBoardBrief(projectDir);
  } catch {
    brief = null;
  }
  try {
    const key = agentNameKey(agent);
    tickets = listTasks(projectDir)
      .filter((t) => typeof t.agent === "string" && agentNameKey(t.agent) === key)
      .filter((t) => t.status !== "done")
      .map((t) => ({ id: t.id, title: t.title, description: t.description ?? "" }));
  } catch {
    tickets = [];
  }
  return sessionBrief({ brief, tickets });
}

export interface StartAgentRunOptions {
  projectDir: string;
  /**
   * The registry name to present. Absent = present the machine identity without
   * registering anything (the same `pi-<pid>`/`$VIBEFLOW_ACTOR` identity the
   * rest of the CLI stamps on writes).
   */
  name?: string | undefined;
  /** Role used only when this run registers a NEW row (default worker). */
  role?: AgentRole | undefined;
  /** `ws://…/api/stream/agent` or the hosted twin — resolved by the caller. */
  url: string;
  /** The attach credential: hosted PAT, or a per-run UUID on a local board. */
  token: string;
  target: "local" | "online";
  input: "on" | "off";
  /** `--force`: attach even when this project is already attached. */
  force?: boolean | undefined;
  /** False for `--quiet` / `--json`: hold the line, print nothing. */
  announce?: boolean | undefined;
  /** Called AFTER the socket is closed and the lock released, on a server close. */
  onFinished?: ((reason: string) => void) | undefined;
  /** Agent identity fallback when `name` is absent; the caller resolves it. */
  identityName?: string | undefined;
  /**
   * The harness version this run reports (`resolveHarnessVersion`). Recorded on
   * a NEW row, REFRESHED on an existing one — the attach is the `hello`, so it
   * is where drift becomes visible. `null`/absent never overwrites a known
   * version: "we could not ask" is not "the version changed".
   */
  harnessVersion?: string | null | undefined;
  pid?: number | undefined;
  /** Diagnostics channel (stderr on the CLI) — never the protocol. */
  log?: ((line: string) => void) | undefined;
  deps?: Partial<AgentRunDeps> | undefined;
}

/**
 * The ONE line. Pure, so the wording is a red test rather than a habit.
 *
 * `view-only` names the SETTING, not just the state ("stream.input off"), because
 * the operator's next question is always "which file do I fix".
 *
 * THE FIRST SEGMENT IS WHAT HAPPENED TO THE REGISTRY (`registration`):
 * `registered ada (worker) — the board lists it now` or `attached as ada`, the
 * sentence the SHARED rule answers (`attachRegistration`). It leads the line — and
 * replaces the bare name, because it already carries it — so the one thing an
 * operator must know (did the board learn this agent?) is the first thing read.
 * A run with NO name registers nothing, so it has no sentence and keeps the name
 * where it was: nothing happened to the registry and the line must not pretend
 * otherwise.
 */
export function agentRunLine(input: {
  agent: string;
  target: "local" | "online";
  input: "on" | "off";
  pid: number;
  /** The shared registration sentence, when the attach touched the registry. */
  registration?: string | undefined;
}): string {
  const board = input.target === "local" ? "local board" : "online board";
  const typing =
    input.input === "on" ? "input on" : "view-only (stream.input off)";
  const lead = input.registration ?? input.agent;
  return [lead, board, typing, `pid ${input.pid}`, "Ctrl-C to stop"].join(" · ");
}

/**
 * The typing permission for this run: an explicit `--input` wins, otherwise the
 * project's own `stream.input` (absent = off, the shipped default).
 *
 * OFF IS THE DEFAULT AND THE LINE SAYS SO. The alternative — inheriting chat's
 * `--input` default of "on" — would silently widen a project that never opted
 * in, which is the one direction this permission must never drift.
 */
export function resolveRunInputMode(input: {
  flag?: "on" | "off" | undefined;
  stored: StreamConfig;
}): "on" | "off" {
  if (input.flag !== undefined) return input.flag;
  return readStreamConfig(input.stored).input;
}

/**
 * Fall out of an `AgentRegistryError` with the code the refusal must carry.
 *
 * Exported so the hint map and this builder can be asserted together: the two
 * used to be separate implementations, and a test that had to spawn a binary to
 * compare them would not have caught the drift (ticket c7ajkzjs).
 */
export function registryRefusal(err: unknown): AgentRunRefusal | null {
  if (err instanceof AgentRegistryError) {
    // The CODE travels unchanged. Collapsing everything but ORCHESTRATOR_EXISTS
    // into AGENT_NAME_TAKEN made `agents run --name "   "` report a conflict
    // that did not exist — the same lie the route told (ticket broce76v).
    //
    // The HINT travels by code too, from the ONE map (ticket c7ajkzjs). This
    // function used to carry its own if/else whose fallback was the
    // duplicate-name sentence — correct only while `addAgent` was the sole
    // caller, and it would have explained a MISSING agent as a naming conflict
    // the first time a second path reached it.
    return {
      ok: false,
      code: err.code,
      message: err.message,
      suggestion: agentRefusalHint(err.code),
    };
  }
  return null;
}

/**
 * Fall out of a registration the BOARD refused BY NAME, with its own code.
 *
 * `agents run` is not the authority on who may stream: the board is, and it
 * already answers `AGENT_ALREADY_LIVE` when another machine is streaming under
 * this name (S12.2). Passing that through unchanged is what makes the operator's
 * one line name the actual fix ("that session holds the name") instead of
 * `STREAM_ATTACH_FAILED` + "Is the board running?" — a true sentence about a
 * board that is answering.
 *
 * ONLY the shared vocabulary's codes take this path. A code this build does not
 * know (a newer board) stays a generic attach failure with its own message,
 * rather than being cast into a type the compiler cannot hold.
 */
export function streamRefusal(err: unknown): AgentRunRefusal | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== "string") return null;
  if (!(AGENT_ERROR_CODES as readonly string[]).includes(code)) return null;
  return {
    ok: false,
    code: code as AgentErrorCode,
    // The board's own sentence: it names which agent is live and from where.
    message: err instanceof Error ? err.message : String(code),
    suggestion: agentRefusalHint(code),
  };
}

/**
 * Start the attach. Resolves once the board has acknowledged the registration.
 *
 * ORDER IS THE POINT: lock read → register/present the row → CLAIM the lock →
 * attach. The lock is claimed BEFORE the socket opens so two `agents run`s racing
 * in one project cannot both attach; the claim is released if the attach then
 * fails, because a lock left behind by a board that was not listening is
 * exactly the stale-lock bug Ctrl-C is supposed to stop causing.
 *
 * `--force` ATTACHES WITHOUT STEALING THE CLAIM: when a live holder exists, the
 * forced run leaves the survivor's lock exactly where it is (it is the
 * survivor's to release), so `--force` cannot turn the first agent's clean exit
 * into somebody else's stale lock. With no holder, --force is simply a plain
 * attach and claims like any other.
 */
export async function startAgentRun(
  options: StartAgentRunOptions,
): Promise<AgentRunResult> {
  const deps: AgentRunDeps = { ...defaultDeps, ...options.deps };
  const pid = options.pid ?? process.pid;
  const log = options.log ?? (() => {});

  // 1. ONE ATTACH PER PROJECT (decision D2) — the same lock the pi extension holds.
  //    Read unconditionally: the read is also what reaps a DEAD holder's file,
  //    so a ghost can never block a real attach (and --force needs to know
  //    whether a survivor is out there whose claim it must not take).
  const holder = deps.readLock(options.projectDir);
  if (holder !== null && options.force !== true) {
    return {
      ok: false,
      code: "STREAM_EXTENSION_ATTACHED",
      message:
        `This project is already attached as ${holder.agent || `pid ${holder.pid}`}` +
        ` (pid ${holder.pid}) — one attach per project.`,
      suggestion:
        "Stop that process (Ctrl-C), then start again. Pass --force only when the second agent is deliberate.",
    };
  }
  /** Only an attach that OWNS the project writes (and later removes) the claim. */
  const claiming = holder === null;

  // 2. PRESENT THE AGENT — ATTACHING IS REGISTERING (ticket
  //    x03nmltjryq2sl5jlntv8mei). The decision (default role, by-role wake
  //    default, whether the harness drifted, the one sentence) is the SHARED
  //    `attachRegistration`; this file only names the surface and applies it. A
  //    name a human added by hand is PRESENTED, never re-created — and its `role`
  //    and `notify` are nobody's business here.
  let agent = options.name?.trim() || options.identityName?.trim() || "";
  if (agent === "") agent = `cli-${pid}`;
  let registered = false;
  let role: AgentRole | null = null;
  let harnessVersion: string | null = options.harnessVersion ?? null;
  /** The shared sentence, when this run touched the registry at all. */
  let registrationLine: string | undefined;
  if (options.name !== undefined && options.name.trim() !== "") {
    const registration = await registerAttach(
      {
        projectDir: options.projectDir,
        target: options.target,
        name: options.name.trim(),
        harnessVersion: options.harnessVersion ?? null,
        ...(options.role !== undefined ? { role: options.role } : {}),
        log,
      },
      options.deps?.registerAttach,
    );
    if (!registration.ok) {
      // RULE 8: the board refused the row, so there is no row and there is no
      // attach. The refusal carries the BOARD's code and hint — never
      // `STREAM_ATTACH_FAILED`, which would describe a socket that was never
      // opened and tell the operator to start a board that just answered.
      return {
        ok: false,
        code: registration.code,
        message: registration.message,
        suggestion: registration.suggestion,
      };
    }
    // The ROW's spelling wins: the socket's agent name is what the roster
    // matches against `live`, and "Ada" vs "ada" would be a dot on nobody.
    agent = registration.registration.name;
    registered = registration.registration.action === "registered";
    role = registration.registration.role;
    harnessVersion = registration.registration.harnessVersion;
    registrationLine = registration.registration.line;
  }

  // 3. CLAIM the attach before the socket opens (see the ordering note above).
  if (claiming) deps.writeLock(options.projectDir, { pid, agent });

  let stopped = false;
  let adapter: StreamAdapter | null = null;
  /** Idempotent teardown: socket first, then OUR claim on the project. */
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    try {
      adapter?.stop();
    } finally {
      // Only release a claim WE took: a --force second agent never took one, and
      // `clearLock` is pid-guarded anyway, so a survivor keeps its own file.
      if (claiming) deps.clearLock(options.projectDir, pid);
    }
  };

  // The row's optional model (`settings.model`): absent ⇒ the adapter passes
  // NO `--model` flag, i.e. the harness default this machine always used.
  const agentRow = findAgentByName(options.projectDir, agent);
  const model = agentModelFromSettings(agentRow?.settings);
  adapter = deps.createAdapter({
    url: options.url,
    token: options.token,
    agent,
    ...(model !== null ? { model } : {}),
    pid,
    ...(options.input === "off" ? { input: "off" as const } : {}),
    cwd: options.projectDir,
    // Attaching IS watching: the row in the Watching popover and the chat are
    // one presence (owner, 2026-12-07), so run holds the follower row too.
    follower: {
      projectDir: options.projectDir,
      target: options.target === "online" ? ("online" as const) : ("local" as const),
    },
    log,
    // The server closing the socket for good is a shutdown too: clean up
    // FIRST, then let the caller decide what to print and how to exit. A
    // survivor that kept the lock after the board went away would make the
    // next start refuse for a project nobody is attached to.
    onFinished: (reason: string) => {
      stop();
      options.onFinished?.(reason);
    },
  });

  try {
    await adapter.start();
  } catch (err) {
    // A board that is not listening is a refusal, and it must not leave the
    // lock behind — that is the stale-lock-after-Ctrl-C bug in its other form.
    stop();
    // THE BOARD'S OWN REFUSAL, AS ITSELF (S12.2): a live board that says
    // `AGENT_ALREADY_LIVE` must not be reported as unreachable, and the operator
    // must not be told to start a board that just answered.
    const refused = streamRefusal(err);
    if (refused !== null) return refused;
    const named =
      err instanceof StreamRegistrationRefusedError ? err : null;
    return {
      ok: false,
      code: "STREAM_ATTACH_FAILED",
      message:
        named === null
          ? err instanceof Error
            ? err.message
            : String(err)
          : `the board refused this registration: ${named.code} — ${named.message}`,
      suggestion:
        named === null
          ? "Is the board running? Start it with `vibeflow serve`, then run this again."
          : "The board answered, so it is running — fix what the refusal names, then run this again.",
    };
  }

  // The ONE line is built either way: `--quiet` suppresses the PRINT, not the
  // state, so `--json` can carry the same sentence in its payload.
  const line = agentRunLine({
    agent,
    target: options.target,
    input: options.input,
    pid,
    ...(registrationLine === undefined ? {} : { registration: registrationLine }),
  });
  // SESSION START (P5-1) — the board's standing instructions, injected ONCE.
  // Composed from current board state and printed; never appended to a document
  // and never written back, so a resumed session reads the same single block
  // instead of stacking a second and third copy of it. Emitted BEFORE the state
  // line so the line stays the last thing on the terminal (it is what the
  // operator acts on: "Ctrl-C to stop"), and through its OWN channel so the
  // "exactly one line" pin still means what it says.
  const brief = deps.readBrief(options.projectDir, agent);
  if (options.announce !== false) {
    // Nothing to say is SILENT: no heading, no placeholder, no apology.
    if (brief.text !== "") deps.printBrief(brief.text);
    deps.print(line);
  }

  return {
    ok: true,
    agent,
    registered,
    role,
    harnessVersion,
    input: options.input,
    target: options.target,
    line,
    brief,
    stop,
  };
}
