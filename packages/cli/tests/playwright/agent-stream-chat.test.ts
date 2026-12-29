/**
 * Click-to-chat in a real browser (child 6 of the streaming-chat feature).
 *
 * The panel and the socket are unit-tested; what only a browser can prove is
 * the promise the owner asked for: a human clicks an AGENT (never a task) on a
 * real board, a fresh session starts, the agent's output appears as it happens,
 * typing reaches that session, and closing the panel ends it.
 *
 * THE ENTRY POINT IS THE TEAM PANEL now. These cases used to drive the deleted
 * Watching badge's popover (ticket g0m65q4f79wpmvoj9dbooyte); the roster is the
 * Team panel, so a chat target is what the panel lists: an AGENT ROW on the
 * board (`/api/v0/agents`) with a live socket behind it — exactly the state
 * `vibeflow agents chat` produces. A feed follower with no registry row is no
 * longer a chat target anywhere in the UI, which is the one behaviour that went
 * with the badge.
 *
 * Hermetic: scratch project, its own port, a registry row seeded through the
 * real local writer, and a real agent socket registered over `ws` — no model, no
 * pi process (the adapter's own e2e covers that leg).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { guardContext, type ErrorGuard } from "./error-guard";

let PORT = 0;
let BASE = "";
const AGENT = "pi-pw-stream";
/** A second live agent (the board's worker) for the switch-chat case. */
const AGENT2 = "pw-worker-stream";
/** The header button that opens the roster — the entry point these cases use. */
const TEAM = "#btn-team-panel";
const TEAM_PANEL = "#team-panel";

describe("click an agent → live chat", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let guard: ErrorGuard;
  let agent: WebSocket;
  let agent2: WebSocket;
  let taskId = "";
  const agentMessages: Array<Record<string, unknown>> = [];
  const agent2Messages: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "stream-chat-pw-"));
    taskId = createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agent-stream-chat.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    // The chat target is a BOARD AGENT, not a feed follower: the Team panel is
    // the roster now, so what a human can click must be a registry row. This is
    // the same row `vibeflow agents chat --name ...` registers before attaching.
    // AGENT is the orchestrator (the board's front door); AGENT2 is the worker —
    // one orchestrator + one worker fills the local team (ADR-0009).
    addAgent(tempDir, { name: AGENT, role: "orchestrator" });
    addAgent(tempDir, { name: AGENT2, role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    PORT = instance.port;
    BASE = `http://localhost:${PORT}`;

    // The agent attaches exactly as the adapter does: token in `hello`.
    agent = new WebSocket(`ws://localhost:${PORT}/api/stream/agent`);
    agent.on("message", (raw) => agentMessages.push(JSON.parse(String(raw)) as Record<string, unknown>));
    await new Promise((resolve) => agent.once("open", resolve));
    agent.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "pw-token",
        agent: AGENT,
        harness: "pi",
        pid: 4242,
      }),
    );

    agent2 = new WebSocket(`ws://localhost:${PORT}/api/stream/agent`);
    agent2.on("message", (raw) =>
      agent2Messages.push(JSON.parse(String(raw)) as Record<string, unknown>),
    );
    await new Promise((resolve) => agent2.once("open", resolve));
    agent2.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "pw-token",
        agent: AGENT2,
        harness: "pi",
        pid: 4243,
      }),
    );

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context, {
      // The dead-agent row is disabled by design, so no request should fire;
      // this allowance stays as belt-and-braces for the TOCTOU window (a click
      // landing between the stale and fresh roster) — the board answering
      // 404/409 there is still the board's own words, never a test failure.
      allowedFailedRequests: {
        streamRefusal: {
          // 404 (never attached) or 409 (registered, socket gone) — both are the
          // board refusing a click it cannot serve, which is what this pins.
          urlPattern: "/api/stream/agents/",
          reason: "clicking a non-streaming agent is expected to refuse (404/409)",
        },
      },
      allowedConsoleErrors: {
        streamRefusalEcho: {
          pattern: /Failed to load resource: the server responded with a status of (404|409)/,
          reason: "the console echo of the expected stream refusal above",
        },
      },
    });
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    agent?.close();
    agent2?.close();
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** Open the roster and click the chat button of one named agent. */
  async function openRoster(): Promise<void> {
    if ((await page.$(TEAM_PANEL)) === null) await page.click(TEAM);
    await page.waitForSelector(TEAM_PANEL, { state: "visible", timeout: 10_000 });
  }

  it("[agents-team.live-chat-session] opens a fresh session, streams, carries typing, and ends on close", async () => {
    // Dismiss a first-run modal if one appears.
    for (let i = 0; i < 3; i += 1) {
      if ((await page.$('[data-role="dialog-backdrop"]')) === null) break;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }

    await openRoster();
    // The agent's OWN chat button — the deliberate path, never a broadcast and
    // never a task:
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);
    expect(await page.textContent("#agent-stream-state")).toBe("live");

    // The agent was TOLD to open — that frame is what starts the session.
    await expect
      .poll(() => agentMessages.filter((m) => m.t === "open").length, { timeout: 5000 })
      .toBeGreaterThan(0);
    const open = agentMessages.find((m) => m.t === "open");
    expect(open?.chatId).toBe(chatId);

    // The agent's output appears in the panel, in order.
    agent.send(
      JSON.stringify({
        t: "frames",
        chatId,
        frames: [
          { kind: "message", role: "agent", text: "reading the spec" },
          { kind: "tool", role: "agent", tool: { name: "bash", status: "ok" } },
        ],
      }),
    );
    // The agent's output appears in the panel — as ChatPanel bubbles now:
    // a message carries id/role/text/toolCalls, NOT frame attributes, so the
    // intent is asserted on rendered text: the reply appears EXACTLY once
    // (the duplicate-settled-message drop) and the tool card follows.
    await page.waitForFunction(
      () => document.body.innerText.includes("reading the spec"),
      undefined,
      { timeout: 8000 },
    );
    const panelText = await page.innerText("#agent-stream-panel");
    expect(panelText.split("reading the spec").length - 1).toBe(1);
    // Tools arrive as ONE collapsed run (owner, 2026-12-10: "same as thinking
    // … agent text is the only visible thing"), so the browser sees the run's
    // toggle first and the per-call card only after opening it.
    const run = await page.waitForSelector('[data-testid="chat-tool-run"]', { timeout: 8000 });
    // Settled (not the running dots), named, and collapsed by default.
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="chat-tool-run"]')
          ?.getAttribute("data-running") === "false",
      undefined,
      { timeout: 8000 },
    );
    expect(await run.evaluate((el) => el.textContent ?? "")).toContain("bash");
    expect(await page.$('[data-testid="chat-tool-card"]')).toBeNull();
    await page.click('[data-testid="chat-tool-run"] button');
    await page.waitForSelector('[data-testid="chat-tool-card"][data-tool-name="bash"]', {
      timeout: 8000,
    });

    // Typing reaches the agent socket.
    await page.fill("#agent-stream-input", "run the tests");
    await page.click('#agent-stream-panel button[type="submit"]');
    await expect
      .poll(() => agentMessages.find((m) => m.t === "input")?.text, { timeout: 5000 })
      .toBe("run the tests");

    // Closing the panel ends the session and the agent is told why.
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
    await expect
      .poll(
        () => agentMessages.some((m) => m.t === "close" && m.reason === "viewer-gone"),
        { timeout: 5000 },
      )
      .toBe(true);
  }, 60_000);

  it("settles finished tool calls — no lingering running row on parallel calls (ticket p45tsuaq4udb9fhc8wi00ldz)", async () => {
    // AGENT2 has no cached transcript yet, so the tool run is the ONLY one in
    // the dock and its counts are unambiguous.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT2}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);
    const tool = (name: string, callId: string, status: "running" | "ok") => ({
      kind: "tool",
      role: "agent",
      tool: { name, callId, status },
    });

    try {
      // Two parallel ctx_execute calls plus a bash: both frames of each
      // execution are the real pi shape (start `running`, end `ok`) sharing
      // one harness callId.
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            tool("ctx_execute", "call_1", "running"),
            tool("ctx_execute", "call_2", "running"),
            tool("bash", "call_3", "running"),
          ],
        }),
      );
      const run = page.locator('[data-testid="chat-tool-run"]').last();
      await page.waitForFunction(
        () => {
          const runs = document.querySelectorAll('[data-testid="chat-tool-run"]');
          return runs[runs.length - 1]?.getAttribute("data-running") === "true";
        },
        undefined,
        { timeout: 8000 },
      );
      // A genuine in-flight call moves the ONE activity status line — never a
      // second pulse inside the transcript row (ticket m3au6klfo1krjbvpbkqb5bwe).
      expect(await run.locator(".vf-chat-thinking-dot").count()).toBe(0);
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-testid="chat-activity"]');
          return (
            status?.getAttribute("data-state") === "working" &&
            status?.getAttribute("data-moving") === "true" &&
            status?.querySelectorAll(".vf-chat-thinking-dot").length === 3
          );
        },
        undefined,
        { timeout: 8000 },
      );
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(3);

      // The finished ones settle: the run stops pulsing, no row says "running",
      // and each finished call is ONE done card (not a start/end pair per call).
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            tool("ctx_execute", "call_1", "ok"),
            tool("bash", "call_3", "ok"),
            tool("ctx_execute", "call_2", "ok"),
          ],
        }),
      );
      await page.waitForFunction(
        () => {
          const runs = document.querySelectorAll('[data-testid="chat-tool-run"]');
          return runs[runs.length - 1]?.getAttribute("data-running") === "false";
        },
        undefined,
        { timeout: 8000 },
      );
      expect(await run.getAttribute("data-state")).toBe("output");
      // 2 ctx_execute + 1 bash — the doubled count was the bug's visible tell.
      const label = (await run.textContent()) ?? "";
      expect(label).toContain("ctx_execute ×2 · bash");
      expect(label).not.toContain("ctx_execute ×4");
      expect(label).not.toContain("bash ×2");
      await run.locator("button").click();
      const cards = run.locator('[data-testid="chat-tool-card"]');
      await cards.first().waitFor({ timeout: 8000 });
      expect(await cards.count()).toBe(3);
      const cardTexts = await cards.allTextContents();
      expect(cardTexts.every((text) => text.includes("done"))).toBe(true);
      expect(cardTexts.some((text) => text.includes("running"))).toBe(false);
    } finally {
      await page.click('#agent-stream-panel button[aria-label="Close chat"]');
      await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
    }
  }, 60_000);

  it("[agents-team.chat-activity-status] shows ONE activity status tracking the stream with zero layout shift (ticket m3au6klfo1krjbvpbkqb5bwe)", async () => {
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT2}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);
    const inputTop = () =>
      page.evaluate(() => {
        const input = document.querySelector("#agent-stream-input");
        return input instanceof HTMLElement ? input.getBoundingClientRect().top : -1;
      });
    try {
      // Idle: the status slot exists, is empty and still (never fakes a pulse).
      const idleTop = await inputTop();
      expect(idleTop).toBeGreaterThan(0);
      await page.waitForFunction(
        () => document.querySelector('[data-testid="chat-activity"]')?.getAttribute("data-state") === "idle",
        undefined,
        { timeout: 8000 },
      );
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(0);

      // thinking (server status frame) → one subtle indicator with the phase.
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [{ kind: "status", role: "agent", text: "thinking" }],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-testid="chat-activity"]');
          return (
            status?.getAttribute("data-state") === "thinking" &&
            status?.getAttribute("data-moving") === "true" &&
            status?.textContent?.includes("thinking") === true &&
            status?.querySelectorAll(".vf-chat-thinking-dot").length === 3
          );
        },
        undefined,
        { timeout: 8000 },
      );
      // Exactly ONE status/loading affordance: one dot triple in the panel.
      expect(await page.locator('[data-testid="chat-activity"]').count()).toBe(1);
      expect(await page.locator(".vf-chat-thinking").count()).toBe(1);
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(3);
      // Zero layout shift: the composer has not moved a pixel.
      expect(await inputTop()).toBe(idleTop);

      // A running tool frame → the short verb from the tool name, same slot.
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            {
              kind: "tool",
              role: "agent",
              tool: { name: "read", callId: "status_call", status: "running" },
            },
          ],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-testid="chat-activity"]');
          return (
            status?.getAttribute("data-state") === "working" &&
            status?.textContent?.includes("reading file…") === true
          );
        },
        undefined,
        { timeout: 8000 },
      );
      expect(await page.locator(".vf-chat-thinking").count()).toBe(1);
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(3);
      expect(await page.locator('[data-testid="chat-tool-run"] .vf-chat-thinking-dot').count()).toBe(0);
      expect(await inputTop()).toBe(idleTop);

      // Settled → idle again: empty, still, no dots, still no shift.
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            {
              kind: "tool",
              role: "agent",
              tool: { name: "read", callId: "status_call", status: "ok" },
            },
            { kind: "message", role: "agent", text: "done reading" },
          ],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-testid="chat-activity"]');
          return (
            status?.getAttribute("data-state") === "idle" &&
            status?.getAttribute("data-moving") === "false" &&
            status?.textContent?.trim() === ""
          );
        },
        undefined,
        { timeout: 8000 },
      );
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(0);
      expect(await inputTop()).toBe(idleTop);
    } finally {
      await page.click('#agent-stream-panel button[aria-label="Close chat"]');
      await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
    }
  }, 60_000);

  it("docks on the right, never exceeds its board row, and scrolls a long transcript", async () => {
    // OWNER FEEDBACK (ticket vu3fc89swv7ms0h52xf62hwk): a long chat used to
    // grow past the viewport, get clipped with no scrollbar, and sit under the
    // board instead of beside it. This measures the real DOM — the rebuilt
    // bundle is what a browser actually loads.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);

    // A LONG transcript: 50 settled messages dwarf the 900px viewport.
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1} — long enough to wrap`);
    agent.send(
      JSON.stringify({
        t: "frames",
        chatId,
        frames: lines.map((text) => ({ kind: "message", role: "agent", text })),
      }),
    );
    await page.waitForFunction(
      () => document.body.innerText.includes("line 50 — long enough to wrap"),
      undefined,
      { timeout: 10_000 },
    );

    const measured = await page.evaluate(() => {
      const panel = document.querySelector("#agent-stream-panel");
      const list = panel?.querySelector(".vf-chat-list");
      if (!(panel instanceof HTMLElement) || !(list instanceof HTMLElement)) {
        return null;
      }
      const row = panel.parentElement;
      const panelRect = panel.getBoundingClientRect();
      const rowRect = row?.getBoundingClientRect();
      const listStyle = getComputedStyle(list);
      const scrollBefore = list.scrollTop;
      list.scrollTop = 0;
      const atTop = list.scrollTop;
      list.scrollTop = 80;
      const afterScroll = list.scrollTop;
      return {
        panel: {
          top: panelRect.top,
          bottom: panelRect.bottom,
          left: panelRect.left,
          right: panelRect.right,
          height: panelRect.height,
        },
        row: rowRect
          ? { top: rowRect.top, bottom: rowRect.bottom, height: rowRect.height }
          : null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        list: {
          clientHeight: list.clientHeight,
          scrollHeight: list.scrollHeight,
          overflowY: listStyle.overflowY,
          scrollBefore,
          atTop,
          afterScroll,
        },
      };
    });
    expect(measured).not.toBeNull();
    if (measured === null) return;

    // 1. Anchored to the RIGHT edge of the viewport, beside the board.
    expect(Math.abs(measured.panel.right - measured.viewport.width)).toBeLessThanOrEqual(1);
    // 2. Its height fits inside the board row and the viewport — never clipped.
    expect(measured.row).not.toBeNull();
    expect(measured.panel.height).toBeLessThanOrEqual((measured.row?.height ?? 0) + 1);
    expect(measured.panel.top).toBeGreaterThanOrEqual(-1);
    expect(measured.panel.bottom).toBeLessThanOrEqual(measured.viewport.height + 1);
    // 3. The transcript actually scrolls: overflow-y auto, real overflow, scrollable.
    expect(measured.list.overflowY).toBe("auto");
    expect(measured.list.scrollHeight).toBeGreaterThan(measured.list.clientHeight + 40);
    expect(measured.list.afterScroll).toBeGreaterThan(0);

    // Leave the board as we found it: close the panel before the next case.
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
  }, 60_000);


  it("keeps the task detail panel to the LEFT of an open chat dock", async () => {
    // OWNER FEEDBACK (ticket vu3fc89swv7ms0h52xf62hwk): clicking a task while a
    // chat was docked open painted the detail panel over the dock — the human
    // saw the chat vanish. The dock stays where it is; the panel sits beside it.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });

    await page.click(`[data-task-id="${taskId}"]`);
    await page.waitForSelector("#detail-panel-container", { timeout: 10_000 });

    const measured = await page.evaluate(() => {
      const dock = document.querySelector("#agent-stream-panel");
      const detail = document.querySelector("#detail-panel-container");
      if (!(dock instanceof HTMLElement) || !(detail instanceof HTMLElement)) {
        return null;
      }
      const dockRect = dock.getBoundingClientRect();
      const detailRect = detail.getBoundingClientRect();
      const detailStyle = getComputedStyle(detail);
      return {
        dock: {
          left: dockRect.left,
          right: dockRect.right,
          width: dockRect.width,
          height: dockRect.height,
        },
        detail: {
          left: detailRect.left,
          right: detailRect.right,
          width: detailRect.width,
          height: detailRect.height,
          display: detailStyle.display,
          visibility: detailStyle.visibility,
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    });
    expect(measured).not.toBeNull();
    if (measured === null) return;

    // The dock still owns the viewport's right edge...
    expect(Math.abs(measured.dock.right - measured.viewport.width)).toBeLessThanOrEqual(1);
    expect(measured.dock.width).toBeGreaterThan(0);
    // ...and the task panel is visibly rendered to its left, never over it.
    expect(measured.detail.display).not.toBe("none");
    expect(measured.detail.visibility).not.toBe("hidden");
    expect(measured.detail.width).toBeGreaterThan(0);
    expect(measured.detail.height).toBeGreaterThan(0);
    expect(measured.detail.right).toBeLessThanOrEqual(measured.dock.left + 0.5);

    // Leave the board as we found it: close the task, then the chat.
    await page.click("#dp-close");
    await page.waitForSelector("#detail-panel-container", { state: "detached", timeout: 5000 });
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
  }, 60_000);

  it("switching to another agent's chat closes the previous chat instead of leaking it", async () => {
    // OWNER FEEDBACK (ticket vu3fc89swv7ms0h52xf62hwk): opening a second
    // agent's chat replaced the state but dropped the first transport without
    // closing it — the old session stayed alive on the board. A chat is a
    // window: switching windows must close the one we left.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const firstChatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(firstChatId).toMatch(/^chat_/);
    await expect
      .poll(
        () => agentMessages.some((m) => m.t === "open" && m.chatId === firstChatId),
        { timeout: 5000 },
      )
      .toBe(true);
    // The duplicate bottom-right intercom was removed (ticket
    // h3zraah6444o9ff6z3lriujw): the header chat badge is the only entry.
    expect(await page.$("#agent-intercom")).toBeNull();

    // Switch to the second agent from the Team panel.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT2}"]`);
    await page.waitForFunction(
      (prev) => {
        const panel = document.querySelector("#agent-stream-panel");
        return panel instanceof HTMLElement && panel.getAttribute("data-chat-id") !== prev;
      },
      firstChatId,
      { timeout: 10_000 },
    );
    const secondChatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(secondChatId).toMatch(/^chat_/);
    expect(secondChatId).not.toBe(firstChatId);
    // The dock now shows the second agent.
    expect(await page.getAttribute("#agent-stream-panel", "aria-label")).toBe(
      `Chat with ${AGENT2}`,
    );
    // The OLD chat got its close: the board told the first agent the session ended.
    await expect
      .poll(
        () =>
          agentMessages.some(
            (m) =>
              m.t === "close" &&
              m.chatId === firstChatId &&
              m.reason === "viewer-gone",
          ),
        { timeout: 5000 },
      )
      .toBe(true);
    // The second agent was told to open its own session.
    await expect
      .poll(
        () => agent2Messages.some((m) => m.t === "open" && m.chatId === secondChatId),
        { timeout: 5000 },
      )
      .toBe(true);
    // Only the new chat is open. The front door (AGENT) stays one click away
    // through the header chat badge — the intercom launcher is gone (ticket
    // h3zraah6444o9ff6z3lriujw), so nothing floats back over the board.
    expect(await page.locator("#agent-stream-panel").count()).toBe(1);
    expect(await page.locator("#agent-intercom").count()).toBe(0);
    await page.waitForSelector("[data-front-door]", { timeout: 5000 });

    // Leave the board as we found it.
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
  }, 60_000);

  it("[agents-team.chat-message-delivery-ticks] shows sent → delivered → read ticks on the user line, with the hover status toolbar, surviving a reload", async () => {
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);
    await expect
      .poll(() => agentMessages.some((m) => m.t === "open" && m.chatId === chatId), {
        timeout: 5000,
      })
      .toBe(true);

    await page.fill("#agent-stream-input", "tick transition check");
    await page.click('#agent-stream-panel button[type="submit"]');
    await expect
      .poll(
        () =>
          agentMessages.find(
            (m) => m.t === "input" && m.text === "tick transition check",
          )?.seq ?? 0,
        { timeout: 5000 },
      )
      .toBeGreaterThan(0);
    const lineSeq = Number(
      agentMessages.find((m) => m.t === "input" && m.text === "tick transition check")?.seq,
    );

    // The live message row — the panel may also hold cached history from
    // earlier cases in this file (sessionStorage), so scope by THIS line.
    const liveRow = page
      .locator(".vf-chat-msg-user")
      .filter({ hasText: "tick transition check" });
    const liveReceipt = liveRow.locator('[data-testid="chat-receipt"]');

    // 1. SENT — the board accepted and stored the line (server-generated tick).
    await liveRow.waitFor({ timeout: 8000 });
    await liveReceipt.and(page.locator('[data-status="sent"]')).waitFor({ timeout: 8000 });
    const sentColor = await liveReceipt
      .locator(".vf-chat-receipt-ticks")
      .evaluate((el) => getComputedStyle(el).color);
    expect(sentColor).not.toBe("");

    // The status word is an ON-HOVER toolbar (owner comment): hidden at rest,
    // visible once the message row is hovered.
    const statusBar = liveRow.locator('[data-testid="chat-receipt-status"]');
    expect(await statusBar.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
    await liveRow.hover();
    await page.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll(".vf-chat-msg-user")];
        const live = rows.find((row) => (row.textContent ?? "").includes("tick transition check"));
        const el = live?.querySelector('[data-testid="chat-receipt-status"]');
        return el !== null && el !== undefined && getComputedStyle(el).opacity === "1";
      },
      undefined,
      { timeout: 5000 },
    );
    expect(await statusBar.innerText()).toBe("Sent");

    // 2. DELIVERED — the harness acks that it took the line.
    agent.send(
      JSON.stringify({ t: "ack", chatId, seq: lineSeq, status: "delivered" }),
    );
    await liveReceipt.and(page.locator('[data-status="delivered"]')).waitFor({ timeout: 8000 });

    // 3. READ — the harness acks it has seen the line; ticks turn accent blue.
    agent.send(JSON.stringify({ t: "ack", chatId, seq: lineSeq, status: "read" }));
    await liveReceipt.and(page.locator('[data-status="read"]')).waitFor({ timeout: 8000 });
    const readState = await liveReceipt.evaluate((receipt) => {
      const ticks = receipt.querySelector(".vf-chat-receipt-ticks");
      const status = receipt.querySelector('[data-testid="chat-receipt-status"]');
      return {
        color: ticks === null ? "" : getComputedStyle(ticks).color,
        label: status?.textContent ?? "",
        aria: receipt.getAttribute("aria-label") ?? "",
      };
    });
    expect(readState.label).toBe("Read");
    expect(readState.aria).toBe("Message status: read");
    // Blue read state differs from the muted sent tick (computed, not a class name).
    expect(readState.color).not.toBe(sentColor);

    // RELOAD: the panel reopens the still-live chat and the server-confirmed
    // read tick is still there (cached transcript + replay, never re-guessed).
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    for (let i = 0; i < 3; i += 1) {
      if ((await page.$('[data-role="dialog-backdrop"]')) === null) break;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    await page
      .locator(".vf-chat-msg-user")
      .filter({ hasText: "tick transition check" })
      .locator('[data-testid="chat-receipt"][data-status="read"]')
      .waitFor({ timeout: 8000 });
    expect(await page.innerText("#agent-stream-panel")).toContain("tick transition check");

    // Leave the board as we found it.
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
  }, 60_000);

  it("the composer's paperclip opens a file chooser and a picked image becomes a preview chip", async () => {
    // Bug q8q8c36: the paperclip was a decorative <span> and clicking it did
    // nothing. The real button opens the hidden image picker, and the chosen
    // file lands in the same preview-chip pipeline the paste path uses.
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });

    const attach = page.locator('#agent-stream-panel button[aria-label="Attach images"]');
    await attach.waitFor({ timeout: 5000 });
    // The decorative span is gone; the control is keyboard-focusable.
    expect(await page.locator("#agent-stream-panel span.vf-chat-clip").count()).toBe(0);
    await attach.focus();
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
    ).toBe("Attach images");

    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 5000 }),
      attach.click(),
    ]);
    expect(chooser.isMultiple()).toBe(true);

    await chooser.setFiles({
      name: "picked.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    const chip = '#agent-stream-panel [data-testid="chat-previews"] .vf-chat-preview img';
    await page.waitForSelector(chip, { timeout: 5000 });
    expect(await page.getAttribute(chip, "alt")).toBe("picked.png");
    // The input value was reset, so the same file can be picked again.
    expect(await page.inputValue('[data-testid="chat-attach-input"]')).toBe("");

    // Leave the composer clean for the later cases.
    await page.click(
      '#agent-stream-panel [data-testid="chat-previews"] button[aria-label="Remove picked.png"]',
    );
    await page.waitForSelector('#agent-stream-panel [data-testid="chat-previews"]', {
      state: "detached",
      timeout: 5000,
    });
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
  }, 60_000);

  it(
    "[agents-team.team-panel-lists-agents-with-state] Team panel lists every agent with working, available or unavailable status",
    async () => {
      const boardStatus = async (name: string): Promise<string | undefined> => {
        const res = await fetch(`${BASE}/api/v0/agents`);
        const body = (await res.json()) as {
          agents?: Array<{ name?: string; status?: string }>;
        };
        return body.agents?.find((row) => row.name === name)?.status;
      };
      const rowFor = (name: string) => page.locator(`${TEAM_PANEL} li[data-agent-row="${name}"]`);
      const rowStatus = async (name: string): Promise<{ state: string | null; label: string }> => {
        const row = rowFor(name);
        await row.waitFor({ timeout: 10_000 });
        return {
          state: await row.locator("[data-agent-status]").getAttribute("data-agent-status"),
          label: await row.locator("[data-agent-status-label]").innerText(),
        };
      };

      // Keep both attached sockets on the same liveness clock the adapter answers.
      agent.send(JSON.stringify({ t: "heartbeat" }));
      agent2.send(JSON.stringify({ t: "heartbeat" }));
      await expect
        .poll(
          async () => ({
            [AGENT]: await boardStatus(AGENT),
            [AGENT2]: await boardStatus(AGENT2),
          }),
          { timeout: 15_000 },
        )
        .toEqual({ [AGENT]: "available", [AGENT2]: "available" });

      await openRoster();
      expect(await rowStatus(AGENT)).toEqual({ state: "available", label: "available" });
      expect(await rowStatus(AGENT2)).toEqual({ state: "available", label: "available" });

      // An active chat turn makes that agent working; a fresh roster read shows it.
      await page.click(`[aria-label="Chat with ${AGENT2}"]`);
      await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
      const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
      expect(chatId).toMatch(/^chat_/);
      agent2.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [{ kind: "message", role: "agent", text: "picking up the task" }],
        }),
      );
      await page.waitForFunction(
        () => document.body.innerText.includes("picking up the task"),
        undefined,
        { timeout: 8_000 },
      );
      await openRoster();
      await expect
        .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
        .toEqual({ state: "working", label: "working" });

      // Closing the turn returns the attached agent to available. The Team
      // panel overlays the right-hand dock, so close it before closing the chat.
      await page.click('#team-panel button[aria-label="Close team panel"]');
      await page.waitForSelector(TEAM_PANEL, { state: "detached", timeout: 5_000 });
      await page.click('#agent-stream-panel button[aria-label="Close chat"]');
      await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5_000 });
      await openRoster();
      await expect
        .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
        .toEqual({ state: "available", label: "available" });

      // Losing the socket leaves the row listed, now unavailable.
      await page.click('#team-panel button[aria-label="Close team panel"]');
      await page.waitForSelector(TEAM_PANEL, { state: "detached", timeout: 5_000 });
      agent2.close();
      await expect.poll(() => boardStatus(AGENT2), { timeout: 15_000 }).toBe("unavailable");
      await openRoster();
      await expect
        .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
        .toEqual({ state: "unavailable", label: "unavailable" });
    },
    60_000,
  );

  it("a dead agent reads unavailable, and clicking it is refused by name instead of opening an empty chat", async () => {
    // Withdraw the agent and wait for the BOARD to see the socket gone —
    // `live` is the socket-backed flag the panel renders, and a fixed sleep
    // raced the server's close processing under the pre-push load.
    agent.close();
    await expect
      .poll(
        async () => {
          const res = await fetch(`${BASE}/api/v0/agents`);
          const body = (await res.json()) as {
            agents?: Array<{ name: string; live?: boolean }>;
          };
          return body.agents?.find((row) => row.name === AGENT)?.live ?? "missing";
        },
        { timeout: 15_000 },
      )
      .toBe(false);

    // Reload, so this case reads a board that KNOWS the socket is gone. The
    // panel's data hook reads on mount and after every act, so a page opened
    // before the socket died keeps its stale "online" dot — reloading is what a
    // human does (or any act, which re-reads) and it is what makes this an
    // assertion about the board rather than about a stale render.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await openRoster();

    // The panel KEEPS the row — agents are board rows, and presence is a dot,
    // not a filter (ADR-0008 item 6). What it must not do is promise a session
    // that no longer exists: the row reads "offline" and the click lands in the
    // board's own refusal, by name.
    // Match the row by its OWN chat button (the name is a substring of the
    // other agent's row, which offers to "replace" it).
    const row = page
      .locator(`${TEAM_PANEL} li`)
      .filter({ has: page.locator(`[aria-label="Chat with ${AGENT}"]`) });
    await row.waitFor({ timeout: 10_000 });
    expect(await row.innerText()).toContain("unavailable");

    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-refusal", { timeout: 15_000 });
    // The board's own words ("no such streaming agent" / "that agent is not
    // connected"), never an empty panel pretending a session exists.
    expect((await page.innerText("#agent-stream-refusal")).trim().length).toBeGreaterThan(0);

    // No panel is opened behind the owner's back either.
    expect(await page.$("#agent-stream-panel")).toBeNull();
  }, 60_000);
});
