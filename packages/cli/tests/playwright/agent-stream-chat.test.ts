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
  const agentMessages: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "stream-chat-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agent-stream-chat.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    // The chat target is a BOARD AGENT, not a feed follower: the Team panel is
    // the roster now, so what a human can click must be a registry row. This is
    // the same row `vibeflow agents chat --name ...` registers before attaching.
    addAgent(tempDir, { name: AGENT, role: "worker" });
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

  it("opens a fresh session, streams, carries typing, and ends on close", async () => {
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

  it("a dead agent says it is offline, and clicking it is refused by name instead of opening an empty chat", async () => {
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
    const row = page.locator(`${TEAM_PANEL} li`, { hasText: AGENT });
    await row.waitFor({ timeout: 10_000 });
    expect(await row.innerText()).toContain("offline");

    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-refusal", { timeout: 15_000 });
    // The board's own words ("no such streaming agent" / "that agent is not
    // connected"), never an empty panel pretending a session exists.
    expect((await page.innerText("#agent-stream-refusal")).trim().length).toBeGreaterThan(0);

    // No panel is opened behind the owner's back either.
    expect(await page.$("#agent-stream-panel")).toBeNull();
  }, 60_000);
});
