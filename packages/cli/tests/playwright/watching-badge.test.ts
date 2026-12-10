/**
 * Watching badge in a real browser (tickets ifhh7q2, lf6ekg9l).
 *
 * The badge had a live regression that nothing at the browser level caught: it
 * polled `/api/notifications/subscribers` every 10 s forever, breaking the
 * board's idle contract (`stage-board-idle.spec.ts` asserts ZERO requests over
 * 30 s of idling) — the deploy gate found it, not a test. Unit coverage pinned
 * the component's decision to poll; this spec pins the decision from the only
 * place that can prove it: the network.
 *
 * Three properties, in the order they matter:
 *   1. an IDLE badge asks nothing (the regression);
 *   2. opening the popover asks, and names the followers with their activity —
 *      the promise of the feature;
 *   3. closing it stops asking again, so a forgotten popover cannot quietly
 *      reintroduce the polling the idle pin forbids.
 *
 * Hermetic: seeds a scratch project, serves it on its own port, seeds the
 * subscriber registry through the real local API, kills everything afterwards.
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

const PORT = 3963;
const BASE = `http://localhost:${PORT}`;
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";

describe("watching badge polls only while it is being looked at", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  /** Every subscribers request the page made, in order. */
  const hits: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "watching-badge-pw-"));
    // A board with something in it: an empty board can short-circuit the
    // header, and then this spec would pass without testing anything.
    for (const title of ["First task", "Second task", "Third task"]) {
      createTask(tempDir, {
        title,
        description: "seeded by watching-badge.test.ts",
        selector: "/",
        type: "Task",
        status: "todo",
      });
    }

    instance = await serve(undefined, {
      port: PORT,
      open: false,
      projectDir: tempDir,
    });

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context);
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === SUBSCRIBERS_PATH) hits.push(req.url());
    });

    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** Register a follower exactly as `notifications --follow` does. */
  async function registerFollower(
    subscriberId: string,
    agent: string,
    activity?: { taskId: string; type: string; at: number },
  ): Promise<void> {
    const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subscriberId,
        agent,
        user: "local",
        ...(activity ? { activity } : {}),
      }),
    });
    expect(res.status).toBe(200);
  }

  it("an idle badge makes NO request for 12 s (the regression that broke idle)", async () => {
    // The badge exists and paints from its first read.
    await page.waitForSelector("#watching-badge", { timeout: 10_000 });
    const baseline = hits.length;
    expect(baseline, "the badge should paint from exactly one initial read").toBeLessThanOrEqual(1);

    // Longer than the 10 s interval it used to run on: if polling came back,
    // at least one request lands in this window.
    const start = Date.now();
    await page.waitForTimeout(12_000);
    expect(
      hits.length - baseline,
      `an unopened badge must not poll (${hits.length - baseline} request(s) in ${Date.now() - start} ms)`,
    ).toBe(0);
  }, 40_000);

  it("opening the popover names the followers and their last delivered event", async () => {
    const deliveredAt = Date.now() - 4_000;
    await registerFollower("sub_pw_alpha", "pi-alpha", {
      taskId: "task-alpha",
      type: "task.comment",
      at: deliveredAt,
    });
    await registerFollower("sub_pw_beta", "pi-beta");
    // Both must be CHATTABLE to be listed (ticket jrpnca2zez2vlvo4be4xcyyyz):
    // the popover offers agents the board can reach, so attach sockets.
    const live: LiveAgent[] = [
      await attachLiveAgent(PORT, "pi-alpha"),
      await attachLiveAgent(PORT, "pi-beta"),
    ];

    const before = hits.length;
    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", { state: "visible", timeout: 8_000 });

    // Opening must ASK — a cached snapshot from page load would go stale and
    // the whole feature would be a lie about what is happening now.
    expect(hits.length).toBeGreaterThan(before);

    const text = await page.$eval("#watching-popover", (el) => (el.textContent ?? "").trim());
    expect(text).toContain("Watching this board");
    expect(text).toContain("pi-alpha");
    expect(text).toContain("pi-beta");
    // The activity line: what it last DELIVERED, and the honest "idle" for a
    // follower that has delivered nothing yet.
    expect(text).toContain("task.comment");
    // A follower that has delivered nothing yet says "listening". A delivery
    // that has aged past the window prints NOTHING (owner, 2026-12-06: the
    // inferred "idle, watching" label is gone — absence of evidence is not a
    // status), so the popover must never contain that phrase.
    expect(text.toLowerCase()).toContain("listening");
    expect(text.toLowerCase()).not.toContain("idle");
    // A follower's agent name is the label, its account the tooltip.
    const title = await page.$eval(
      "#watching-popover span[title]",
      (el) => el.getAttribute("title") ?? "",
    );
    expect(title).toContain("pi-alpha");
    for (const socket of live) await socket.close();
  }, 40_000);

  it("a follower that has delivered nothing for a long time reads as nothing — never an invented idle status", async () => {
    // The honesty claim of the whole feature: the row says what the follower
    // last DELIVERED. Once that is old the row stops printing an age (a stale
    // "47 min ago" is noise) — and, by owner decision, it does NOT invent
    // "idle, watching" either: a heartbeat with no delivery is absence of
    // evidence, not proof of idleness.
    await registerFollower("sub_pw_stale", "pi-stale", {
      taskId: "task-stale",
      type: "task.comment",
      at: Date.now() - 47 * 60 * 1000,
    });

    // A listed row is a reachable agent — attach the socket the board needs.
    const staleLive = await attachLiveAgent(PORT, "pi-stale");
    // Close-then-open, so the read happens AFTER the follower was registered.
    // Leaving an already-open popover alone would show the snapshot from
    // before this test and prove nothing.
    if ((await page.$("#watching-popover")) !== null) {
      await page.keyboard.press("Escape");
      await page.waitForSelector("#watching-popover", { state: "detached", timeout: 8_000 });
    }
    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", { state: "visible", timeout: 8_000 });
    const row = await page.$eval("#watching-popover", (el) => (el.textContent ?? "").trim());
    expect(row).toContain("pi-stale");
    // Neither the invented status nor a stale age is printed for that row.
    expect(row.toLowerCase()).not.toContain("idle");
    expect(row).not.toContain("47 min");
    expect(row).not.toContain("47m");
    // The row still carries what it last delivered: that part is a fact.
    expect(row.toLowerCase()).toContain("task.comment");
    await staleLive.close();
  }, 40_000);

  it("closing the popover stops the polling again", async () => {
    await page.keyboard.press("Escape");
    await page.waitForSelector("#watching-popover", { state: "detached", timeout: 8_000 });
    const afterClose = hits.length;
    await page.waitForTimeout(12_000);
    expect(
      hits.length - afterClose,
      "a closed popover must not keep polling — the idle pin depends on it",
    ).toBe(0);
  }, 40_000);
});
