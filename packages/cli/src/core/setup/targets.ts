/**
 * `vibeflow setup <agent>` — the ONE registry of agent integrations.
 *
 * Each target owns three answers: how to DETECT that the agent is in use, how
 * to INSTALL the integration (or say honestly that there is none yet), and
 * what is currently on disk (installed? stale?). The CLI command renders these
 * answers; it never learns a path or a file name of its own, so adding an
 * agent means adding one entry here and nothing else.
 *
 * `planned` targets never write. They answer `ok: true, wrote: false` with a
 * message that points at the integration that works today for ANY agent: the
 * `vibeflow notifications --follow --exec '<cmd>'` pipe (C2). A half-built
 * installer that writes something only to look finished is worse than none.
 *
 * Decision: parent ticket 4e4feca1 (agent integration surface), sub-ticket
 * C4 6b437690.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CLI_VERSION } from "../../version.js";

export interface SetupResult {
  ok: boolean;
  target: string;
  path?: string;
  wrote: boolean;
  message: string;
}

export interface AgentTarget {
  id: "pi" | "claude" | "codex";
  title: string;
  support: "ready" | "planned";
  detect(home: string): { present: boolean; evidence: string };
  install(o: {
    home: string;
    projectDir: string;
    /**
     * The project the follower should READ — the nearest ancestor holding
     * `.vibeflow`, or null when the command ran outside a board. Distinct from
     * `projectDir` (where files are installed), because those two are only the
     * same when you happen to stand in your project when installing
     * (ticket jnvy30lo180ttvxklp0m9vai).
     */
    boardProject?: string | null;
    project: boolean;
    force: boolean;
    dryRun: boolean;
    version: string;
    /** Source of the built streaming extension; defaults to this CLI's artefact. */
    streamSource?: string | null;
  }): SetupResult;
  status(o: {
    home: string;
    projectDir: string;
    project: boolean;
    /** Source of the built streaming extension; defaults to this CLI's artefact. */
    streamSource?: string | null;
  }): {
    installed: boolean;
    version?: string;
    drift?: boolean;
    /**
     * WHICH parts drifted, in human words. `drift` alone cannot explain itself:
     * a missing role skill and a stale extension are different problems, and the
     * renderer used to print "is 0.29.0, this CLI is 0.29.0 — run --force" for
     * both, which is a message that lies about its own cause.
     */
    driftReasons?: string[];
    path?: string;
    /** Every file this integration owns, for --uninstall. */
    extraPaths?: string[];
  };
}

/** The pi extension file `vibeflow setup pi` owns — global and project scope. */
export const PI_EXTENSION_FILE = "vibeflow-notifications.js";

/** First line of every file this module writes: `// vibeflow-cli: <version>`. */
const STAMP_PATTERN = /^\/\/ vibeflow-cli: (.+)$/;

/**
 * Where the pi extension lives for a scope: pi's documented auto-discovery
 * locations (`~/.pi/agent/extensions/` global, `.pi/extensions/` project).
 */
export function piExtensionPath(o: {
  home: string;
  projectDir: string;
  project: boolean;
}): string {
  return o.project
    ? join(o.projectDir, ".pi", "extensions", PI_EXTENSION_FILE)
    : join(o.home, ".pi", "agent", "extensions", PI_EXTENSION_FILE);
}

/**
 * The pi STREAMING extension `vibeflow setup pi` also owns (the agent-socket
 * half: attach + Watching row + D2 lock). Without it a setup only produces
 * the notifications follower — a row with no socket behind it, which the
 * board correctly renders as not-clickable (ticket mitbx8exo7e7f1a4o1pbfnn1:
 * "pi-577 is not clickable" — the follower row existed, nothing ever
 * attached, because no registration path installed this file).
 */
export const PI_STREAM_EXTENSION_FILE = "vibeflow-pi.js";

/** Same auto-discovery directories as the notifications extension. */
export function piStreamExtensionPath(o: {
  home: string;
  projectDir: string;
  project: boolean;
}): string {
  return o.project
    ? join(o.projectDir, ".pi", "extensions", PI_STREAM_EXTENSION_FILE)
    : join(o.home, ".pi", "agent", "extensions", PI_STREAM_EXTENSION_FILE);
}

/**
 * Where THIS CLI run's built streaming extension lives. Two real layouts ship:
 * `dist/index.js` (package entry — the sibling is `dist/extensions/…`) and
 * `dist/cli/index.js` (cli layout — one level up). Null when the entry is not
 * a real file (PATH shim, tsx) or the artefact was not built — the caller
 * then installs the notifications half only and says so, never failing the
 * install over a missing artefact.
 */
export function resolvePiStreamSource(cliEntry: string | null): string | null {
  if (cliEntry === null) return null;
  try {
    const dir = dirname(cliEntry);
    const candidates = [
      join(dir, "extensions", PI_STREAM_EXTENSION_FILE),
      join(dir, "..", "extensions", PI_STREAM_EXTENSION_FILE),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Copy the built streaming extension to its auto-discovery location,
 * prepending the same `// vibeflow-cli: <version>` stamp the notifications
 * extension carries, so `--check`/`--force` treat both halves identically.
 */
export function writePiStreamExtension(o: {
  source: string;
  dest: string;
  version: string;
}): void {
  const content = readFileSync(o.source, "utf-8");
  mkdirSync(dirname(o.dest), { recursive: true });
  writeFileSync(o.dest, `// vibeflow-cli: ${o.version}\n${content}`, "utf-8");
}

/**
 * The role skills this CLI installs next to the extensions (ticket
 * i520vjpcogvxmogwehzu2o76). They are exactly the two roles the board knows:
 * an orchestrator routes work, a worker does it. Installed at the same
 * auto-discovery root pi uses for extensions, so `setup pi` remains the ONE
 * command a user needs.
 */
export const PI_SKILL_NAMES = ["vibeflow-orchestrator", "vibeflow-worker"] as const;

/** Where the role skills live: the same scope choice as the extensions. */
export function piSkillsDir(o: {
  home: string;
  projectDir: string;
  project: boolean;
}): string {
  return o.project
    ? join(o.projectDir, ".pi", "skills")
    : join(o.home, ".pi", "agent", "skills");
}

/**
 * Where THIS CLI run's built skills live (`dist/skills/`, next to the entry).
 * Null when the run carries no built artefacts — same rule as the streaming
 * extension: report the absence, never fail the install over it.
 */
export function resolvePiSkillsSource(cliEntry: string | null): string | null {
  if (cliEntry === null) return null;
  try {
    const dir = dirname(cliEntry);
    for (const candidate of [join(dir, "skills"), join(dir, "..", "skills")]) {
      if (existsSync(join(candidate, PI_SKILL_NAMES[0], "SKILL.md"))) return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/** Are both role skills already on disk at this directory? */
export function piSkillsInstalled(dir: string): boolean {
  return PI_SKILL_NAMES.every((name) => existsSync(join(dir, name, "SKILL.md")));
}

/**
 * Copy the shipped skills into the discovery directory. Overwrites on purpose:
 * a skill is instructions, and a stale copy teaches the wrong loop. That is the
 * opposite of the extension files, where a silent overwrite would hide local
 * edits — hence `--force` there and always-refresh here.
 */
export function writePiSkills(o: { source: string; dir: string }): string[] {
  const names = readdirSync(o.source, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    mkdirSync(join(o.dir, name), { recursive: true });
    cpSync(join(o.source, name), join(o.dir, name), { recursive: true });
  }
  return names;
}

/**
 * The installed version stamp, or undefined when the file is missing, has no
 * stamp, or cannot be read. Never throws: a status probe must answer even when
 * the file is unreadable (the caller reports that as drift, not as a crash).
 */
function readStampedVersion(path: string): string | undefined {
  try {
    const firstLine = readFileSync(path, "utf-8").split("\n", 1)[0] ?? "";
    return STAMP_PATTERN.exec(firstLine.trim())?.[1]?.trim();
  } catch {
    return undefined;
  }
}

/** The first set, non-blank env var with this prefix — proof an agent is running. */
function firstEnvWithPrefix(prefix: string): string | undefined {
  for (const key of Object.keys(process.env)) {
    if (!key.startsWith(prefix)) continue;
    const value = process.env[key];
    if (value === undefined || value.trim() === "") continue;
    return key;
  }
  return undefined;
}

/**
 * Detection shared by every target: an agent-specific env var, or a config
 * directory the agent creates for itself. The evidence string names exactly
 * which one matched, so "not detected" is never a mystery.
 */
function detectAgent(o: {
  envPrefix: string;
  dirs: string[];
}): { present: boolean; evidence: string } {
  const key = firstEnvWithPrefix(o.envPrefix);
  if (key !== undefined) return { present: true, evidence: `env ${key}` };
  for (const dir of o.dirs) {
    if (existsSync(dir)) return { present: true, evidence: `dir ${dir}` };
  }
  return {
    present: false,
    evidence: `no ${o.envPrefix}* env var and no ${o.dirs.join(" / ")}`,
  };
}

/**
 * The message every `planned` target returns. One spelling: whatever the agent
 * is, the pipe that works today is the same CLI command.
 */
export function plannedMessage(title: string): string {
  return (
    `${title} is not supported yet (planned) — the generic pipe works today: ` +
    "vibeflow notifications --follow --exec '<cmd>'"
  );
}

const piTarget: AgentTarget = {
  id: "pi",
  title: "pi",
  support: "ready",
  detect(home) {
    return detectAgent({
      envPrefix: "PI_",
      dirs: [join(home, ".pi", "agent")],
    });
  },
  install(o) {
    const path = piExtensionPath(o);
    const streamPath = piStreamExtensionPath(o);
    const source =
      o.streamSource !== undefined
        ? o.streamSource
        : resolvePiStreamSource(defaultCliEntry());
    // Role skills carry no version stamp, so "current" is not knowable from
    // disk: every run that CARRIES them refreshes them. A stale skill teaches
    // the wrong loop, and the copy is two small files.
    const skillsSource = resolvePiSkillsSource(defaultCliEntry());
    const skillsDir = piSkillsDir(o);
    const wantSkills = skillsSource !== null;
    const notifExists = existsSync(path);
    const notifVersion = readStampedVersion(path);
    const streamExists = existsSync(streamPath);
    const streamCurrent =
      streamExists && readStampedVersion(streamPath) === o.version;
    // BOTH halves install: the follower alone produces a Watching row with
    // nothing behind it (ticket mitbx8exo7e7f1a4o1pbfnn1). Same rule as the
    // notifications file: written when absent, rewritten only on --force —
    // so a stale file surfaces as drift for `--check`, never as a silent
    // overwrite. The streaming half is skipped, with a named message, when
    // this CLI run carries no built artefact (tsx, PATH shim).
    const wantNotif = o.force || !notifExists;
    const wantStream = source !== null && (o.force || !streamCurrent);
    if (!wantNotif && !wantStream && !wantSkills) {
      return {
        ok: true,
        target: "pi",
        path,
        wrote: false,
        message:
          `already installed${notifVersion ? ` (${notifVersion})` : ""} at ${path} — ` +
          "pass --force to overwrite",
      };
    }
    if (o.dryRun) {
      const wanted = [
        wantNotif ? path : null,
        wantStream ? streamPath : null,
        wantSkills ? skillsDir : null,
      ].filter((p): p is string => p !== null);
      return {
        ok: true,
        target: "pi",
        path,
        wrote: false,
        message: `dry run: would write ${wanted.join(" and ")}`,
      };
    }
    try {
      if (wantNotif) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(
          path,
          renderPiExtension(o.version, defaultCliEntry(), o.boardProject ?? o.projectDir),
          "utf-8",
        );
      }
      if (wantStream && source !== null) {
        writePiStreamExtension({ source, dest: streamPath, version: o.version });
      }
      if (wantSkills && skillsSource !== null) {
        writePiSkills({ source: skillsSource, dir: skillsDir });
      }
    } catch (error) {
      return {
        ok: false,
        target: "pi",
        path,
        wrote: false,
        message: `could not write ${path}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
    const parts: string[] = [];
    if (wantNotif) {
      parts.push(`installed pi extension ${o.version} at ${path}`);
    } else {
      parts.push(
        `notifications extension already installed${notifVersion ? ` (${notifVersion})` : ""} at ${path}`,
      );
    }
    if (wantStream) {
      parts.push(`installed streaming extension ${o.version} at ${streamPath}`);
    } else if (source === null) {
      parts.push(
        "streaming extension not bundled with this CLI run — skipped (notifications half installed)",
      );
    }
    if (wantSkills) {
      parts.push(
        `installed role skills (${PI_SKILL_NAMES.join(", ")}) at ${skillsDir}`,
      );
    } else {
      parts.push(
        "role skills not bundled with this CLI run — skipped (run from an installed package to get them)",
      );
    }
    // `wrote` means the EXTENSION files changed: the restart hint follows it
    // because /reload is what reloads extension code. A skills-only refresh is
    // still reported in the message, but it must not claim the extension moved.
    const wroteExtension = wantNotif || (wantStream && source !== null);
    return {
      ok: true,
      target: "pi",
      path,
      wrote: wroteExtension,
      message: parts.join("; "),
    };
  },
  status(o) {
    const path = piExtensionPath(o);
    const streamPath = piStreamExtensionPath(o);
    const source =
      o.streamSource !== undefined
        ? o.streamSource
        : resolvePiStreamSource(defaultCliEntry());
    const notifExists = existsSync(path);
    const streamExists = existsSync(streamPath);
    // A run that carries skills must report them missing as drift — the same
    // honesty as the streaming half, and the reason `--check` is useful.
    const skillsSource = resolvePiSkillsSource(defaultCliEntry());
    const skillsMissing = skillsSource !== null && !piSkillsInstalled(piSkillsDir(o));
    if (!notifExists && !streamExists) return { installed: false, path };
    const installed = readStampedVersion(path);
    // The streaming half counts as drift ONLY when this CLI run could have
    // installed it (the built artefact is next to the entry): a dev run via
    // tsx or a PATH shim must not report drift it cannot cure.
    const streamDrift =
      source !== null &&
      (!streamExists || readStampedVersion(streamPath) !== CLI_VERSION);
    // Name the cause. `--check` must never say "is 0.29.0, this CLI is 0.29.0".
    const driftReasons: string[] = [];
    if (!notifExists) driftReasons.push("notifications extension is not installed");
    else if (installed !== CLI_VERSION) {
      driftReasons.push(`notifications extension is ${installed ?? "unstamped"}, expected ${CLI_VERSION}`);
    }
    if (streamDrift) {
      driftReasons.push(
        streamExists
          ? `streaming extension is ${readStampedVersion(streamPath) ?? "unstamped"}, expected ${CLI_VERSION}`
          : "streaming extension is missing",
      );
    }
    if (skillsMissing) {
      driftReasons.push(`role skills are missing at ${piSkillsDir(o)}`);
    }
    return {
      installed: true,
      ...(installed !== undefined ? { version: installed } : {}),
      // No readable stamp is drift: the file cannot prove it matches this CLI.
      drift: driftReasons.length > 0,
      ...(driftReasons.length > 0 ? { driftReasons } : {}),
      path,
      ...(source !== null && streamExists ? { extraPaths: [streamPath] } : {}),
      // Skills are ours too: uninstall must not leave them instructing agents.
      ...(piSkillsInstalled(piSkillsDir(o))
        ? { extraPaths: [
            ...(source !== null && streamExists ? [streamPath] : []),
            piSkillsDir(o),
          ] }
        : {}),
    };
  },
};

const claudeTarget: AgentTarget = {
  id: "claude",
  title: "claude",
  support: "planned",
  detect(home) {
    return detectAgent({
      envPrefix: "CLAUDE_",
      dirs: [join(home, ".claude")],
    });
  },
  install() {
    return {
      ok: true,
      target: "claude",
      wrote: false,
      message: plannedMessage("claude"),
    };
  },
  status() {
    return { installed: false };
  },
};

const codexTarget: AgentTarget = {
  id: "codex",
  title: "codex",
  support: "planned",
  detect(home) {
    return detectAgent({ envPrefix: "CODEX_", dirs: [join(home, ".codex")] });
  },
  install() {
    return {
      ok: true,
      target: "codex",
      wrote: false,
      message: plannedMessage("codex"),
    };
  },
  status() {
    return { installed: false };
  },
};

/** Every target, in the order `vibeflow setup` lists them. */
export function getTargets(): AgentTarget[] {
  return [piTarget, claudeTarget, codexTarget];
}

/** One target by id; undefined for an unknown id (the command reports usage). */
export function findTarget(id: string): AgentTarget | undefined {
  return getTargets().find((t) => t.id === id);
}

/**
 * The CLI entry embedded in the extension: the script this process is running
 * (`vibeflow` from an install, `dist/index.js` from a checkout) when it is a
 * real file. Null tells the extension to resolve `vibeflow` on PATH instead.
 */
function defaultCliEntry(): string | null {
  const argv1 = process.argv[1];
  if (!argv1) return null;
  try {
    const abs = resolve(argv1);
    return existsSync(abs) && /\.[cm]?js$/.test(abs) ? abs : null;
  } catch {
    return null;
  }
}

/**
 * The pi extension this CLI installs — ONE self-contained ES module with no
 * imports beyond Node builtins, so it keeps working after the CLI package is
 * upgraded, moved, or removed (the only link back is the `CLI_ENTRY` path, and
 * a missing one degrades to `vibeflow` on PATH).
 *
 * API it targets (`@earendil-works/pi-coding-agent` docs/extensions.md):
 * - `export default function (pi: ExtensionAPI)` — the documented factory form;
 * - `pi.on("session_start" | "session_shutdown")` — docs require background
 *   processes to start in `session_start`, never from the factory, and to be
 *   closed by an idempotent `session_shutdown` handler;
 * - `pi.sendMessage({customType, content, display}, {triggerTurn})`;
 * - `pi.registerCommand(name, {description, handler})` + `ctx.ui.notify`.
 *
 * The child is pinned with `--since <start iso>`: `--follow` replays its newest
 * page when it starts, and a session must not re-announce old events as work.
 */
export function renderPiExtension(
  version: string,
  cliEntry: string | null = defaultCliEntry(),
  /**
   * The project the extension should FOLLOW — the directory `vibeflow setup pi`
   * was run in. Pinned because the child otherwise inherits pi's cwd, and a
   * session started in a PARENT directory (a workspace root with its own
   * `.vibeflow`) then follows that unrelated local store instead of the linked
   * board the user installed this for. `VIBEFLOW_NOTIFY_PROJECT` overrides it
   * at runtime (a missing pinned dir falls back to the current cwd).
   */
  projectDir: string | null = null,
): string {
  return `// vibeflow-cli: ${version}
// Generated by \'vibeflow setup pi\' — rerun that command to refresh it.
// Streams vibeflow task notifications into pi: one line per event, no detail —
// run \'vibeflow tasks --get <taskId>\' for that. Read-only: it never writes.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const CUSTOM_TYPE = "vibeflow-notifications";

// What the agent needs to DO with a line, in as few words as possible. It
// rides the system prompt (before_agent_start) instead of a chat message:
// standing rule, no turn burned, and it survives a long session.
const INSTRUCTIONS = [
  "Vibeflow notifications arrive as: task <id> <type> (<changed>, or the value).",
  "A task.comment is a request: read it (vibeflow tasks --get <id>) and answer ON THAT TASK with vibeflow tasks --edit <id> --comment \\"<reply>\\" — briefly, and never answer your own comments.",
  "Any other event: act only if it touches work you own.",
].join("\\n");
// Resolved when this file was installed; null means "vibeflow" on PATH.
const CLI_ENTRY = ${JSON.stringify(cliEntry)};
// The project this integration was installed for. Without it the child runs in
// whatever directory pi happens to start in, which is how a session in a
// parent folder silently followed the wrong (local, empty) store.
const INSTALL_PROJECT = ${JSON.stringify(projectDir)};
// NO --local: the CLI already resolves the backend per project (online
// when the project is linked, local otherwise), and forcing --local made
// the extension read an empty \'.vibeflow/notifications.jsonl\' in every
// ONLINE project — connected, silent, useless. Let the same resolver the
// terminal uses pick the feed.
const CLI_ARGS = ["notifications", "--follow", "--json"];

// Keys a write always stamps, so they never answer "what happened": a status
// move arrives as (updatedAt,status,assigneeId,assigneeOrigin,verified) and the
// one word a reader needs is "status". Display-only filtering — the event
// payload stays untouched, so nothing is hidden from a consumer that reads the
// JSON itself.
const NOISE_KEYS = ["updatedAt", "sortKey", "rev", "author", "verified",
  "assigneeOrigin", "attentionReasonId", "assigneeId"];

function describeEvent(event) {
  // 'changed' names the fields a write touched; events without it (comment,
  // claim, create) carry the new values instead, so show those keys rather
  // than a bare "-" that told the reader nothing.
  const fromChanged = Array.isArray(event.changed) && event.changed.length > 0;
  const keys = fromChanged
    ? event.changed
    : event.to && typeof event.to === "object"
      ? Object.keys(event.to)
      : [];
  const meaningful = keys.filter((key) => NOISE_KEYS.indexOf(key) < 0);
  const shown = meaningful.length > 0 ? meaningful.join(",") : fromChanged ? "-" : "-";
  return "task " + event.taskId + " " + event.type + " (" + shown + ")";
}

/** The one piece of substance an event type deserves, from a fetched task. */
function detailFrom(event, task) {
  if (task === null || task === undefined) return null;
  if (event.type === "task.create" && typeof task.title === "string") {
    return { title: task.title };
  }
  if (event.type === "task.comment") {
    const comments = Array.isArray(task.comments) ? task.comments : [];
    const last = comments[comments.length - 1];
    if (last && typeof last.body === "string") return { comment: last.body };
    return null;
  }
  if (event.type === "task.file") {
    const files = Array.isArray(task.files) ? task.files : [];
    const last = files[files.length - 1];
    if (last && typeof last.name === "string") return { file: last.name };
    return null;
  }
  return null;
}

/** The line, plus the one piece of substance the event type deserves. */
function describeWith(event, detail) {
  const base = describeEvent(event);
  if (detail === null || detail === undefined) return base;
  try {
    if (event.type === "task.comment" && detail.comment) {
      return base + " · " + clip(detail.comment);
    }
    if (event.type === "task.create" && detail.title) {
      return base + ' · "' + clip(detail.title) + '"';
    }
    if (event.type === "task.file" && detail.file) {
      return base + " · " + clip(detail.file);
    }
    if (event.type === "task.update" && formalues(event)) return base + " · " + formalues(event);
  } catch {
    // A malformed detail must never suppress the line itself.
  }
  return base;
}

/** 'status: in-progress'-style summary from the event's own 'to' payload. */
function formalues(event) {
  const to = event && event.to;
  if (!to || typeof to !== "object") return null;
  const keys = Object.keys(to).filter(function (key) {
    return NOISE_KEYS.indexOf(key) < 0 && key !== "commentId";
  }).slice(0, 2);
  if (keys.length === 0) return null;
  return keys.map(function (key) { return key + ": " + clip(to[key]); }).join(", ");
}

function errorText(error) {
  if (error && typeof error.message === "string") return error.message;
  return String(error);
}

// ── substance ────────────────────────────────────────────────────────────────
// The EVENT is deliberately thin (id + what changed, never content), so the
// line names the action and nothing else. A reader then has to run a command to
// learn anything. One extra read per COMMENT or CREATE event fixes that without
// fattening the payload or the wire: the text is fetched here, on the spot.
const EXCERPT_CHARS = 70;

function clip(text) {
  const flat = String(text).replace(/\\s+/g, " ").trim();
  return flat.length > EXCERPT_CHARS ? flat.slice(0, EXCERPT_CHARS - 1) + "\u2026" : flat;
}

/** 'tasks --get <id> --json' in the followed project; null when unavailable. */
function readTask(taskId, onDetail) {
  const command = CLI_ENTRY === null ? "vibeflow" : process.execPath;
  const args = CLI_ENTRY === null ? ["tasks"] : [CLI_ENTRY, "tasks"];
  args.push("--get", taskId, "--json");
  const wanted = process.env.VIBEFLOW_NOTIFY_PROJECT || INSTALL_PROJECT;
  const cwd = wanted && existsSync(wanted) ? wanted : undefined;
  let out = "";
  let child;
  try {
    child = spawn(command, args, {
      stdio: ["ignore", "pipe", "ignore"],
      ...(cwd ? { cwd } : {}),
      env: { ...process.env, VIBEFLOW_EVENTS: "0" },
    });
  } catch {
    onDetail(null, null);
    return;
  }
  // A slow read must not stall the feed, nor start a turn with stale text.
  const timer = setTimeout(function () {
    try {
      child.kill();
    } catch {
      // already gone
    }
    onDetail(null, null);
  }, 5000);
  if (child.stdout) child.stdout.on("data", function (chunk) { out += chunk.toString(); });
  child.on("close", function () {
    clearTimeout(timer);
    try {
      const start = out.indexOf("{");
      const task = start >= 0 ? JSON.parse(out.slice(start)).task : null;
      onDetail(task ? task.title : null, task ? task : null);
    } catch {
      onDetail(null, null);
    }
  });
}

export default function (pi) {
  // User kill switch. VIBEFLOW_NOTIFY=0 in pi's environment means "do not
  // start"; the commands below change it for the session either way, so a
  // user who finds the feed noisy can silence it without editing this file.
  let enabled = process.env.VIBEFLOW_NOTIFY !== "0";
  let child = null;
  let connected = false;
  let lastEventTs = null;
  let eventsSeen = 0;
  let failure = null;
  let failureReported = false;
  // Restart supervision (ticket qjsgsnhue): a follower that exits is restarted
  // with backoff and RESUMES from the last delivered event, so a feed that
  // drops during a long idle does not stay dropped for the rest of the session.
  let restartTimer = null;
  let restartAttempts = 0;
  let stopping = false;

  function statusLine() {
    const parts = [
      "vibeflow notifications: " + (connected ? "connected" : "disconnected"),
      "last event: " + (lastEventTs === null ? "none" : lastEventTs),
      "events seen this session: " + eventsSeen,
    ];
    if (!enabled) parts.push("switched off (/vibeflow-on to resume)");
    if (failure !== null) parts.push("problem: " + failure);
    return parts.join(" · ");
  }

  // A broken feed is not work: report it once, and never start a turn.
  function warn(message) {
    failure = message;
    if (failureReported) return;
    failureReported = true;
    try {
      pi.sendMessage(
        { customType: CUSTOM_TYPE, content: message, display: true },
        { triggerTurn: false },
      );
    } catch {
      // Reporting must never crash pi.
    }
  }

  function onLine(line) {
    const text = line.trim();
    if (text === "") return;
    let event;
    try {
      event = JSON.parse(text);
    } catch {
      return; // not an event line
    }
    if (event === null || typeof event !== "object") return;
    if (typeof event.taskId !== "string" || typeof event.type !== "string") return;
    // Bookkeeping-only updates are not news: a comment lands as task.comment
    // AND as a task.update carrying just updatedAt, and a reorder carries only
    // sortKey. Filtering here (not only on the server) is deliberate — it makes
    // the feed quiet on any deployed backend version, not just the next one.
    const METADATA_ONLY = ["updatedAt", "sortKey", "rev"];
    if (event.type === "task.update") {
      const keys = Array.isArray(event.changed)
        ? event.changed
        : event.to && typeof event.to === "object"
          ? Object.keys(event.to)
          : [];
      if (keys.length > 0 && keys.every((key) => METADATA_ONLY.includes(key))) {
        return;
      }
    }
    eventsSeen += 1;
    if (typeof event.ts === "string") lastEventTs = event.ts;

    function send(detail) {
      try {
        pi.sendMessage(
          { customType: CUSTOM_TYPE, content: describeWith(event, detail), display: true },
          { triggerTurn: true },
        );
      } catch {
        // A TUI hiccup must never stop the feed.
      }
    }

    // Comment, create and file events carry no content by contract, so the
    // substance is read on the spot; everything else is fully described by the
    // event itself (an update's new values ride its own to).
    if (
      event.type === "task.comment" ||
      event.type === "task.create" ||
      event.type === "task.file"
    ) {
      readTask(event.taskId, function (_title, task) {
        send(detailFrom(event, task));
      });
      return;
    }
    send(null);
  }

  // Bounded ladder: a follower that cannot stay up must say so once and stop,
  // not spin. Reset by the first line it delivers (see the data handler).
  const RESTART_DELAYS = [1000, 2000, 5000, 15000, 30000, 60000];
  const MAX_RESTARTS = 8;
  /** A follower must survive this long before it counts as healthy again. */
  const HEALTHY_AFTER_MS = 15000;

  function scheduleRestart(why) {
    if (stopping || !enabled || restartTimer !== null) return;
    if (restartAttempts >= MAX_RESTARTS) {
      warn(
        "vibeflow notifications stopped after " +
          restartAttempts +
          " restarts (" +
          why +
          ") — run 'vibeflow notifications --follow' in a terminal to see why.",
      );
      return;
    }
    const wait = RESTART_DELAYS[Math.min(restartAttempts, RESTART_DELAYS.length - 1)];
    restartAttempts += 1;
    restartTimer = setTimeout(function () {
      restartTimer = null;
      start();
    }, wait);
    if (typeof restartTimer.unref === "function") restartTimer.unref();
  }

  function start() {
    if (!enabled || child !== null) return;
    stopping = false;
    const command = CLI_ENTRY === null ? "vibeflow" : process.execPath;
    const args = CLI_ENTRY === null ? CLI_ARGS.slice() : [CLI_ENTRY].concat(CLI_ARGS);
    // The FIRST start of a session begins now (nothing older belongs to this
    // session). Every later start resumes from the last event actually
    // delivered: a follower that died must not skip what was published while it
    // was down — that is the whole bug in ticket qjsgsnhue.
    args.push(
      "--since",
      typeof lastEventTs === "string" ? lastEventTs : new Date().toISOString(),
    );
    let spawned;
    try {
      // Follow the project this was installed for, unless the operator points
      // it elsewhere; a deleted install dir must not break the extension.
      const wanted = process.env.VIBEFLOW_NOTIFY_PROJECT || INSTALL_PROJECT;
      const cwd = wanted && existsSync(wanted) ? wanted : undefined;
      // stderr is CAPTURED, not discarded: the follower's only explanation for
      // a failure ("Notification feed request failed: HTTP 403") is written
      // there, and without it the panel showed a bare "stopped (exit 1)" and a
      // reader had nothing to act on (ticket jnvy30lo180ttvxklp0m9vai).
      spawned = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...(cwd ? { cwd } : {}) });
    } catch (error) {
      warn(
        "vibeflow notifications could not start (" +
          errorText(error) +
          ") — run \`vibeflow notifications --follow --json\` in a terminal to check.",
      );
      return;
    }
    child = spawned;
    connected = true;
    failure = null;
    let buffered = "";
    /** The follower's last stderr line — the reason, kept for the stop message. */
    let lastStderr = "";
    /** When this child started, so the backoff ladder resets on HEALTH, not on a line. */
    const startedAt = Date.now();
    if (spawned.stderr) {
      spawned.stderr.setEncoding("utf8");
      spawned.stderr.on("data", function (chunk) {
        const lines = String(chunk).trim().split("\\n");
        const tail = lines[lines.length - 1] || "";
        if (tail.length > 0) lastStderr = tail.slice(0, 240);
      });
    }
    spawned.stdout.setEncoding("utf8");
    spawned.stdout.on("data", function (chunk) {
      // HEALTH, not chatter, resets the LADDER: a CLI notice printed just
      // before a crash used to reset it, so a permanently broken follower
      // restarted every second, forever (ticket jnvy30lo180ttvxklp0m9vai).
      // The latch is different — any delivered line means the child worked, so
      // a later failure is news again.
      failureReported = false;
      if (Date.now() - startedAt >= HEALTHY_AFTER_MS) restartAttempts = 0;
      buffered += chunk;
      const lines = buffered.split("\\n");
      buffered = lines.pop() || "";
      for (let i = 0; i < lines.length; i += 1) onLine(lines[i]);
    });
    spawned.on("error", function (error) {
      if (child === spawned) {
        child = null;
        connected = false;
      }
      warn(
        "vibeflow notifications could not start (" +
          errorText(error) +
          ") — is \`vibeflow\` on PATH?",
      );
      scheduleRestart("spawn error");
    });
    spawned.on("exit", function (code, signal) {
      if (child === spawned) {
        child = null;
        connected = false;
      }
      if (stopping) return;
      // ANY exit is news — including a clean zero. The follower exits 0 on
      // SIGHUP, on a closed stdout pipe and when its parent goes away (ticket
      // lf6egk9l), so a silent clean exit is exactly how the feed disappears
      // mid-session and nobody notices (ticket qjsgsnhue).
      const how = signal ? "signal " + signal : "exit " + code;
      // The reason lives on the follower's stderr; without it this line was
      // unactionable ("stopped (exit 1)" tells nobody that the board answered
      // 403 because the install directory was not a project).
      const why = lastStderr.length > 0 ? " — " + clip(lastStderr) : "";
      warn(
        "vibeflow notifications stopped (" +
          how +
          ")" +
          why +
          (typeof lastEventTs === "string"
            ? " — restarting from the last delivered event"
            : " — restarting") +
          ".",
      );
      scheduleRestart(how);
    });
  }

  // Idempotent: session_start/session_shutdown may pair up more than once
  // (reload, /new, /resume) and the child must never be leaked.
  function stop() {
    stopping = true;
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    const running = child;
    child = null;
    connected = false;
    if (running === null) return;
    try {
      running.kill();
    } catch {
      // already gone
    }
  }

  pi.registerCommand("vibeflow-off", {
    description: "Stop vibeflow task notifications for this session",
    handler: async function (_args, ctx) {
      const was = child !== null;
      enabled = false;
      stop();
      ctx.ui.notify(
        was
          ? "vibeflow notifications: off (no events until /vibeflow-on)"
          : "vibeflow notifications were already off",
        "info",
      );
    },
  });

  pi.registerCommand("vibeflow-on", {
    description: "Resume vibeflow task notifications for this session",
    handler: async function (_args, ctx) {
      enabled = true;
      start();
      ctx.ui.notify(
        child === null
          ? "vibeflow notifications: on, but the follow loop did not start — see /vibeflow-status"
          : "vibeflow notifications: on",
        child === null ? "warning" : "info",
      );
    },
  });

  pi.registerCommand("vibeflow-status", {
    description:
      "Vibeflow notification feed: connected, last event, events this session",
    handler: async function (_args, ctx) {
      ctx.ui.notify(statusLine(), connected ? "info" : "warning");
    },
  });

  // Standing instruction (docs: before_agent_start may chain the prompt; the
  // result is diffed against what the model already has, so this costs one
  // system message patch, not a turn).
  pi.on("before_agent_start", function (event) {
    if (!enabled) return undefined;
    const base = event && typeof event.systemPrompt === "string" ? event.systemPrompt : "";
    return { systemPrompt: base + "\\n\\n" + INSTRUCTIONS };
  });

  pi.on("session_start", function () {
    start();
  });
  pi.on("session_shutdown", function () {
    stop();
  });
}
`;
}
