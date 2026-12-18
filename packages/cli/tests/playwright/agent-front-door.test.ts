/**
 * P2-1 — the chat DEFAULTS to the board's front door (no picker).
 *
 * The pieces are unit-tested one by one (`resolveFrontDoor`, `useFrontDoorAgent`,
 * the header's chip-vs-badge switch). What only a browser can prove is the
 * DEFAULT a human actually experiences: opening the chat does not ask WHO —
 * the board already decided — and a board that never decided does not get to
 * invent one.
 *
 * Three hermetic boards, one browser, the same click:
 *
 *   1. an ORCHESTRATOR row (+ a live socket) → one chip, the chat opens on that
 *      agent, exactly one `POST …/chats` naming it, and NO picker in the path;
 *   2. only the `frontAgent` SEED (an empty registry) → the same, on the seed;
 *   3. NEITHER → no chip at all, NO chat request: the board never opens a chat by
 *      itself and never guesses a target. The roster is one click away in the
 *      TEAM panel — that is the entry point now, and it is the one board 3
 *      asserts on (the header's Watching badge it used to open was deleted,
 *      ticket g0m65q4f79wpmvoj9dbooyte), so "nobody was invented" and "no chat
 *      opened" are observed against the surface that replaced it.
 *
 * ADR-0008 item 5 — "the front door is a decision, not an inference" — is the
 * rule under test. The forbidden implementation is "first live agent wins":
 * board 3 is where that would show up as a chat opening on somebody.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { createTask } from "../../src/core/tasks.js";
import { attachLiveAgent, type LiveAgent } from "./live-agent.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const PORT_ORCHESTRATOR = 4161;
const PORT_SEED = 4162;
const PORT_NONE = 4163;

/** The chip the header renders for a decided front door. */
const CHIP = "[data-front-door]";
/**
 * The badge the header used to render when the board had not decided. It is
 * DELETED (ticket g0m65q4f79wpmvoj9dbooyte) — kept as a selector so these cases
 * keep failing if a second roster ever creeps back into the header.
 */
const WATCHING = "#watching-badge";
/** The header button that opens the roster now (the Team panel). */
const TEAM = "#btn-team-panel";
/** The 1-1 chat panel the click opens. */
const PANEL = "#agent-stream-panel";

/** Anything that lets a human PICK an agent before chatting, in the header. */
const PICKERS =
  'header select, header [role="listbox"], header [role="combobox"]';

interface Board {
  dir: string;
  instance: ServeInstance;
  url: string;
}

describe("P2-1 · the chat defaults to the board's front door", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let orchestrator: Board;
  let seeded: Board;
  let undecided: Board;
  const live: LiveAgent[] = [];
  const pageErrors: string[] = [];

  const boot = async (port: number, seed?: (dir: string) => void): Promise<Board> => {
    const dir = mkdtempSync(join(tmpdir(), "front-door-pw-"));
    // One task so every board is a rendered board, not a special empty case.
    createTask(dir, {
      title: "Boarded task",
      description: "seeded by agent-front-door.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    seed?.(dir);
    const instance = await serve(undefined, { port, open: false, projectDir: dir });
    return { dir, instance, url: `http://localhost:${port}/` };
  };

  beforeAll(async () => {
    // 1. The DECISION: an orchestrator row.
    orchestrator = await boot(PORT_ORCHESTRATOR, (dir) => {
      addAgent(dir, { name: "Ada", role: "orchestrator" });
    });
    // 2. The SEED: an empty registry that names a front door.
    seeded = await boot(PORT_SEED, (dir) => {
      writeConfig(dir, { ...readConfig(dir), frontAgent: "Bo" });
    });
    // 3. Nothing decided — nobody is the front door.
    undecided = await boot(PORT_NONE);

    // A real agent socket, so the chip's click has somewhere to land (an
    // offline front door is a refusal, which board 2 covers on purpose).
    live.push(await attachLiveAgent(PORT_ORCHESTRATOR, "Ada"));

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    guard = guardContext(context, {
      // Board 2's seed names an agent that has no session yet: the board
      // answers its chat POST 404 and the app renders the refusal beside the
      // board. That is the HONEST outcome under test, not a page fault.
      allowedFailedRequests: {
        seededChatRefusal: {
          status: 404,
          urlPattern: /\/api\/stream\/agents\/Bo\/chats$/,
          reason:
            "a seed-only front door has no session; the 404 is the refusal the spec asserts",
        },
      },
    });
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(pageErrors, `uncaught page errors: ${pageErrors.join("; ")}`).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    for (const agent of live) await agent.close();
    await Promise.all([
      orchestrator?.instance.close(),
      seeded?.instance.close(),
      undecided?.instance.close(),
    ]);
    for (const board of [orchestrator, seeded, undecided]) {
      if (board !== undefined) rmSync(board.dir, { recursive: true, force: true });
    }
  });

  /** A page on one board, with every chat POST it makes recorded. */
  const open = async (board: Board): Promise<{ page: Page; posts: string[] }> => {
    const page = await context.newPage();
    const posts: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/chats")) {
        posts.push(request.url());
      }
    });
    const registryRead = page.waitForResponse(
      (response) => response.url().includes("/api/v0/agents"),
      { timeout: 20_000 },
    );
    await page.goto(board.url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".kb-header-actions", { timeout: 20_000 });
    // The front door is READ, not rendered from a guess: waiting for the read
    // makes "no chip" an observation about the board, not about a slow paint.
    await registryRead;
    await page.waitForTimeout(300);
    return { page, posts };
  };

  it("a board with an orchestrator opens the chat on IT — no picker", async () => {
    const { page, posts } = await open(orchestrator);
    try {
      const chip = page.locator(CHIP);
      await chip.waitFor({ timeout: 10_000 });
      expect(await chip.count()).toBe(1);
      expect((await chip.innerText()).trim()).toBe("Ada");
      expect(await chip.getAttribute("aria-label")).toContain("Open chat with Ada");
      // Two "who is my agent" affordances in one header is the ambiguity this
      // feature removes, so the picker-shaped badge is GONE.
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator(PICKERS).count()).toBe(0);

      // The persistent intercom launcher (ticket vu3fc89swv7ms0h52xf62hwk):
      // always visible on a board with a front door, bottom-right.
      const intercom = page.locator("[data-agent-intercom]");
      await intercom.waitFor({ timeout: 10_000 });
      expect(await intercom.innerText()).toContain("Ada");
      expect(await intercom.getAttribute("aria-label")).toContain("Ada");

      await chip.click();
      await page.waitForSelector(PANEL, { timeout: 15_000 });
      expect(await page.locator(PANEL).getAttribute("aria-label")).toBe("Chat with Ada");
      expect(posts).toEqual([`http://localhost:${PORT_ORCHESTRATOR}/api/stream/agents/Ada/chats`]);
      // The dock itself is the open chat — the launcher steps aside.
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it("a board with only the seed opens the chat on the SEED — no picker", async () => {
    const { page, posts } = await open(seeded);
    try {
      const chip = page.locator(CHIP);
      await chip.waitFor({ timeout: 10_000 });
      expect(await chip.count()).toBe(1);
      expect((await chip.innerText()).trim()).toBe("Bo");
      // A seed has no ROW behind it, so nothing observed its presence: the
      // chip says so instead of claiming offline (or online).
      expect(await chip.getAttribute("aria-label")).toContain("presence unknown");
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator(PICKERS).count()).toBe(0);

      await chip.click();
      // The seed has no session: the chat is refused BY NAME — the refusal is
      // shown beside the board and the target is NOT re-picked at whoever
      // happens to be streaming instead.
      await page.locator("#agent-stream-refusal").waitFor({ timeout: 15_000 });
      expect(posts).toEqual([`http://localhost:${PORT_SEED}/api/stream/agents/Bo/chats`]);
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it("a board that decided NOTHING keeps no header agent, opens no chat, and invents no agent", async () => {
    const { page, posts } = await open(undecided);
    try {
      // The board READ its registry (open() waits for that response), so "no
      // chip" is an observation about the board, not about a slow paint.
      expect(await page.locator(CHIP).count()).toBe(0);
      expect(await page.locator(WATCHING).count()).toBe(0);
      // No front door ⇒ no intercom launcher either (never invent an agent).
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);

      // The roster is still one click away — the TEAM button, which exists on
      // every board and cannot be mistaken for "the agent that owns this board".
      const team = page.locator(TEAM);
      await team.waitFor({ timeout: 10_000 });
      expect((await team.innerText()).trim()).toBe("Team 0");
      await team.click();
      const panel = page.locator("#team-panel");
      await panel.waitFor({ timeout: 10_000 });
      // An EMPTY roster, named as empty — not a placeholder agent.
      expect(await panel.innerText()).toContain("No agents yet");
      expect(await page.locator("[aria-label^=\"Chat with \"]").count()).toBe(0);

      // The chat is opened by an explicit human click, never by the board
      // deciding for itself; with no decision there is nothing to open.
      expect(posts).toEqual([]);
      expect(await page.locator(PANEL).count()).toBe(0);
      guard.assertNoErrors();
    } finally {
      await page.close();
    }
  }, 60_000);
});
