/**
 * Cross-surface coverage for the agent-visibility features (plan §I, ticket
 * x2ljcgn4envn6tu74jaux56o) — the round trips no single subtask can assert.
 *
 * One real local board per test; every assertion goes through the REAL routes
 * the surfaces consume (no per-surface mock server anywhere):
 *   1. `vibeflow agents status` (the BUILT CLI) → the subscribers payload the
 *      Watching popover renders, and `--clear` removing the line again.
 *   2. a board comment → `to.text` on the feed → `cardActivityReduce` (the
 *      card line's own reducer, imported from the UI package) → one
 *      `agent · verb · age` entry for the commented task and NO entry for an
 *      untouched task (absent delivery ⇒ no line).
 *   3. send→agent (`POST /api/notifications/message`) → exactly ONE comment
 *      and exactly ONE `task.comment` event, addressed with the agent name the
 *      REGISTRY holds — the request body never carries one.
 *   4. the chat round trip through the feed's `?wait=` long-poll (the drawer's
 *      transport): a quiet window first times out as an empty page with the
 *      cursor pinned, then the append releases the held read with
 *      `released: "event"` and the delivered event carries the message.
 *   5. a LIVE follower with `--filter-type` delivers fewer events than the
 *      board produced while the server's own `filteredCount` — the source of
 *      the honest preview arithmetic — stays truthful on both surfaces.
 *   6. the TTL case (anti-“outlives-its-process”): backdate the row's
 *      liveness past SUBSCRIBER_TTL_MS through the registry seam (the same
 *      seam `tests/unit/server/chat-message-route.test.ts` uses) and prove
 *      through the real routes that status, roster/activity and the claim are
 *      ALL gone — and the message route refuses the dead writer with 409 and
 *      ZERO comments written.
 *   7. the dropped-OLDER-than-matched filter state: a `task.update` seeded
 *      BEFORE a `task.comment` pins `nextTs` on the dropped event, the
 *      filtered read answers `released: "ready"` on EVERY read (observed,
 *      not assumed — this state never holds), and the client loop built on
 *      the ready⇒poll-interval fallback stays BOUNDED while the cursor never
 *      advances past the dropped event.
 *
 * A registered follower is always unregistered (explicit DELETE, and SIGINT
 * for the spawned one) on the way out — a leftover row poisons the next run
 * (ticket acceptance).
 *
 * Mutation not run (on-request only).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serveWithPort } from "../helpers/serve-with-port.js";
import { CLI_ENTRY, isolatedCliEnv, spawnCliIsolated } from "./spawn-isolated.js";
import { createTask, ensureTaskDirs } from "../../src/core/tasks.js";
import { writeConfig } from "../../src/core/config.js";
import {
  registerSubscriber,
  SUBSCRIBER_TTL_MS,
} from "../../src/core/subscribers.js";
import { createSubscriberIdentity } from "../../src/core/notifications-subscribers.js";
// The card line's REAL reducer — the same function the board's one
// board-scoped read pipes the feed answer through (CardActivityLine.tsx).
import { cardActivityReduce } from "@vibeflow-tools/ui/kanban";
import type { ServeInstance } from "../../src/server/server.js";
import type {
  NotificationReadResult,
  NotificationWaitSignal,
} from "../../src/core/notifications.js";
import type {
  SubscriberSnapshot,
  TaskClaim,
} from "../../src/core/subscribers.js";

/** The unit setup pins `VIBEFLOW_EVENTS=0`; route writes must append here. */
const savedEvents = process.env.VIBEFLOW_EVENTS;

let cliHome: string;
let projectDir: string;
let instance: ServeInstance | null = null;
let child: ChildProcess | null = null;
/** Every follower row this test registered — deleted on the way out. */
const registered: string[] = [];

beforeEach(() => {
  cliHome = mkdtempSync(join(tmpdir(), "vf-agents-e2e-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "vf-agents-e2e-proj-"));
  ensureTaskDirs(projectDir);
  process.env.VIBEFLOW_EVENTS = "1";
});

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
  }
  child = null;
  // Unregister everything this test registered BEFORE the board goes away:
  // a leftover follower row poisons the next run (ticket acceptance).
  if (instance) {
    for (const subscriberId of registered.splice(0)) {
      await fetch(
        `${instance.url}/api/notifications/subscribers/${subscriberId}`,
        { method: "DELETE" },
      );
    }
  }
  registered.length = 0;
  if (instance) {
    await instance.close();
    instance = null;
  }
  rmSync(cliHome, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
  if (savedEvents === undefined) delete process.env.VIBEFLOW_EVENTS;
  else process.env.VIBEFLOW_EVENTS = savedEvents;
});

async function boot(): Promise<ServeInstance> {
  const running = await serveWithPort(undefined, {
    open: false,
    projectDir,
    // @internal test hooks — force OFFLINE mode deterministically.
    _testToken: null,
    _testWorkspace: null,
  });
  instance = running;
  return running;
}

async function postJson(path: string, body: unknown): Promise<Response> {
  return fetch(`${instance!.url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${instance!.url}${path}`);
  expect(res.status, `GET ${path}`).toBe(200);
  return (await res.json()) as T;
}

/** Remember a follower id so `afterEach` unregisters it — never a ghost. */
function trackFollower(subscriberId: string): void {
  registered.push(subscriberId);
}

async function unregister(subscriberId: string): Promise<void> {
  const index = registered.indexOf(subscriberId);
  if (index !== -1) registered.splice(index, 1);
  await fetch(
    `${instance!.url}/api/notifications/subscribers/${subscriberId}`,
    { method: "DELETE" },
  );
}

interface FeedQuery {
  since?: string;
  limit?: number;
  taskId?: string;
  type?: string;
  actor?: string;
  wait?: number;
}

type FeedAnswer = NotificationReadResult & {
  wait?: NotificationWaitSignal;
  /** Live "working on" claims riding the same answer (panel + TTL surface). */
  current?: TaskClaim[];
};

function feedUrl(query: FeedQuery = {}): string {
  const params = new URLSearchParams();
  if (query.since !== undefined) params.set("since", query.since);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.wait !== undefined) params.set("wait", String(query.wait));
  if (query.taskId !== undefined) params.set("taskId", query.taskId);
  if (query.type !== undefined) params.set("type", query.type);
  if (query.actor !== undefined) params.set("actor", query.actor);
  const suffix = params.toString() === "" ? "" : `?${params.toString()}`;
  return `${instance!.url}/api/notifications${suffix}`;
}

/** One feed read through the REAL route, exactly as a client would. */
async function readFeed(query: FeedQuery = {}): Promise<FeedAnswer> {
  const res = await fetch(feedUrl(query));
  expect(res.status).toBe(200);
  return (await res.json()) as FeedAnswer;
}

/** A feed read left hanging in `await` — arm it BEFORE the append lands. */
function armFeed(query: FeedQuery): Promise<FeedAnswer> {
  return fetch(feedUrl(query)).then(async (res) => {
    expect(res.status).toBe(200);
    return (await res.json()) as FeedAnswer;
  });
}

/** Bounded poll: wait for a state, never sleep-and-hope. */
async function waitFor<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  label: string,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last = await read();
  while (!predicate(last)) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${label}; last: ${JSON.stringify(last)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
    last = await read();
  }
  return last;
}

/** Create a task SILENTLY (core write — `createTask` appends no event). */
function seedTask(title: string): string {
  return createTask(projectDir, {
    title,
    description: "seeded by notifications-agent-surfaces.test.ts",
    status: "todo",
    selector: "/",
  }).id;
}

describe("agent-visibility across surfaces", () => {
  it("agents status lands on the subscribers payload the popover renders, --clear removes the line", async () => {
    await boot();
    const actor = "e2e-status-pi";
    const { subscriberId } = createSubscriberIdentity({ VIBEFLOW_ACTOR: actor });
    trackFollower(subscriberId);

    // The follower's row, registered through the REAL route — the exact POST
    // `notifications --follow` sends.
    const register = await postJson("/api/notifications/subscribers", {
      subscriberId,
      agent: actor,
    });
    expect(register.status).toBe(200);

    let snapshot = await getJson<SubscriberSnapshot>(
      "/api/notifications/subscribers",
    );
    expect(snapshot.total).toBe(1);
    // A follower that never set a status has NO status key — absence is not
    // a line (the popover rule), so the payload must not carry a placeholder.
    expect(snapshot.subscribers[0]).not.toHaveProperty("status");

    // The BUILT CLI resolves the board from the project's config port, like
    // the follower does — write the port the test instance actually bound.
    writeConfig(projectDir, { port: Number(new URL(instance!.url).port) });

    const startedAt = Date.now();
    const set = await spawnCliIsolated(
      ["agents", "status", "shipping the coverage lane", "--local", "--json"],
      {
        cwd: projectDir,
        home: cliHome,
        env: { VIBEFLOW_ACTOR: actor },
      },
    );
    expect(set.code, `stderr: ${set.stderr}`).toBe(0);
    const setEnvelope = JSON.parse(set.stdout) as {
      ok: boolean;
      subscriberId: string;
      status: { text: string; at: number };
    };
    expect(setEnvelope.ok).toBe(true);
    expect(setEnvelope.subscriberId).toBe(subscriberId);
    expect(setEnvelope.status.text).toBe("shipping the coverage lane");

    snapshot = await getJson<SubscriberSnapshot>(
      "/api/notifications/subscribers",
    );
    const row = snapshot.subscribers[0]!;
    expect(row.subscriberId).toBe(subscriberId);
    expect(row.status).toEqual({
      text: "shipping the coverage lane",
      at: expect.any(Number) as number,
    });
    expect(row.status!.at).toBeGreaterThanOrEqual(startedAt);
    expect(row.status!.at).toBeLessThanOrEqual(Date.now());
    // The one-shot command must not have resurrected or re-keyed the row.
    expect(snapshot.total).toBe(1);

    const cleared = await spawnCliIsolated(
      ["agents", "status", "--clear", "--local", "--json"],
      { cwd: projectDir, home: cliHome, env: { VIBEFLOW_ACTOR: actor } },
    );
    expect(cleared.code, `stderr: ${cleared.stderr}`).toBe(0);
    snapshot = await getJson<SubscriberSnapshot>(
      "/api/notifications/subscribers",
    );
    // Cleared = the KEY is gone, the live row stays — never a placeholder.
    expect(snapshot.subscribers[0]).not.toHaveProperty("status");
    expect(snapshot.total).toBe(1);

    await unregister(subscriberId);
  }, 60_000);

  it("a board comment reaches the card-line reducer with its preview intact, and an untouched task gets no line", async () => {
    await boot();
    const watched = seedTask("Watched by the card line");
    const untouched = seedTask("Nobody commented here");

    const body = "cross-surface: the card line reads this comment";
    const posted = await postJson(`/api/tasks/${watched}/comments`, {
      text: body,
      source: "web",
    });
    expect(posted.status).toBe(200);

    // The REAL board-scoped read behind useBoardCardActivity (?limit=200).
    const feed = await readFeed({ limit: 200 });
    const commentEvents = feed.notifications.filter(
      (event) => event.type === "task.comment" && event.taskId === watched,
    );
    expect(commentEvents).toHaveLength(1);
    expect(commentEvents[0]!.actor).toBe("board");
    // The preview rides the event whole (ticket azcr6q8) — the payload the
    // drawer/notification line renders.
    expect(commentEvents[0]!.to).toMatchObject({ text: body });

    // Pipe the answer through the component's own reducer: one honest
    // `agent · verb · age` entry for the commented task…
    const entries = cardActivityReduce(feed.notifications);
    expect(entries.get(watched)).toEqual({
      agent: "board",
      text: "commented",
      at: Date.parse(commentEvents[0]!.ts),
    });
    // …and NO entry for the task with no delivery (absent ⇒ no line).
    expect(entries.has(untouched)).toBe(false);
  }, 30_000);

  it("send→agent writes exactly ONE comment and exactly ONE task.comment event, addressed by the registry", async () => {
    await boot();
    const taskId = seedTask("Send to agent target");
    const subscriberId = "sub_send_roundtrip";
    trackFollower(subscriberId);
    expect(
      (
        await postJson("/api/notifications/subscribers", {
          subscriberId,
          agent: "pi-roundtrip",
        })
      ).status,
    ).toBe(200);

    // Cursor BEFORE the send: everything the send produces is "newer".
    const before = await readFeed();
    expect((await getJson<{ comments: unknown[] }>(
      `/api/tasks/${taskId}/comments`,
    )).comments).toHaveLength(0);

    const text = "@pi-roundtrip take this one";
    const sent = await postJson("/api/notifications/message", {
      taskId,
      subscriberId,
      text,
    });
    expect(sent.status, await sent.clone().text()).toBe(200);
    const payload = (await sent.json()) as {
      success: boolean;
      comment: { id: string; text: string; author: string };
      agent: string;
    };
    expect(payload.success).toBe(true);
    // The ADDRESSED agent comes from the registry entry, never the body —
    // the body carried no agent field at all.
    expect(payload.agent).toBe("pi-roundtrip");
    expect(payload.comment.author).toBe("user");
    expect(payload.comment.text).toBe(text);

    // Exactly ONE comment on the task.
    const comments = await getJson<{ comments: { id: string }[] }>(
      `/api/tasks/${taskId}/comments`,
    );
    expect(comments.comments.map((c) => c.id)).toEqual([payload.comment.id]);

    // Exactly ONE task.comment event after the cursor, with the preview.
    const after = await readFeed({
      ...(before.nextTs !== null ? { since: before.nextTs } : {}),
      type: "task.comment",
      taskId,
    });
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]!.to).toMatchObject({
      commentId: payload.comment.id,
      text,
    });

    // And the card-line reduce sees exactly that delivery.
    const entries = cardActivityReduce(after.notifications);
    expect(entries.get(taskId)).toEqual({
      agent: "board",
      text: "commented",
      at: Date.parse(after.notifications[0]!.ts),
    });

    await unregister(subscriberId);
  }, 30_000);

  it("the chat round trip releases the feed's ?wait= hold with the message, after an honest timeout", async () => {
    await boot();
    const taskId = seedTask("Chat round trip");
    const subscriberId = "sub_chat_wait";
    trackFollower(subscriberId);
    expect(
      (
        await postJson("/api/notifications/subscribers", {
          subscriberId,
          agent: "pi-waiter",
        })
      ).status,
    ).toBe(200);

    // A seed event so a cursor exists: a silent status edit (task.update).
    const patched = await fetch(`${instance!.url}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in-progress" }),
    });
    expect(patched.status).toBe(200);
    const seed = await readFeed();
    expect(seed.nextTs).not.toBeNull();

    // Leg 1 — a QUIET window: the hold expires as an EMPTY page with the
    // cursor unchanged and `gap: false` (the drawer's fallback signal —
    // "nothing happened" must never look like data loss).
    const quiet = await armFeed({
      since: seed.nextTs!,
      type: "task.comment",
      taskId,
      wait: 700,
    });
    expect(quiet.wait).toEqual({ boundMs: 700, released: "timeout" });
    expect(quiet.notifications).toEqual([]);
    expect(quiet.gap).toBe(false);
    expect(quiet.nextTs).toBe(seed.nextTs);

    // Leg 2 — the append RELEASES the hold (the drawer's streaming path).
    // The write comes from the real message route while the read is held;
    // 250 ms lets the request reach the board and arm its hold first.
    const held = armFeed({
      since: seed.nextTs!,
      type: "task.comment",
      taskId,
      wait: 8_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const text = "round trip through ?wait=";
    const sent = await postJson("/api/notifications/message", {
      taskId,
      subscriberId,
      text,
    });
    expect(sent.status).toBe(200);
    const answer = await held;
    expect(answer.wait).toEqual({ boundMs: 8_000, released: "event" });
    expect(answer.notifications).toHaveLength(1);
    expect(answer.notifications[0]!.type).toBe("task.comment");
    expect(answer.notifications[0]!.taskId).toBe(taskId);
    expect(answer.notifications[0]!.to).toMatchObject({ text });

    // The message route is the only writer in this window: one comment.
    const comments = await getJson<{ comments: unknown[] }>(
      `/api/tasks/${taskId}/comments`,
    );
    expect(comments.comments).toHaveLength(1);

    await unregister(subscriberId);
  }, 30_000);

  it("a follower with --filter-type delivers fewer events while the server's filteredCount stays truthful", async () => {
    await boot();
    const taskId = seedTask("Filter round trip");

    // Mixed production through REAL routes: a task.update (dropped by
    // type=task.comment) and a task.comment (delivered). A fresh project, so
    // the window is exactly these two events.
    const patched = await fetch(`${instance!.url}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in-progress" }),
    });
    expect(patched.status).toBe(200);
    const commented = await postJson(`/api/tasks/${taskId}/comments`, {
      text: "the one event the filter lets through",
      source: "web",
    });
    expect(commented.status).toBe(200);

    const all = await readFeed({ limit: 500 });
    expect(all.notifications.map((event) => event.type).sort()).toEqual([
      "task.comment",
      "task.update",
    ]);
    const scoped = await readFeed({ limit: 500, type: "task.comment" });
    // Truthfulness: delivered + filtered == the window, never silence.
    expect(scoped.count + scoped.filteredCount).toBe(all.count);
    expect(scoped.filteredCount).toBe(1);
    expect(scoped.count).toBe(1);
    expect(
      scoped.notifications.every((event) => event.type === "task.comment"),
    ).toBe(true);

    const surviving = scoped.notifications[0]!;
    const dropped = all.notifications.find(
      (event) => event.type !== "task.comment",
    )!;

    // The REAL follower, filtered through the real route on its first read.
    writeConfig(projectDir, { port: Number(new URL(instance!.url).port) });
    const follower = spawn(
      process.execPath,
      [
        CLI_ENTRY,
        "notifications",
        "--follow",
        "--local",
        "--json",
        "--filter-type",
        "task.comment",
      ],
      {
        cwd: projectDir,
        env: isolatedCliEnv({
          home: cliHome,
          cwd: projectDir,
          env: { VIBEFLOW_EVENTS: "1", VIBEFLOW_ACTOR: "e2e-filter-pi" },
        }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child = follower;
    let stdout = "";
    let stderr = "";
    follower.stdout!.setEncoding("utf8");
    follower.stderr!.setEncoding("utf8");
    follower.stdout!.on("data", (chunk: string) => (stdout += chunk));
    follower.stderr!.on("data", (chunk: string) => (stderr += chunk));

    try {
      // Registered through the real route (the follower's own POST).
      const live = await waitFor(
        () => getJson<SubscriberSnapshot>("/api/notifications/subscribers"),
        (snapshot) => snapshot.total === 1,
        "the filtered follower to register",
      );
      const followerId = live.subscribers[0]!.subscriberId;
      trackFollower(followerId);

      // The DELIVERY: only the surviving event reaches stdout.
      await waitFor(
        async () => ({ stdout }),
        (state) => state.stdout.includes(surviving.id),
        "the filtered event to be delivered",
      );
      expect(stdout).toContain(surviving.id);
      expect(stdout).not.toContain(dropped.id);

      // The PREVIEW: the follower's numbers come from this same read's
      // filteredCount — identical arithmetic on both surfaces.
      await waitFor(
        async () => ({ stderr }),
        (state) =>
          state.stderr.includes(
            `${all.count} events in window, ${scoped.count} delivered, ${scoped.filteredCount} filtered`,
          ),
        "the honest preview line",
      );
      expect(stderr).toContain(
        "filters: type=task.comment · " +
          `${all.count} events in window, ${scoped.count} delivered, ${scoped.filteredCount} filtered`,
      );

      // SIGINT unregisters before exit — no ghost past the run.
      const exited = new Promise<number | null>((resolve) =>
        follower.once("close", (code) => resolve(code)),
      );
      follower.kill("SIGINT");
      expect(await exited).toBe(0);
      await waitFor(
        () => getJson<SubscriberSnapshot>("/api/notifications/subscribers"),
        (snapshot) => snapshot.total === 0,
        "the follower to unregister on SIGINT",
      );
      // Already unregistered by SIGINT — the afterEach DELETE is belt/braces.
      registered.length = 0;
    } finally {
      if (follower.exitCode === null && follower.signalCode === null) {
        follower.kill("SIGKILL");
      }
    }
  }, 60_000);

  // Leg 7 — the dropped-OLDER-than-matched state (deep-review prescription):
  // a `task.update` is seeded BEFORE a `task.comment` on the same task, and
  // the client reads with `type=task.comment`. The read answers `{notifications:
  // [the comment], nextTs:<the DROPPED update's ts>}` — the cursor is pinned
  // behind the dropped event by design (nextTs never walks past an event the
  // caller filtered out), so the SAME page comes back on every read.
  //
  // Observed here, NOT assumed: the server NEVER holds this read — the page
  // always holds an event newer than `since`, so `readNotificationsWithWait`
  // answers `released:"ready"` at once. This leg therefore asserts the
  // BOUNDED FALLBACK (ready ⇒ sleep the poll interval ⇒ a bounded request
  // count over the window) rather than a hold, and that the cursor never
  // advances past the dropped event. The unguarded client loop for exactly
  // this answer is the request storm AgentChatDrawer.test.tsx pins.
  it("the pinned-cursor filtered read answers ready forever — the client loop stays bounded and the cursor never passes the dropped event", async () => {
    await boot();
    const taskId = seedTask("Pinned cursor");

    // DROPPED first, MATCHED second — the order no other test produces.
    const patched = await fetch(`${instance!.url}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in-progress" }),
    });
    expect(patched.status).toBe(200);
    const commented = await postJson(`/api/tasks/${taskId}/comments`, {
      text: "the comment the filter lets through",
      source: "web",
    });
    expect(commented.status).toBe(200);

    const all = await readFeed({ limit: 500 });
    const droppedEvent = all.notifications.find(
      (event) => event.type === "task.update",
    );
    const matchedEvent = all.notifications.find(
      (event) => event.type === "task.comment",
    );
    expect(droppedEvent, "a seeded task.update").toBeDefined();
    expect(matchedEvent, "a seeded task.comment").toBeDefined();

    // One client loop, the rule the surfaces apply (hold only while the
    // answer says a request was actually held; `ready` ⇒ poll interval).
    const POLL_MS = 250;
    const WINDOW_MS = 1_000;
    const deadline = Date.now() + WINDOW_MS;
    let cursor: string | null = null;
    let requests = 0;
    let readyAnswers = 0;
    let heldAnswers = 0;
    const seenCursors = new Set<string | null>();
    while (Date.now() < deadline) {
      const answer = await readFeed({
        ...(cursor !== null ? { since: cursor } : {}),
        type: "task.comment",
        taskId,
        wait: 2_000,
      });
      requests += 1;
      expect(answer.wait?.released, "a wait answer every round").toBeDefined();
      if (answer.wait?.released === "ready") readyAnswers += 1;
      else heldAnswers += 1;
      // The cursor only ever comes from the answer — nothing local.
      cursor = answer.nextTs;
      seenCursors.add(cursor);
      if (answer.wait?.released !== "ready") continue; // a held read: re-ask now
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }

    // BOUNDED: ready is the FALLBACK, never a re-ask at once. A storm would
    // be hundreds of requests in this window.
    const maxExpected = Math.ceil(WINDOW_MS / POLL_MS) + 5;
    expect(requests).toBeLessThanOrEqual(maxExpected);
    expect(requests).toBeGreaterThan(0);
    // The mode this state produces: answered immediately, never held.
    expect(readyAnswers).toBeGreaterThan(0);
    expect(heldAnswers).toBe(0);
    // The cursor is pinned ON the dropped event — from the very first read
    // (no `since` yet) onward it never walked past it, so the dropped event
    // stays reachable behind the caller.
    expect(seenCursors).toEqual(new Set([droppedEvent!.ts]));
    const reread = await readFeed({
      since: droppedEvent!.ts,
      limit: 500,
    });
    expect(
      reread.notifications.map((event) => event.id),
      "the dropped event is still in the window behind the cursor",
    ).toContain(droppedEvent!.id);
    const filtered = await readFeed({
      since: droppedEvent!.ts,
      type: "task.comment",
      limit: 500,
    });
    expect(filtered.nextTs).toBe(droppedEvent!.ts);
    expect(filtered.filteredCount).toBeGreaterThanOrEqual(1);
    expect(
      filtered.notifications.map((event) => event.id),
    ).toContain(matchedEvent!.id);
  }, 30_000);

  it("past the heartbeat TTL no surface still names the dead writer (status, roster, claim, chat)", async () => {
    await boot();
    const taskId = seedTask("TTL target");
    const subscriberId = "sub_ttl_writer";
    trackFollower(subscriberId);
    const at = Date.now();

    // Register, set a status, deliver an activity and claim — every write a
    // real surface can render, each through its REAL route.
    expect(
      (
        await postJson("/api/notifications/subscribers", {
          subscriberId,
          agent: "pi-ttl",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await postJson("/api/notifications/subscribers", {
          subscriberId,
          status: { text: "writing the TTL spec", at },
        })
      ).status,
    ).toBe(200);
    // One real board comment while the writer is alive: its EVENT is the
    // persisted fact the card line reduces after the writer dies (see below).
    const preDeath = await postJson(`/api/tasks/${taskId}/comments`, {
      text: "written while the follower was alive",
      source: "web",
    });
    expect(preDeath.status).toBe(200);
    const activity = { type: "task.comment", taskId, at };
    const current = { taskId, agent: "pi-ttl", at };
    expect(
      (
        await postJson("/api/notifications/subscribers", {
          subscriberId,
          agent: "pi-ttl",
          activity,
          current,
        })
      ).status,
    ).toBe(200);

    // ── BEFORE: every surface is visible through the real routes.
    let snapshot = await getJson<SubscriberSnapshot>(
      "/api/notifications/subscribers",
    );
    expect(snapshot.total).toBe(1);
    expect(snapshot.subscribers[0]).toMatchObject({
      subscriberId,
      agent: "pi-ttl",
      status: { text: "writing the TTL spec", at },
      activity,
      current,
    });
    const claimsBefore = await readFeed();
    expect(claimsBefore.current?.map((claim) => claim.taskId)).toEqual([taskId]);

    // ── Advance past SUBSCRIBER_TTL_MS through the registry seam (the same
    // seam chat-message-route.test.ts uses): one write whose lastSeenAt now
    // reads 91 s old — exactly what 91 s of silence looks like to a read.
    // identity fields are re-sent verbatim so only LIVENESS goes stale.
    registerSubscriber(
      projectDir,
      {
        subscriberId,
        agent: "pi-ttl",
        user: "local",
        activity,
        current,
        status: { text: "writing the TTL spec", at },
      },
      Date.now() - SUBSCRIBER_TTL_MS - 1_000,
    );

    // ── AFTER: the roster row (status + activity included) is gone…
    snapshot = await getJson<SubscriberSnapshot>(
      "/api/notifications/subscribers",
    );
    expect(snapshot).toEqual({
      total: 0,
      byUser: [],
      byAgent: [],
      subscribers: [],
    });
    // …the claim riding the feed answer is gone…
    const claimsAfter = await readFeed();
    expect(claimsAfter.current).toEqual([]);
    // …and the chat surface refuses the dead writer with ZERO writes: a
    // message for a dead agent is never stored.
    const refused = await postJson("/api/notifications/message", {
      taskId,
      subscriberId,
      text: "anyone still writing?",
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "NO_LIVE_AGENT" });
    const comments = await getJson<{ comments: { text: string }[] }>(
      `/api/tasks/${taskId}/comments`,
    );
    // ZERO comments written for the dead agent: the pre-death board comment
    // is still the ONLY one on the task.
    expect(comments.comments.map((comment) => comment.text)).toEqual([
      "written while the follower was alive",
    ]);

    // Unregistering an expired id is a clean `removed: false`, never an error.
    const del = await fetch(
      `${instance!.url}/api/notifications/subscribers/${subscriberId}`,
      { method: "DELETE" },
    );
    expect(await del.json()).toEqual({ removed: false, total: 0 });
    registered.length = 0;

    // The card line is deliberately the exception that PROVES the rule: its
    // feed events are PERSISTED board facts (somebody really did comment),
    // so they outlive the follower BY DESIGN — what ages out there is the
    // line's own freshness window (CARD_ACTIVITY_IDLE_AFTER_MS → "idle,
    // watching"), pinned in CardActivityLine.test.tsx and the Playwright
    // spec, not the row's 90 s clock.
    const feed = await readFeed({ limit: 200 });
    expect(
      cardActivityReduce(feed.notifications).has(taskId),
      "the persisted event is a board fact, still reduced after the writer died",
    ).toBe(true);
  }, 30_000);
});
