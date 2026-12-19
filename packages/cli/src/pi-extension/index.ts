/**
 * The vibeflow pi extension: a running pi session is streamable from the board
 * without anyone starting a second process (ticket as8xt0al3ek7i9cf2obt5z11).
 *
 * THE ONE IDEA: a chat is bound to the session pi ALREADY has. Board input goes
 * in through `pi.sendUserMessage`; pi's events come out as frames. No nested
 * pi, one context, one bill — that is what makes this different from the
 * `agents chat` adapter, which spawns a fresh `pi --mode rpc` on click.
 *
 * THE RULES THIS FILE KEEPS (each one is a bug we would otherwise ship):
 * - **Nothing starts in the factory.** pi calls the factory in invocations that
 *   never open a session and recreates the instance on `/new`, `/reload`
 *   (`docs/extensions.md`), so a socket or timer created here leaks one per
 *   reload. Everything hangs off `session_start` / `session_shutdown`.
 * - **Nothing throws into pi.** Every entry point is wrapped: a board that is
 *   down, a resolver that throws, a session that refuses input must all be
 *   invisible to the human using pi.
 * - **`session_start` is awaited by pi before startup**, so the resolve+attach
 *   is started fire-and-forget — awaiting it would make an unreachable board
 *   feel like a slow boot.
 * - **Closing a chat never touches the session.** The human's pi session is not
 *   the board's to end; `close` only stops streaming.
 * - **No dialogs.** A blocking `ctx.ui.confirm` from an extension in RPC mode
 *   exits pi in ~7 ms (verified while planning), so approval is *reported* as a
 *   status frame and never requested from inside this extension.
 */
// The real readers live in `real-deps.ts` and import NOTHING from `core/`:
// `core/types.ts` pulls zod through api-core, which took this bundle from
// ~130 KB to 1.24 MB (measured). `real-deps.ts` explains the trade and its
// parity test guards it.
import { REAL_DEPS } from "./real-deps.js";
import { createBoardAttach, type BoardAttach } from "./attach.js";
import {
  approvalResolvedFrame,
  awaitingApprovalFrame,
  callFrame,
  createFrameBatcher,
  messageFrame,
  nextDelta,
  resultFrame,
  settledFrame,
  statusFrame,
  type DeltaPhase,
  type FrameDraft,
} from "./frames.js";
import { deliverInput, inputRefusalCode } from "./input.js";
import type { ExtensionContext, PiExtensionApi } from "./pi-api.js";
import { resolveExtensionTarget, type ProjectAuth, type StreamConfig } from "./target.js";
import { clearExtensionLock, writeExtensionLock } from "./lock.js";
import { apiBaseFromSocketUrl, startBoardWatcher, type BoardWatcher } from "./watcher.js";

/** What the wiring needs from the outside world (injectable for tests). */
export interface ExtensionWiringDeps {
  /** Walk up from cwd for the `.vibeflow` owner; `null` when there is none. */
  findProjectDir(cwd: string): string | null;
  /**
   * The project's pinned board (`settings.json` → `workspace.id`, ADR-0005).
   * `null` when the project points at no board — which is every local project,
   * and the reason a local session names no board anywhere.
   */
  readBoard(projectDir: string): { apiUrl: string; id: string } | null;
  /** The project's own config: the opt-out switch and the local board port. */
  readProject(projectDir: string): { stream: StreamConfig; port: number };
  /** This project's board credential. Async because the CLI's reader is. */
  resolveAuth(projectDir: string): Promise<{ auth: ProjectAuth; token: string | null }>;
  /** Socket factory seam (tests pass a double). */
  attachFactory?: typeof createBoardAttach;
  /** Watching-row seam (tests assert it is started and stopped). */
  startWatcher?: typeof startBoardWatcher;
}

/** The subset of the board's agent-bound traffic this extension answers. */
interface BoardInbound {
  t: string;
  chatId?: string;
  /** The input frame's `seq` — what a delivery receipt cites. */
  seq?: number;
  text?: string;
  /** Attached images, already validated by the board (caps live in shared). */
  images?: Array<{ mimeType: string; data: string }>;
}

/**
 * Build the extension factory around injected dependencies. The default export
 * below is this wired to the real project/auth readers.
 */
export function createVibeflowExtension(deps: ExtensionWiringDeps) {
  return function vibeflowExtension(pi: PiExtensionApi): void {
    /** Per-session state, closure only — see "nothing starts in the factory". */
    let attach: BoardAttach | null = null;
    /** The Watching row that makes this session clickable in the popover. */
    let watcher: BoardWatcher | null = null;
    /** Where the attach lock lives, so shutdown can remove exactly ours. */
    let projectDirForLock: string | null = null;
    let chatId: string | null = null;
    let previousText = "";
    /** Which stream the chunks belong to, so "thinking" announces once per phase. */
    let phase: DeltaPhase | undefined = undefined;
    let inputMode: "on" | "off" = "off";
    /** A typed line the board handed us whose `read` ack waits for output. */
    let pendingRead: { chatId: string; seq: number } | null = null;
    const batcher = createFrameBatcher();

    /** The session produced output after a delivered line → the line is read. */
    const ackRead = (): void => {
      if (pendingRead === null || attach === null) return;
      const due = pendingRead;
      pendingRead = null;
      attach.send({ t: "ack", chatId: due.chatId, seq: due.seq, status: "read" });
    };

    const emit = (frames: FrameDraft[]): void => {
      if (attach === null || chatId === null || frames.length === 0) return;
      attach.send({ t: "frames", chatId, frames });
    };

    /** Queue a frame for the open chat; a closed chat has nowhere to put it. */
    const queue = (frame: FrameDraft): void => {
      if (chatId === null) return;
      batcher.push(frame, emit);
    };

    const handleInbound = (raw: unknown): void => {
      if (typeof raw !== "object" || raw === null) return;
      const msg = raw as BoardInbound;
      if (msg.t === "open" && msg.chatId !== undefined) {
        chatId = msg.chatId;
        previousText = "";
        phase = undefined;
        pendingRead = null;
        queue(statusFrame("live"));
        return;
      }
      if (msg.t === "close") {
        // The human left the panel: flush what is pending, stop streaming,
        // leave the session alone.
        batcher.drain(emit);
        chatId = null;
        pendingRead = null;
        return;
      }
      if (msg.t === "input") {
        const outcome = deliverInput(pi, {
          text: msg.text,
          inputMode,
          ...(Array.isArray(msg.images) ? { images: msg.images } : {}),
        });
        // Diagnostics: "my typing vanished" is otherwise indistinguishable from
        // "my typing was refused" — one line names the outcome.
        process.stderr.write(
          `[vibeflow] input ${outcome.delivered ? `delivered:${outcome.mode}` : `refused:${outcome.refusal}`}` +
            ` chat=${chatId ?? "none"}\n`,
        );
        const code = inputRefusalCode(outcome);
        // A refusal is answered with a code the panel can render, never silent.
        if (code !== null) queue(statusFrame(code, { refusal: code }));
        // Delivery receipts (ticket n25g60ursjbm10dhoxy9bsgb): a line handed to
        // the session is `delivered`; the first output after it makes it `read`.
        if (outcome.delivered && chatId !== null && typeof msg.seq === "number") {
          attach?.send({ t: "ack", chatId, seq: msg.seq, status: "delivered" });
          pendingRead = { chatId, seq: msg.seq };
        }
      }
    };

    const start = async (ctx: ExtensionContext): Promise<void> => {
      try {
        const projectDir = deps.findProjectDir(ctx.cwd);
        const project = projectDir === null ? null : deps.readProject(projectDir);
        const resolved =
          projectDir === null ? { auth: { kind: "local" as const }, token: null } : await deps.resolveAuth(projectDir);
        const target = resolveExtensionTarget({
          projectDir,
          mode: ctx.mode,
          env: process.env,
          stream: project?.stream,
          auth: resolved.auth,
          localPort: project?.port,
        });
        if (!target.ok) {
          // A named reason beats silence: somebody reading stderr can act on it.
          process.stderr.write(`[vibeflow] pi extension inactive: ${target.detail}\n`);
          return;
        }
        inputMode = target.input;
        projectDirForLock = target.projectDir;
        // A hosted board must be NAMED: the token the owner carries may cover
        // several boards, and without a name the hosted side either refuses
        // the request (422 SCOPE_REQUIRED, killing the Watching row) or picks
        // an arbitrary membership for the agent socket. A local board has no
        // pointer board and no scope, so nothing is named and the traffic is
        // byte-identical to before (ticket wf0nutvj6bjo9zlm070i8plx).
        const boardId =
          target.target === "online" ? deps.readBoard(target.projectDir)?.id || undefined : undefined;
        const named = boardId !== undefined ? { boardId } : {};
        const factory = deps.attachFactory ?? createBoardAttach;
        // One identity for both sockets and the popover row, so the board's
        // `streaming` match (agent name → subscriber) actually lines up.
        //
        // THIS NAME REGISTERS NO ROW, deliberately (ticket
        // x03nmltjryq2sl5jlntv8mei). `pi-<pid>` names THIS PROCESS: a session
        // does not survive its own exit, and the next one is `pi-1500`, so a row
        // per session would be board litter nobody can ever chat to again. The
        // extension is the one attach that has no human-chosen name at all — a
        // named agent comes through `agents run --name ada`, `agents chat` under
        // `VIBEFLOW_ACTOR=ada`, or the Team panel — and those DO register. It also
        // keeps the extension bundle free of the registry writer it would
        // otherwise have to carry.
        const agentName = `pi-${process.pid}`;
        attach = factory({
          url: target.socketUrl,
          token: resolved.token ?? "",
          agent: agentName,
          // `input` is advertised only when the project opted in, so the board
          // can grey out its composer instead of taking keystrokes that die.
          capabilities: inputMode === "on" ? ["stream", "input"] : ["stream"],
          ...named,
          onMessage: handleInbound,
          log: (line) => process.stderr.write(`[vibeflow] ${line}\n`),
        });
        attach.start();
        // Claim the project so `agents chat` refuses instead of attaching a
        // SECOND agent for the same human (decision D2).
        writeExtensionLock(target.projectDir, { pid: process.pid, agent: agentName });
        // The agent socket alone is INVISIBLE: the popover lists subscribers.
        watcher = (deps.startWatcher ?? startBoardWatcher)({
          apiBase: apiBaseFromSocketUrl(target.socketUrl),
          subscriberId: `pi-ext-${process.pid}`,
          agent: agentName,
          ...named,
          // Hosted needs the bearer on every heartbeat (401 without it);
          // local boards are unauthenticated and get no auth header.
          ...(target.target === "online" && resolved.token !== null
            ? { token: resolved.token }
            : {}),
        });
      } catch (err) {
        process.stderr.write(
          `[vibeflow] pi extension failed to attach: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
    };

    const stop = (): void => {
      try {
        batcher.drain(emit);
        watcher?.stop();
        attach?.stop();
        if (projectDirForLock !== null) clearExtensionLock(projectDirForLock, process.pid);
      } catch {
        /* teardown must never throw during shutdown */
      } finally {
        attach = null;
        watcher = null;
        chatId = null;
      }
    };

    // Fire-and-forget on purpose: pi awaits this event before startup.
    pi.on("session_start", (_event, ctx) => {
      void start(ctx);
    });
    pi.on("session_shutdown", () => stop());

    pi.on("message_update", (event) => {
      if (chatId === null) return;
      ackRead();
      const step = nextDelta(previousText, event, phase);
      previousText = step.previous;
      phase = step.phase;
      if (step.frame !== undefined) queue(step.frame);
    });

    // pi never flags `message_update` as done (pi 1.5.0 builds that event as
    // exactly `{type, message, assistantMessageEvent}`); `message_end` IS the
    // terminal event for a message (ticket lfet6oktymbs6hj1hpwb3w2h), so the
    // settled frame is wired here. Its text is pollution-free because
    // thinking/toolcall chunks never append to `previousText` — and it repeats
    // what the deltas already streamed, which the panel drops as a duplicate
    // (both harnesses then render one copy of the reply). Only assistant
    // messages settle a turn; the accumulated text resets with them.
    pi.on("message_end", (event) => {
      if (chatId === null) return;
      ackRead();
      if (event.message?.role !== "assistant") return;
      queue(messageFrame(previousText));
      previousText = "";
      phase = undefined;
    });

    pi.on("tool_call", (event) => {
      ackRead();
      queue(callFrame(event));
    });
    pi.on("tool_result", (event) => {
      ackRead();
      queue(resultFrame(event));
    });
    pi.on("agent_settled", () => {
      ackRead();
      queue(settledFrame());
    });
    pi.on("ui_prompt_start", (event) => queue(awaitingApprovalFrame(event.kind)));
    pi.on("ui_prompt_end", () => queue(approvalResolvedFrame()));
  };
}

/**
 * What pi loads: `pi.extensions` points at this file and pi calls the default
 * export once per instance. It touches no I/O until a session starts.
 */
export { REAL_DEPS };

export default function vibeflowPiExtension(pi: PiExtensionApi): void {
  createVibeflowExtension(REAL_DEPS)(pi);
}
