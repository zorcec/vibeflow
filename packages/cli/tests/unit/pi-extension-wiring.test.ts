/**
 * The wiring: which events attach, what reaches the socket, what never does.
 * Every dependency is injected, so this test never opens a socket, never reads
 * a file, and never starts a real timer it has to wait on.
 */
import { describe, expect, it, vi } from "vitest";
import { createVibeflowExtension, type ExtensionWiringDeps } from "../../src/pi-extension/index.js";
import type { PiExtensionApi } from "../../src/pi-extension/pi-api.js";
import type { BoardAttachOptions } from "../../src/pi-extension/attach.js";
import type { BoardWatcherOptions } from "../../src/pi-extension/watcher.js";

/** Everything the extension registered, addressable by event name. */
type Handler = (event: unknown, ctx: unknown) => unknown;

function harness(over: Partial<ExtensionWiringDeps> = {}, input: "on" | "off" = "off") {
  const handlers = new Map<string, Handler>();
  const sends: unknown[] = [];
  const started: Array<{ options: BoardAttachOptions }> = [];
  const watchers: Array<{ options: BoardWatcherOptions }> = [];
  const stopped: string[] = [];
  const watcherStopped: string[] = [];
  const sendUserMessage = vi.fn();

  const api: PiExtensionApi = {
    on: ((event: string, handler: Handler) => {
      handlers.set(event, handler);
    }) as PiExtensionApi["on"],
    sendUserMessage,
    isIdle: () => true,
  };

  const deps: ExtensionWiringDeps = {
    findProjectDir: () => "/tmp/project",
    readProject: () => ({ stream: { input }, port: 41234 }),
    readBoard: () => null,
    resolveAuth: async () => ({ auth: { kind: "local" }, token: null }),
    attachFactory: ((options: BoardAttachOptions) => {
      started.push({ options });
      return {
        start: () => started.push({ options }),
        stop: () => stopped.push("stop"),
        isOpen: () => true,
        send: (frame) => sends.push(frame),
      };
    }) as unknown as typeof import("../../src/pi-extension/attach.js").createBoardAttach,
    startWatcher: ((options: BoardWatcherOptions) => {
      watchers.push({ options });
      return {
        stop: () => watcherStopped.push("stop"),
        registered: () => true,
      };
    }) as unknown as typeof import("../../src/pi-extension/watcher.js").startBoardWatcher,
    ...over,
  };

  const ctx = { cwd: "/tmp/project", mode: "tui", ui: { setStatus: vi.fn(), notify: vi.fn() } };
  createVibeflowExtension(deps)(api);

  return { handlers, sends, started, watchers, stopped, watcherStopped, sendUserMessage, ctx };
}

/** `session_start` is fire-and-forget, so let its promise chain settle. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
};

const fire = (h: ReturnType<typeof harness>, event: string, payload: unknown): void => {
  h.handlers.get(event)?.(payload, h.ctx);
};

describe("session_start — attach or explain", () => {
  it("attaches to the local board, advertising stream only when view-only", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    expect(h.started[0].options.url).toBe("ws://127.0.0.1:41234/api/stream/agent");
    expect(h.started[0].options.capabilities).toEqual(["stream"]);
    expect(h.started[0].options.harness ?? "pi-extension").toBe("pi-extension");
  });

  it("names the project's board on a hosted attach — hello and watcher both", async () => {
    // A token with 2+ memberships has no default board: without a name the
    // hosted watcher gets 422 SCOPE_REQUIRED and the hello lands on an
    // arbitrary membership (ticket wf0nutvj6bjo9zlm070i8plx).
    const boardId = "o9qu6m9yr2e6ubpriyhxbfak";
    const h = harness({
      readBoard: () => ({ apiUrl: "https://app.vibeflow.tools", id: boardId }),
      resolveAuth: async () => ({
        auth: { kind: "saas" as const, apiUrl: "https://app.vibeflow.tools", workspaceId: boardId },
        token: "tok-1",
      }),
    });
    fire(h, "session_start", {});
    await settle();
    expect(h.started[0].options.url).toBe("wss://app.vibeflow.tools/api/v0/stream/agent");
    expect(h.started[0].options.boardId).toBe(boardId);
    expect(h.watchers[0].options.boardId).toBe(boardId);
    // The hosted heartbeat also carries the bearer — without it hosted answers
    // 401 UNAUTHORIZED and the row never appears (wf0nutvj6bjo9zlm070i8plx).
    expect(h.watchers[0].options.token).toBe("tok-1");
  });

  it("names no board on a local attach, whatever the reader returns", async () => {
    // Local has no scope concept: neither the hello nor a request header may
    // change for it, so the traffic stays byte-identical to before.
    const h = harness({ readBoard: () => ({ apiUrl: "http://127.0.0.1:41234", id: "local-1" }) });
    fire(h, "session_start", {});
    await settle();
    expect(h.started[0].options).not.toHaveProperty("boardId");
    expect(h.watchers[0].options).not.toHaveProperty("boardId");
    expect(h.watchers[0].options).not.toHaveProperty("token");
  });

  it("advertises input when the project opted in", async () => {
    const h = harness({}, "on");
    fire(h, "session_start", {});
    await settle();
    expect(h.started[0].options.capabilities).toEqual(["stream", "input"]);
  });

  it("does not attach when the project opted out, and says why on stderr", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const h = harness({ readProject: () => ({ stream: { extension: false }, port: 41234 }) });
    fire(h, "session_start", {});
    await settle();
    expect(h.started).toHaveLength(0);
    expect(String(stderr.mock.calls.at(-1)?.[0])).toContain("pi extension inactive");
    stderr.mockRestore();
  });

  it("does not attach outside a vibeflow project", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const h = harness({ findProjectDir: () => null });
    fire(h, "session_start", {});
    await settle();
    expect(h.started).toHaveLength(0);
    stderr.mockRestore();
  });

  it("survives a dependency that throws instead of taking the session down", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const h = harness({
      resolveAuth: async () => {
        throw new Error("auth exploded");
      },
    });
    fire(h, "session_start", {});
    await settle();
    expect(h.started).toHaveLength(0);
    expect(String(stderr.mock.calls.at(-1)?.[0])).toContain("failed to attach");
    stderr.mockRestore();
  });
});

describe("streaming a chat", () => {
  it("sends nothing before a chat is opened", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    fire(h, "message_update", { text: "ignored" });
    expect(h.sends).toHaveLength(0);
  });

  it("announces the chat, streams deltas, and completes the message", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    h.handlers.get("session_start");
    fire(h, "message_update", { text: "Hel" });
    // Opening the chat after the fact proves "nothing before open" and that a
    // later delta still streams.
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    fire(h, "message_update", { text: "Hello" });
    fire(h, "message_update", { text: "Hello" });
    // pi never flags `message_update` done; `message_end` is the terminal event.
    // A USER message ending must not settle the agent's reply either.
    fire(h, "message_end", { message: { role: "user" } });
    fire(h, "message_end", { message: { role: "assistant" } });
    h.started[0].options.onMessage?.({ t: "close" });

    const frames = h.sends.flatMap((batch) => (batch as { frames?: unknown[] }).frames ?? []);
    expect(frames).toContainEqual({ kind: "status", role: "agent", text: "live" });
    const deltas = frames.filter((f) => (f as { kind?: string }).kind === "delta");
    expect(deltas.some((f) => (f as { text?: string }).text === "Hello")).toBe(true);
    const messages = frames.filter((f) => (f as { kind?: string }).kind === "message");
    expect(messages).toEqual([{ kind: "message", role: "agent", text: "Hello" }]);
  });

  it("translates tool and approval events into frames", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    fire(h, "tool_call", { toolName: "read" });
    fire(h, "tool_result", { toolName: "read", result: { error: "ENOENT" } });
    fire(h, "ui_prompt_start", { kind: "confirm" });
    fire(h, "ui_prompt_end", { kind: "confirm" });
    fire(h, "agent_settled", {});
    h.started[0].options.onMessage?.({ t: "close" });

    const frames = h.sends.flatMap((batch) => (batch as { frames?: unknown[] }).frames ?? []);
    expect(frames).toContainEqual({
      kind: "status",
      role: "agent",
      text: "waiting for local approval (confirm)",
      meta: { awaitingApproval: true },
    });
    expect(frames.some((f) => (f as { tool?: { status?: string } }).tool?.status === "error")).toBe(true);
    expect(frames).toContainEqual({ kind: "status", role: "agent", text: "idle" });
  });

  it("closing a chat stops streaming without touching the session", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    h.started[0].options.onMessage?.({ t: "close" });
    fire(h, "message_update", { text: "after close" });
    expect(h.sendUserMessage).not.toHaveBeenCalled();
    expect(h.sends.flatMap((b) => (b as { frames?: unknown[] }).frames ?? [])).not.toContainEqual(
      expect.objectContaining({ text: "after close" }),
    );
  });
});

describe("input from the board", () => {
  it("refuses with a code when the project is view-only", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    h.started[0].options.onMessage?.({ t: "input", text: "hello" });
    h.started[0].options.onMessage?.({ t: "close" });
    expect(h.sendUserMessage).not.toHaveBeenCalled();
    const frames = h.sends.flatMap((b) => (b as { frames?: unknown[] }).frames ?? []);
    expect(frames).toContainEqual({
      kind: "status",
      role: "agent",
      text: "STREAM_CHAT_VIEW_ONLY",
      meta: { refusal: "STREAM_CHAT_VIEW_ONLY" },
    });
  });

  it("delivers to the live session when the project opted in", async () => {
    const h = harness({}, "on");
    fire(h, "session_start", {});
    await settle();
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    h.started[0].options.onMessage?.({ t: "input", text: "please continue" });
    // steer on every line (owner, 2026-12-10): dropped by pi when idle,
    // injected into the live turn when busy — no idle guess in between.
    expect(h.sendUserMessage).toHaveBeenCalledWith("please continue", {
      deliverAs: "steer",
      expandPromptTemplates: false,
    });
  });
  it("acks delivered on hand-over and read on the first output after it", async () => {
    const h = harness({}, "on");
    fire(h, "session_start", {});
    await settle();
    h.started[0].options.onMessage?.({ t: "open", chatId: "chat_1" });
    h.started[0].options.onMessage?.({ t: "input", chatId: "chat_1", seq: 4, text: "hi" });
    expect(h.sends).toContainEqual({
      t: "ack",
      chatId: "chat_1",
      seq: 4,
      status: "delivered",
    });
    expect(h.sends.some((m) => (m as { status?: string }).status === "read")).toBe(false);
    fire(h, "message_update", {
      assistantMessageEvent: { type: "text_delta", delta: "working" },
    });
    expect(h.sends).toContainEqual({ t: "ack", chatId: "chat_1", seq: 4, status: "read" });
    fire(h, "message_update", {
      assistantMessageEvent: { type: "text_delta", delta: " more" },
    });
    expect(
      h.sends.filter((m) => (m as { status?: string }).status === "read"),
    ).toHaveLength(1);
  });
});

describe("shutdown", () => {
  it("stops the attach and clears state, twice without throwing", async () => {
    const h = harness();
    fire(h, "session_start", {});
    await settle();
    fire(h, "session_shutdown", {});
    fire(h, "session_shutdown", {});
    expect(h.stopped).toHaveLength(1);
    // After shutdown a chat open must be inert.
    h.started[0].options.onMessage?.({ t: "open", chatId: "late" });
    expect(h.sends).toHaveLength(0);
  });
});
