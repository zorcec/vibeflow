/**
 * #2 — the Watching popover's status line, in a real browser (coverage ticket
 * x2ljcgn4envn6tu74jaux56o; surface ticket c9ei8dck7tpcog0wcypddren).
 *
 * The e2e half pins the `agents status` → subscribers-payload round trip;
 * this spec pins what only a browser can: the popover RENDERS the report in
 * the mock's curly quotes for the follower that set one, renders NO line for
 * a follower that never did (absence is not a placeholder), and drops the row
 * — status line included — once the writer unregisters, on the popover's own
 * next read.
 *
 * Followers are registered through the REAL route and UNREGISTERED in
 * `afterAll` (a leftover registration poisons the next run).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { createTask } from "../../src/core/tasks.js";
import { guardContext, type ErrorGuard } from "./error-guard";
import { attachLiveAgent, type LiveAgent } from "./live-agent";

const PORT = 3941;
const BASE = `http://localhost:${PORT}`;
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";
const STATUS_TEXT = "fixing the popover status line";

describe("#2 popover status line", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  /** Sockets this spec attached — closed in afterAll (and after each read). */
  let live: LiveAgent[] = [];
  /** Followers this spec registered — every one is removed in afterAll. */
  const registered: string[] = [];

  async function registerFollower(
    subscriberId: string,
    agent: string,
  ): Promise<void> {
    const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriberId, agent }),
    });
    expect(res.status).toBe(200);
    registered.push(subscriberId);
  }

  /** The real `vibeflow agents status` write: a status-only update. */
  async function setStatus(
    subscriberId: string,
    text: string,
  ): Promise<void> {
    const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriberId, status: { text, at: Date.now() } }),
    });
    expect(res.status).toBe(200);
  }

  async function unregister(subscriberId: string): Promise<void> {
    const index = registered.indexOf(subscriberId);
    if (index !== -1) registered.splice(index, 1);
    await fetch(`${BASE}${SUBSCRIBERS_PATH}/${subscriberId}`, {
      method: "DELETE",
    });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "popover-status-pw-"));
    createTask(tempDir, {
      title: "Board content for the popover spec",
      description: "seeded by agent-popover-status.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await serve(undefined, {
      port: PORT,
      open: false,
      projectDir: tempDir,
    });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    for (const subscriberId of registered.splice(0)) {
      await fetch(`${BASE}${SUBSCRIBERS_PATH}/${subscriberId}`, {
        method: "DELETE",
      });
    }
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("renders the report for the follower that set one and NO line for one that did not", async () => {
    await registerFollower("sub_pw_status", "pi-status");
    await setStatus("sub_pw_status", STATUS_TEXT);
    await registerFollower("sub_pw_quiet", "pi-quiet");
    // Only a reachable agent is offered (ticket jrpnca2zez2vlvo4be4xcyyyz), so
    // both followers need a socket — the status line is what this spec reads.
    live = [
      await attachLiveAgent(PORT, "pi-status"),
      await attachLiveAgent(PORT, "pi-quiet"),
    ];

    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", {
      state: "visible",
      timeout: 8_000,
    });
    const text = await page.$eval(
      "#watching-popover",
      (el) => el.textContent ?? "",
    );
    expect(text).toContain("pi-status");
    expect(text).toContain("pi-quiet");
    // The report renders in the mock's curly quotes…
    expect(text).toContain(`“${STATUS_TEXT}”`);
    // …exactly ONCE: pi-quiet never set a status, so its row has no line —
    // a placeholder status for a row that never sent one would fail here.
    expect(text.split("“").length - 1).toBe(1);
    // The uppercase `status` label the mock specifies (CSS uppercases it; the
    // DOM text is the label itself).
    expect(text).toContain("status");
  }, 30_000);

  it("drops the row and its status line once the writer unregisters", async () => {
    await unregister("sub_pw_status");

    // Close and reopen so the popover takes a FRESH read — a stale cached
    // snapshot would keep naming a follower that is gone.
    if ((await page.$("#watching-popover")) !== null) {
      await page.click("#watching-badge");
      await page.waitForSelector("#watching-popover", {
        state: "detached",
        timeout: 8_000,
      });
    }
    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", {
      state: "visible",
      timeout: 8_000,
    });
    const text = await page.$eval(
      "#watching-popover",
      (el) => el.textContent ?? "",
    );
    expect(text).not.toContain("pi-status");
    expect(text).not.toContain(STATUS_TEXT);
    // pi-quiet survives — only the dead writer's row disappeared.
    expect(text).toContain("pi-quiet");
    for (const socket of live) await socket.close();
    live = [];
  }, 30_000);
});
