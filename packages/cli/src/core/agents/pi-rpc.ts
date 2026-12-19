/**
 * pi RPC child (child 4 of the streaming-chat feature): one fresh
 * `pi --mode rpc` session per chat, driven over strict JSONL.
 *
 * WHY RPC AND NOT `--mode json`: the board's typed input has to reach the agent
 * as a PROMPT, so the pipe must be bidirectional — `--mode json` is a one-way
 * event stream. See `docs/rpc.md` ("bidirectional, long-lived").
 *
 * THE DRAIN RULE (docs/json.md): pi honours stdout backpressure, so a client
 * that stops reading stalls the process. This module therefore consumes stdout
 * continuously and maps events to frames as they arrive — it never buffers a
 * transcript and never waits for a poll.
 *
 * NOTHING HERE KNOWS ABOUT SOCKETS: `spawn` is injectable, and the mapping is a
 * pure function, so the adapter can be tested against a scripted fake child
 * without a network or a real model.
 */
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { StreamFrameInput } from "../stream-store.js";
import { writeChatMcpConfig, type ChatMcpConfigOptions } from "./chat-mcp.js";

export type PiSpawn = (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv },
) => ChildProcessWithoutNullStreams;

/**
 * The argv for one fresh pi session. A model is an OPTIONAL override carried at
 * `settings.model`: absent (or cleared) means NO `--model` flag, which is
 * exactly the harness-default behaviour every agent had before (ticket
 * kgtbuivd15bds6rz4o2t1xdi). The value is one token (`provider/id`, optionally
 * `:<thinking>`) and pi accepts it as a single `--model` argument.
 *
 * Every fresh session also carries `--mcp-config <generated>` so the vibeflow
 * MCP server (and the user's global MCP servers) are always registered — the
 * chat harness must not fall back to bash because `vibeflow_*` tools are
 * missing (owner request, 2026-12-19).
 */
export function piRpcArgs(
  model?: string | null,
  opts?: { mcpConfigPath?: string },
): string[] {
  const value = typeof model === "string" ? model.trim() : "";
  const args =
    value === ""
      ? ["--mode", "rpc", "--no-session"]
      : ["--mode", "rpc", "--no-session", "--model", value];
  if (typeof opts?.mcpConfigPath === "string" && opts.mcpConfigPath !== "") {
    args.push("--mcp-config", opts.mcpConfigPath);
  }
  return args;
}

export interface PiRpcSessionOptions {
  /** Agent that owns this session (for the frame's `meta`, never identity). */
  agent: string;
  /** The chat this session serves — a frame never leaves without it. */
  chatId: string;
  /** Per-agent model override (`settings.model`); absent ⇒ harness default. */
  model?: string | null;
  cwd?: string;
  /** Injected in tests; production uses `node:child_process`. */
  spawn?: PiSpawn;
  command?: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  /** Test seams for the auto-registered vibeflow MCP config (project dir, HOME, paths). */
  mcpConfig?: Partial<ChatMcpConfigOptions>;
  /** Called for every mapped frame, in arrival order. */
  onFrames: (frames: StreamFrameInput[]) => void;
  /** Called once when the child exits (the adapter closes the chat). */
  onExit: (reason: "exit" | "error", detail?: string) => void;
}

/** The child's answer to one prompt RPC (ticket mvsdpw0zdknkh0ocqr4q7gl1). */
export interface PiPromptResult {
  /** `true` only when pi answered `{type:"response", command:"prompt", success:true}`. */
  ok: boolean;
  /** pi's own refusal text when `ok` is false (never guessed). */
  error?: string;
}

export interface PiRpcSession {
  /**
   * Type a line into the running session as a prompt.
   *
   * The prompt carries `streamingBehavior: "steer"` on EVERY write: pi drops
   * it when idle and injects it into the live turn when the session is busy
   * (the owner's always-steer rule, same as the pi extension — see
   * `pi-extension/input.ts`). Without it pi rejects a prompt while
   * `isStreaming`.
   *
   * `onResult` is called once when the child answers the RPC
   * `{type:"response", command:"prompt", ...}` record carrying this request's
   * `id`. Fire-and-forget callers may omit it; the adapter uses it to ack
   * `delivered` only on acceptance (ticket mvsdpw0zdknkh0ocqr4q7gl1).
   */
  prompt(text: string, onResult?: (result: PiPromptResult) => void): void;
  /** Terminate the child. Idempotent — a second call is a no-op. */
  kill(): void;
  /** Test seam: the live child (undefined after kill). */
  pid(): number | undefined;
}

/**
 * Map ONE pi RPC record to zero or more frames. This is the whole contract
 * between pi and the board: the closed frame set is
 * `delta|message|tool|status|user|system|close`, and anything that fits none of
 * them is DROPPED rather than invented (`agent_start`, usage-only updates,
 * queue noise). Dropping is honest: a viewer sees less, never something false.
 */
export function mapPiRecord(
  record: Record<string, unknown>,
): StreamFrameInput[] {
  const type = record.type;
  if (type === "message_update") {
    const event = record.assistantMessageEvent as Record<string, unknown> | undefined;
    if (event?.type === "text_delta" && typeof event.delta === "string" && event.delta !== "") {
      return [{ kind: "delta", role: "agent", text: event.delta }];
    }
    // pi announces a reasoning block with `thinking_start` before its
    // `thinking_delta` chunks (docs/json.md). The board's thinking pulse waits
    // for ONE `status "thinking"` frame per phase — chatParts turns it into a
    // reasoning part that stays "thinking" until any later frame (text_delta,
    // tool_execution_start, message_end) ends it. The reasoning TEXT is
    // deliberately dropped: pi's private reasoning is not the reply and must
    // never reach the transcript (ticket vu3fc89swv7ms0h52xf62hwk).
    if (event?.type === "thinking_start") {
      return [{ kind: "status", role: "system", text: "thinking" }];
    }
    return [];
  }
  if (type === "message_end") {
    const message = record.message as Record<string, unknown> | undefined;
    if (!message) return [];
    const role = message.role === "user" ? "user" : "agent";
    // The final assistant message is already shown as deltas; a `message` frame
    // marks the TURN boundary so the panel can separate two answers. The text
    // is not repeated (that would duplicate every line on screen).
    if (role === "agent") return [{ kind: "message", role: "agent", text: "" }];
    return [];
  }
  if (type === "tool_execution_start") {
    const name = typeof record.toolName === "string" ? record.toolName : "tool";
    // pi carries the call's own id on BOTH lifecycle records; the viewer pairs
    // the end frame to this start by it (ticket p45tsuaq4udb9fhc8wi00ldz).
    const callId =
      typeof record.toolCallId === "string" && record.toolCallId.length > 0
        ? record.toolCallId
        : undefined;
    return [
      {
        kind: "tool",
        role: "agent",
        tool: { name, status: "running", ...(callId !== undefined ? { callId } : {}) },
      },
    ];
  }
  if (type === "tool_execution_end") {
    const name = typeof record.toolName === "string" ? record.toolName : "tool";
    const failed = record.isError === true;
    const callId =
      typeof record.toolCallId === "string" && record.toolCallId.length > 0
        ? record.toolCallId
        : undefined;
    const detail =
      failed && typeof record.result === "object" && record.result !== null
        ? JSON.stringify(record.result).slice(0, 400)
        : undefined;
    return [
      {
        kind: "tool",
        role: "agent",
        tool: {
          name,
          status: failed ? "error" : "ok",
          ...(callId !== undefined ? { callId } : {}),
          ...(detail ? { detail } : {}),
        },
      },
    ];
  }
  if (type === "agent_settled") {
    return [{ kind: "status", role: "system", text: "idle" }];
  }
  if (type === "retry" || type === "auto_retry_start") {
    return [{ kind: "status", role: "system", text: "retrying" }];
  }
  if (type === "error" && typeof record.error === "string") {
    return [{ kind: "system", role: "system", text: record.error.slice(0, 400) }];
  }
  return [];
}

/**
 * Split a growing stdout buffer into complete JSONL records, leaving the
 * trailing partial line in the buffer. Deliberately NOT `readline`: it also
 * splits on U+2028/U+2029, which are legal inside JSON strings (docs/rpc.md).
 */
export function splitJsonl(buffer: string): { records: string[]; rest: string } {
  const records: string[] = [];
  let start = 0;
  for (;;) {
    const nl = buffer.indexOf("\n", start);
    if (nl === -1) break;
    const line = buffer.slice(start, nl).replace(/\r$/, "");
    if (line.trim() !== "") records.push(line);
    start = nl + 1;
  }
  return { records, rest: buffer.slice(start) };
}

export function startPiRpcSession(options: PiRpcSessionOptions): PiRpcSession {
  // SAFETY: node's `spawn` returns ChildProcess at the type level; this module
  // only ever calls the three stdio streams, which the default stdio config
  // guarantees exist. `PiSpawn` states the narrower shape we actually use.
  const spawnImpl = options.spawn ?? (nodeSpawn as unknown as PiSpawn);
  const command = options.command ?? "pi";
  let args: string[];
  let cleanupMcp: (() => void) | null = null;
  if (options.args !== undefined) {
    args = options.args;
  } else {
    const mcp = writeChatMcpConfig({
      projectDir: options.mcpConfig?.projectDir ?? options.cwd ?? process.cwd(),
      ...(options.mcpConfig?.cliEntry !== undefined
        ? { cliEntry: options.mcpConfig.cliEntry }
        : {}),
      ...(options.mcpConfig?.nodeBinary !== undefined
        ? { nodeBinary: options.mcpConfig.nodeBinary }
        : {}),
      ...(options.mcpConfig?.globalPiMcpPath !== undefined
        ? { globalPiMcpPath: options.mcpConfig.globalPiMcpPath }
        : {}),
      ...(options.mcpConfig?.adapterMcpPath !== undefined
        ? { adapterMcpPath: options.mcpConfig.adapterMcpPath }
        : {}),
      homeDir: options.mcpConfig?.homeDir ?? options.env?.HOME,
      ...(options.mcpConfig?.tmpRoot !== undefined
        ? { tmpRoot: options.mcpConfig.tmpRoot }
        : {}),
    });
    cleanupMcp = mcp.cleanup;
    args = piRpcArgs(options.model, { mcpConfigPath: mcp.filePath });
  }
  const cleanup = (): void => {
    const fn = cleanupMcp;
    cleanupMcp = null;
    fn?.();
  };
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawnImpl(command, args, {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      env: options.env ?? process.env,
    });
  } catch (err) {
    cleanup();
    throw err;
  }

  let alive = true;
  let stdout = "";
  let promptSeq = 0;
  /** Prompt id (`board-N`) → the caller waiting for pi's `response` record. */
  const pendingPrompts = new Map<string, (result: PiPromptResult) => void>();

  const settlePending = (result: PiPromptResult) => {
    const waiting = [...pendingPrompts.values()];
    pendingPrompts.clear();
    for (const cb of waiting) cb(result);
  };

  /**
   * Correlate `{type:"response", command:"prompt"} ` with the write that asked
   * for it. Returns true when the record answered a pending prompt; anything
   * else (a response to another command, an unknown/absent id) is unmapped and
   * only visible under `VIBEFLOW_STREAM_DEBUG=1`.
   */
  const handleResponse = (record: Record<string, unknown>): boolean => {
    if (record.command !== "prompt") return false;
    const id = typeof record.id === "string" ? record.id : undefined;
    const cb = id !== undefined ? pendingPrompts.get(id) : undefined;
    if (id !== undefined) pendingPrompts.delete(id);
    if (cb === undefined) return false;
    if (record.success === true) {
      cb({ ok: true });
      return true;
    }
    const error =
      typeof record.error === "string" && record.error.trim() !== ""
        ? record.error
        : "prompt rejected by pi";
    cb({ ok: false, error: error.slice(0, 400) });
    return true;
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    const { records, rest } = splitJsonl(stdout);
    stdout = rest;
    for (const line of records) {
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // a malformed record is pi's problem, not a frame
      }
      if (record.type === "response") {
        const correlated = handleResponse(record);
        if (!correlated && process.env.VIBEFLOW_STREAM_DEBUG === "1") {
          process.stderr.write(`[pi-rpc] unmapped response: ${line}\n`);
        }
        continue;
      }
      const frames = mapPiRecord(record);
      if (frames.length > 0) options.onFrames(frames);
    }
  });

  // stderr is diagnostics, never protocol: keep it off the frame path but let a
  // human running the CLI see why pi refused to start.
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    if (chunk.trim() !== "" && process.env.VIBEFLOW_STREAM_DEBUG === "1") {
      process.stderr.write(`[pi] ${chunk}`);
    }
  });

  child.on("error", (err) => {
    if (!alive) return;
    alive = false;
    cleanup();
    settlePending({ ok: false, error: "session ended before pi accepted the message" });
    options.onExit("error", err.message);
  });
  child.on("exit", () => {
    if (!alive) return;
    alive = false;
    cleanup();
    settlePending({ ok: false, error: "session ended before pi accepted the message" });
    options.onExit("exit");
  });

  return {
    prompt(text: string, onResult?: (result: PiPromptResult) => void) {
      if (!alive) {
        onResult?.({ ok: false, error: "session is not running" });
        return;
      }
      promptSeq += 1;
      const id = `board-${promptSeq}`;
      if (onResult !== undefined) pendingPrompts.set(id, onResult);
      // ALWAYS steer (owner's rule): pi discards `streamingBehavior` when the
      // session is idle and injects the line into the live turn when busy.
      // Sending it without this field is what made pi reject every mid-turn
      // message and the adapter ack a line the model never saw
      // (ticket mvsdpw0zdknkh0ocqr4q7gl1).
      const record = JSON.stringify({
        id,
        type: "prompt",
        message: text,
        streamingBehavior: "steer",
      });
      try {
        child.stdin.write(`${record}\n`);
      } catch (err) {
        pendingPrompts.delete(id);
        onResult?.({
          ok: false,
          error: err instanceof Error ? err.message : "prompt write failed",
        });
      }
    },
    kill() {
      if (!alive) return;
      alive = false;
      cleanup();
      settlePending({ ok: false, error: "session ended before pi accepted the message" });
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
      // A session that ignores SIGTERM must not outlive the chat.
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }, 2_000).unref?.();
    },
    pid() {
      return alive ? child.pid : undefined;
    },
  };
}
