/**
 * Local v0 ⇄ legacy parity for the notification surface (ticket 0045949e,
 * plan phase 3): every `/api/v0/notifications*` answer must be the SAME
 * bytes the legacy `/api/notifications*` route produces — the alias is a
 * rewrite to the ONE handler, and this test proves it mechanically.
 *
 * Byte-comparison rules, chosen per response shape:
 * - feed, subscriber register/list/delete: no per-call randomness between
 *   the two requests, so raw text must match exactly;
 * - message SUCCESS mints a fresh comment id and timestamp per send, so
 *   bytes would compare two different comments — that case asserts status
 *   and key-set parity instead, and the message REFUSAL (identical error
 *   envelope, no minted id) is compared byte-for-byte.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serveWithPort } from "../helpers/serve-with-port.js";
import { ensureTaskDirs } from "../../src/core/tasks.js";
import { createTask } from "../../src/core/tasks.js";
import type { ServeInstance } from "../../src/server/server.js";

let projectDir: string;
let instance: ServeInstance | null = null;
const savedEvents = process.env.VIBEFLOW_EVENTS;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-v0-parity-"));
  ensureTaskDirs(projectDir);
  // The feed is the point of this test, so the events must actually be
  // written: the board emits in THIS process and the shared setup pins
  // `VIBEFLOW_EVENTS=0` for hermeticity (tests/setup/disable-telemetry.ts),
  // which makes `appendConfirmedNotification` a no-op and the feed empty.
  // Same opt-back-in as tests/e2e/notifications-board-write.test.ts.
  process.env.VIBEFLOW_EVENTS = "1";
});

afterEach(async () => {
  if (instance) {
    await instance.close();
    instance = null;
  }
  if (savedEvents === undefined) delete process.env.VIBEFLOW_EVENTS;
  else process.env.VIBEFLOW_EVENTS = savedEvents;
  rmSync(projectDir, { recursive: true, force: true });
});

interface Pair {
  legacyStatus: number;
  v0Status: number;
  legacyText: string;
  v0Text: string;
}

/** The same request down both paths — one handler, two prefixes. */
async function both(
  base: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<Pair> {
  const call = (urlPath: string) =>
    fetch(`${base}${urlPath}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "content-type": "application/json" } : {},
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  const [legacy, v0] = await Promise.all([
    call(path),
    call(path.replace(/^\/api/, "/api/v0")),
  ]);
  return {
    legacyStatus: legacy.status,
    v0Status: v0.status,
    legacyText: await legacy.text(),
    v0Text: await v0.text(),
  };
}

function expectByteIdentical(pair: Pair, what: string): void {
  expect(pair.v0Status, `${what}: status`).toBe(pair.legacyStatus);
  expect(pair.v0Text, `${what}: body`).toBe(pair.legacyText);
}

describe("local /api/v0/notifications* is a byte-identical alias of the legacy routes", () => {
  it("message refusals answer identical bytes; success answers the same shape; feed and subscribers match byte-for-byte", async () => {
    instance = await serveWithPort(undefined, {
      open: false,
      projectDir,
      _testToken: null,
      _testWorkspace: null,
    });
    const base = instance.url;

    const task = createTask(projectDir, {
      title: "v0 parity fixture",
      description: "notification surface",
      status: "todo",
      selector: "#v0-parity",
    });

    // Two live subscribers: the message limiter keys per subscriber, so one
    // send per id keeps both inside the 5 s budget.
    for (const id of ["sub_msg_legacy", "sub_msg_v0"]) {
      const reg = await fetch(`${base}/api/notifications/subscribers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscriberId: id, agent: "parity-agent" }),
      });
      expect(reg.status).toBe(200);
    }

    // Message REFUSAL: no minted ids — the error envelope must be bytes.
    const refused = await both(base, "/api/notifications/message", {
      method: "POST",
      body: { taskId: task.id, subscriberId: "sub_msg_legacy", text: "" },
    });
    expect(refused.legacyStatus).toBe(400);
    expectByteIdentical(refused, "message refusal");

    // Message SUCCESS: one send per subscriber id (the 5 s limiter keys per
    // subscriber), one path each — same status, same key set (ids and
    // timestamps differ by construction: two sends mint two comments).
    const legacySend = await fetch(`${base}/api/notifications/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskId: task.id,
        subscriberId: "sub_msg_legacy",
        text: "parity",
      }),
    });
    const v0Send = await fetch(`${base}/api/v0/notifications/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskId: task.id,
        subscriberId: "sub_msg_v0",
        text: "parity",
      }),
    });
    expect(legacySend.status).toBe(200);
    expect(v0Send.status).toBe(200);
    const legacyBody = (await legacySend.json()) as Record<string, unknown>;
    const v0Body = (await v0Send.json()) as Record<string, unknown>;
    expect(Object.keys(v0Body).sort()).toEqual(Object.keys(legacyBody).sort());

    // Feed (now carrying both message events): byte-identical.
    const feed = await both(base, "/api/notifications");
    expect(feed.legacyStatus).toBe(200);
    expectByteIdentical(feed, "feed");
    const feedBody = JSON.parse(feed.legacyText) as { notifications: unknown[] };
    expect(feedBody.notifications.length).toBeGreaterThan(0);

    // Register + list: byte-identical (both GETs run after the last write).
    const register = await both(base, "/api/notifications/subscribers", {
      method: "POST",
      body: { subscriberId: "sub_parity", agent: "parity-agent" },
    });
    expect(register.legacyStatus).toBe(200);
    expectByteIdentical(register, "register");

    const list = await both(base, "/api/notifications/subscribers");
    expect(list.legacyStatus).toBe(200);
    expectByteIdentical(list, "list");
    const rows = (JSON.parse(list.legacyText) as { subscribers: Array<{ subscriberId: string }> })
      .subscribers;
    expect(rows.some((r) => r.subscriberId === "sub_parity")).toBe(true);

    // Delete through v0 first (fresh state), re-register, delete through the
    // legacy path — the same operation on both prefixes must answer the same
    // bytes; a second delete of a gone id stays idempotent on both.
    const delV0 = await fetch(`${base}/api/v0/notifications/subscribers/sub_parity`, {
      method: "DELETE",
    });
    expect(delV0.status).toBe(200);
    const delV0Text = await delV0.text();

    await fetch(`${base}/api/notifications/subscribers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subscriberId: "sub_parity", agent: "parity-agent" }),
    });
    const delLegacy = await fetch(
      `${base}/api/notifications/subscribers/sub_parity`,
      { method: "DELETE" },
    );
    expect(delLegacy.status).toBe(200);
    expect(await delLegacy.text()).toBe(delV0Text);

    // An unknown v0 op falls to the JSON catch-all, never an HTML 404.
    const missing = await fetch(`${base}/api/v0/notifications/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Not found", code: "NOT_FOUND" });
  });
});
