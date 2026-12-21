/**
 * `POST /api/notifications/message` — the task-scoped chat route
 * (mock #3, ticket owcp3ed9kvqngsg2ggzsvuax).
 *
 * Boots the real API server (same boot path as the board) and pins the
 * owner's security limits as the route enforces them:
 * - text trimmed 1..500 => 400 INVALID_MESSAGE (0/1/500/501 matrix);
 * - a dead OR expired registry row => 409 NO_LIVE_AGENT with the roster and
 *   ZERO comments written (the check runs before any write);
 * - 1 message per (board, subscriberId) per 5 s => 429 RATE_LIMITED +
 *   retryAfterMs, and the same subscriber succeeds again after 5001 ms;
 * - one send appends exactly ONE comment and ONE `task.comment` event;
 * - an unknown task id never mints a stub task record.
 *
 * Mutation not run (on-request only).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// A FORCED write failure (reviewer P2): the route stamps its 5 s limiter
// before the await to fence racing sends, but a failed write must release
// that stamp — otherwise one failure costs the sender its whole budget.
const forcedWriteFailures = vi.hoisted(() => ({ remaining: 0 }));

vi.mock("../../../src/core/comments.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../src/core/comments.js")>();
  return {
    ...actual,
    addComment: async (...args: Parameters<typeof actual.addComment>) => {
      if (forcedWriteFailures.remaining > 0) {
        forcedWriteFailures.remaining -= 1;
        throw new Error("forced write failure");
      }
      return actual.addComment(...args);
    },
  };
});
import { writeConfig } from "../../../src/core/config.js";
import { createTask, findTaskFilePath, readTaskFile } from "../../../src/core/tasks.js";
import {
  registerSubscriber,
  SUBSCRIBER_TTL_MS,
  type SubscriberSnapshot,
} from "../../../src/core/subscribers.js";
import {
  __resetChatRateLimitForTests,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_RATE_LIMIT_MS,
} from "../../../src/server/server.js";
import { serveWithPort } from "../../helpers/serve-with-port.js";
import type { ServeInstance } from "../../../src/server/server.js";
import type { NotificationReadResult } from "../../../src/core/notifications.js";

process.env.VIBEFLOW_TELEMETRY = "0";

const savedEvents = process.env.VIBEFLOW_EVENTS;

describe("POST /api/notifications/message", () => {
  let tempDir: string;
  let instance: ServeInstance;
  let taskId: string;

  beforeEach(async () => {
    // The route's notification seam must actually append in THIS process —
    // the shared setup pins VIBEFLOW_EVENTS=0 for hermeticity.
    process.env.VIBEFLOW_EVENTS = "1";
    __resetChatRateLimitForTests();
    forcedWriteFailures.remaining = 0;
    tempDir = mkdtempSync(join(tmpdir(), "vf-chat-msg-"));
    writeConfig(tempDir, { mode: "attach", port: 3700 });
    const task = createTask(tempDir, {
      title: "Chat target",
      description: "",
      status: "todo",
      selector: "/",
    });
    taskId = task.id;
    instance = await serveWithPort(undefined, {
      open: false,
      projectDir: tempDir,
      // @internal test hooks — force OFFLINE mode so local routes mount.
      _testToken: null,
      _testWorkspace: null,
    });
  });

  afterEach(async () => {
    await instance.close();
    rmSync(tempDir, { recursive: true, force: true });
    if (savedEvents === undefined) delete process.env.VIBEFLOW_EVENTS;
    else process.env.VIBEFLOW_EVENTS = savedEvents;
  });

  /** A LIVE follower row, exactly as the register route would write it. */
  function followAs(subscriberId: string): void {
    registerSubscriber(tempDir, {
      subscriberId,
      agent: `agent-of-${subscriberId}`,
      user: "local",
    });
  }

  function send(
    body: Record<string, unknown>,
  ): Promise<Response> {
    return fetch(`${instance.url}/api/notifications/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function chatBody(text: string, subscriberId = "sub-live-1") {
    return { taskId, subscriberId, text };
  }

  async function commentsOnTask(): Promise<unknown[]> {
    const res = await fetch(
      `${instance.url}/api/tasks/${taskId}/comments`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { comments: unknown[] };
    return body.comments;
  }

  async function feed(): Promise<NotificationReadResult> {
    const res = await fetch(
      `${instance.url}/api/notifications?limit=200`,
    );
    expect(res.status).toBe(200);
    return (await res.json()) as NotificationReadResult;
  }

  it("refuses 0 and 501 characters and accepts 1 and 500 (trimmed)", async () => {
    followAs("sub-matrix");

    const empty = await send(chatBody("", "sub-matrix"));
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ code: "INVALID_MESSAGE" });

    const one = await send(chatBody("a", "sub-matrix"));
    expect(one.status).toBe(200);

    // The limiter is per-send — reset between matrix rows so the LENGTH rule
    // under test is not masked by the (separately pinned) RATE rule.
    __resetChatRateLimitForTests();
    const fiveHundred = await send(
      chatBody("x".repeat(CHAT_MESSAGE_MAX_LENGTH), "sub-matrix"),
    );
    expect(fiveHundred.status).toBe(200);

    __resetChatRateLimitForTests();
    const tooLong = await send(
      chatBody("x".repeat(CHAT_MESSAGE_MAX_LENGTH + 1), "sub-matrix"),
    );
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toMatchObject({ code: "INVALID_MESSAGE" });

    expect(await commentsOnTask()).toHaveLength(2);
  });

  it("409s an unknown subscriber with the roster and writes nothing", async () => {
    const res = await send(chatBody("hello", "sub-never-registered"));
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      code: string;
      details?: { roster?: unknown };
    };
    expect(body.code).toBe("NO_LIVE_AGENT");
    expect(Array.isArray(body.details?.roster)).toBe(true);
    // The store is untouched: the live-agent check runs BEFORE any write.
    expect(await commentsOnTask()).toHaveLength(0);
  });

  // Deep review #2, B2: BOTH hosts check the live roster before the task id
  // SHAPE, so a dead subscriber plus a traversal id answers the same 409
  // here and on the hosted twin (web notifications-message-route test).
  it("a dead subscriber plus a traversal taskId answers 409, not INVALID_TASK_ID", async () => {
    const res = await send({
      taskId: "../x",
      subscriberId: "sub-never-registered",
      text: "hello",
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "NO_LIVE_AGENT" });
    expect(await commentsOnTask()).toHaveLength(0);
  });

  it("409s an EXPIRED registry row and writes nothing", async () => {
    // Same in-memory entry the register route writes, born past the TTL —
    // the purge runs on the route's very first read.
    registerSubscriber(
      tempDir,
      {
        subscriberId: "sub-dead",
        agent: "agent-dead",
        user: "local",
      },
      Date.now() - SUBSCRIBER_TTL_MS - 1_000,
    );
    const res = await send(chatBody("hello", "sub-dead"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "NO_LIVE_AGENT" });
    expect(await commentsOnTask()).toHaveLength(0);
  });

  it("rate-limits one subscriber to a message per 5 s, then admits again", async () => {
    followAs("sub-spammer");
    const first = await send(chatBody("first", "sub-spammer"));
    expect(first.status).toBe(200);

    const second = await send(chatBody("second", "sub-spammer"));
    expect(second.status).toBe(429);
    const body = (await second.json()) as {
      code: string;
      details?: { retryAfterMs?: number };
    };
    expect(body.code).toBe("RATE_LIMITED");
    const retryAfterMs = body.details?.retryAfterMs ?? 0;
    expect(retryAfterMs).toBeGreaterThan(0);
    expect(retryAfterMs).toBeLessThanOrEqual(CHAT_RATE_LIMIT_MS);

    // The window is measured on the server's wall clock (Date.now() stamped at
    // request time) while this test sleeps on the monotonic timer; a loaded
    // host can slew the wall clock, so a 5001 ms sleep once still answered 429
    // in the 5-lane pre-push / dry-run runs. Wait out the server's own
    // retryAfterMs with a margin and re-ask if the clock stepped — the window
    // itself stays pinned by the 429 above and by the admit below.
    let third = second;
    let waitMs = retryAfterMs + 250;
    for (let attempt = 0; attempt < 4 && third.status === 429; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      third = await send(chatBody("third", "sub-spammer"));
      waitMs = 500;
    }
    expect(third.status).toBe(200);

    // Only the two admitted sends became comments — the 429 was not stored.
    expect(await commentsOnTask()).toHaveLength(2);
  }, 30_000);

  it("a FAILED write does not consume the sender's 5 s budget", async () => {
    followAs("sub-flaky");

    // Force the write itself to throw: the limiter is stamped before the
    // await (so racing sends cannot both pass), and a failure must RELEASE
    // that stamp (reviewer P2) — otherwise one failed write costs the sender
    // the whole window.
    forcedWriteFailures.remaining = 1;
    const failed = await send(chatBody("never stored", "sub-flaky"));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ code: "INTERNAL" });
    expect(await commentsOnTask()).toHaveLength(0);

    // The budget is intact: the very next send INSIDE the window is admitted.
    const retry = await send(chatBody("stored after failure", "sub-flaky"));
    expect(retry.status).toBe(200);
    expect(await commentsOnTask()).toHaveLength(1);
  });

  it("one send appends exactly one comment and one task.comment event", async () => {
    followAs("sub-once");
    const res = await send(chatBody("ping", "sub-once"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      comment: { author: string; text: string };
      agent: string;
    };
    expect(body.success).toBe(true);
    // Sender attribution: the board member, server-stamped —
    // never a body- or env-supplied identity.
    expect(body.comment.author).toBe("user");
    expect(body.comment.text).toBe("ping");
    expect(body.agent).toBe("agent-of-sub-once");

    expect(await commentsOnTask()).toHaveLength(1);
    const result = await feed();
    const commentEvents = result.notifications.filter(
      (event) => event.type === "task.comment" && event.taskId === taskId,
    );
    expect(commentEvents).toHaveLength(1);
    expect(commentEvents[0]?.to?.["commentId"]).toBe(
      (body.comment as { id: string }).id,
    );
  });

  it("never mints a stub task record for an unknown task id", async () => {
    followAs("sub-mint");
    const unknownId = "0".repeat(30);
    const res = await send({
      taskId: unknownId,
      subscriberId: "sub-mint",
      text: "where is this task?",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND" });
    expect(findTaskFilePath(tempDir, unknownId)).toBeNull();
    // The surviving task's comment list is untouched.
    const file = findTaskFilePath(tempDir, taskId);
    expect(file).not.toBeNull();
    expect(readTaskFile(file!).comments ?? []).toHaveLength(0);
  });
});
