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
 *   1. a CONNECTED ORCHESTRATOR row (+ a live socket) → one chat badge, the chat
 *      opens on that agent, exactly one `POST …/chats` naming it, and NO picker
 *      in the path;
 *   2. only the `frontAgent` SEED (an empty registry, nothing connected) → NO
 *      chat badge at all. Owner decision 2026-12-19 (ticket
 *      zbkc70peszl0dmts6ur0htwo): the chat badge is shown only while the
 *      orchestrator is connected, without the dot — a seed has no presence, so
 *      nothing is rendered and nothing is invented;
 *   3. NEITHER → no badge at all, NO chat request: the board never opens a chat
 *      by itself and never guesses a target. The roster is one click away in the
 *      TEAM panel — that is the entry point now, and it is the one boards 2 and 3
 *      assert on (the header's Watching badge it used to open was deleted,
 *      ticket g0m65q4f79wpmvoj9dbooyte), so "nobody was invented" and "no chat
 *      opened" are observed against the surface that replaced it.
 *
 * ADR-0008 item 5 — "the front door is a decision, not an inference" — is the
 * rule under test. The forbidden implementation is "first live agent wins":
 * boards 2 and 3 are where that would show up as a chat opening on somebody.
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

/** The chat badge the header renders for a CONNECTED front door. */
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
    // 2. The SEED: an empty registry that names a front door.
    seeded = await boot(PORT_SEED, (dir) => {
      writeConfig(dir, { ...readConfig(dir), frontAgent: "Bo" });
    });
    // 3. Nothing decided — nobody is the front door.
    undecided = await boot(PORT_NONE);
    // 1. The DECISION: an orchestrator row + a real agent socket, so the chat
    // badge shows (owner decision 2026-12-19: connected only) and its click has
    // somewhere to land. Booted LAST because the local server keeps ONE
    // process-wide stream store for presence (`stream-socket.ts` `activeStore`);
    // three simultaneous servers in one test process would otherwise make this
    // board read the last-booted board's roster and report Ada offline.
    orchestrator = await boot(PORT_ORCHESTRATOR, (dir) => {
      addAgent(dir, { name: "Ada", role: "orchestrator" });
    });
    live.push(await attachLiveAgent(PORT_ORCHESTRATOR, "Ada"));

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    guard = guardContext(context);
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

  it("[agents-team.front-door-opens-owner-chat] a board with an orchestrator opens the chat on IT — no picker", async () => {
    const { page, posts } = await open(orchestrator);
    try {
      const chip = page.locator(CHIP);
      await chip.waitFor({ timeout: 10_000 });
      expect(await chip.count()).toBe(1);
      expect((await chip.innerText()).trim()).toBe("Ada");
      expect(await chip.getAttribute("aria-label")).toContain("Open chat with Ada");
      // The chat badge has NO presence dot (owner: "without the dot"): the only
      // glyph in it is the chat icon.
      expect(await chip.locator("svg").count()).toBe(1);
      // Two "who is my agent" affordances in one header is the ambiguity this
      // feature removes, so the picker-shaped badge is GONE.
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator(PICKERS).count()).toBe(0);

      // The duplicate floating launcher is GONE (owner decision 2026-12-19,
      // ticket h3zraah6444o9ff6z3lriujw): the header chat badge is the single
      // front-door chat entry, so no bottom-right intercom exists at all.
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
      expect(await page.locator("#agent-intercom").count()).toBe(0);

      await chip.click();
      await page.waitForSelector(PANEL, { timeout: 15_000 });
      expect(await page.locator(PANEL).getAttribute("aria-label")).toBe("Chat with Ada");
      expect(posts).toEqual([`http://localhost:${PORT_ORCHESTRATOR}/api/stream/agents/Ada/chats`]);
      // Still the only chat entry while the chat is docked.
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  it("[agents-team.per-agent-model] the Team panel shows an agent's model and sets and clears it", async () => {
    const { page } = await open(orchestrator);
    try {
      await page.click(TEAM);
      const panel = page.locator("#team-panel");
      await panel.waitFor({ state: "visible", timeout: 10_000 });
      const row = panel.locator('li[data-agent-row="Ada"]');
      const chip = (label: string) =>
        row.getByRole("button", { name: `Model for Ada: ${label}`, exact: true });

      // A row with no override says `default` (the harness default), never blank.
      await chip("default").waitFor({ state: "visible", timeout: 10_000 });
      await chip("default").click();

      const input = row.locator('input[aria-label="Model for Ada"]');
      await input.fill("opencode-go/mimo-v2.6-flash");
      await row.getByRole("button", { name: "Set model for Ada", exact: true }).click();

      // The board persisted it at settings.model and the row re-reads the model.
      await chip("opencode-go/mimo-v2.6-flash").waitFor({ state: "visible", timeout: 10_000 });
      const afterSet = (await (
        await page.request.get(`http://localhost:${PORT_ORCHESTRATOR}/api/v0/agents`)
      ).json()) as { agents?: Array<{ name?: string; model?: string | null }> };
      expect(afterSet.agents?.find((a) => a.name === "Ada")?.model).toBe(
        "opencode-go/mimo-v2.6-flash",
      );

      // Clear sends null: back to the harness default, never an empty string.
      await chip("opencode-go/mimo-v2.6-flash").click();
      await row.getByRole("button", { name: "Clear model for Ada", exact: true }).click();
      await chip("default").waitFor({ state: "visible", timeout: 10_000 });
      const afterClear = (await (
        await page.request.get(`http://localhost:${PORT_ORCHESTRATOR}/api/v0/agents`)
      ).json()) as { agents?: Array<{ name?: string; model?: string | null }> };
      expect(afterClear.agents?.find((a) => a.name === "Ada")?.model).toBeNull();
    } finally {
      await page.close();
    }
  }, 60_000);

  it("[agents-team.front-door-opens-seed-chat] an unconnected seed shows no chat badge, and clicking nothing invents no chat", async () => {
    const { page, posts } = await open(seeded);
    try {
      // A seed has NO ROW behind it, so nothing observed its presence — it is
      // not connected, and the chat badge is shown only while the orchestrator
      // is connected (owner decision 2026-12-19, ticket zbkc70peszl0dmts6ur0htwo).
      expect(await page.locator(CHIP).count()).toBe(0);
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator(PICKERS).count()).toBe(0);
      expect(posts).toEqual([]);
      expect(await page.locator(PANEL).count()).toBe(0);

      // The roster is still one click away, and it does not pretend Bo is a row.
      const team = page.locator(TEAM);
      await team.waitFor({ timeout: 10_000 });
      await team.click();
      const panel = page.locator("#team-panel");
      await panel.waitFor({ timeout: 10_000 });
      expect(await panel.innerText()).toContain("No agents yet");
    } finally {
      await page.close();
    }
  }, 60_000);

  it("[agents-team.no-owner-chip-when-undecided] a board that decided NOTHING keeps no header agent, opens no chat, and invents no agent", async () => {
    const { page, posts } = await open(undecided);
    try {
      // The board READ its registry (open() waits for that response), so "no
      // chip" is an observation about the board, not about a slow paint.
      expect(await page.locator(CHIP).count()).toBe(0);
      expect(await page.locator(WATCHING).count()).toBe(0);
      // The duplicate bottom-right launcher is removed for every board
      // (ticket h3zraah6444o9ff6z3lriujw) — nothing to invent an agent for.
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
      expect(await page.locator("#agent-intercom").count()).toBe(0);

      // The roster is still one click away — the TEAM button, which exists on
      // every board and cannot be mistaken for "the agent that owns this board".
      const team = page.locator(TEAM);
      await team.waitFor({ timeout: 10_000 });
      expect((await team.innerText()).trim()).toBe("Team 0");
      await team.click();
      const panel = page.locator("#team-panel");
      await panel.waitFor({ timeout: 10_000 });
      // The panel paints its loading line ("Reading the board…") while the
      // agents fetch is in flight; under a parallel suite that line can be on
      // screen the instant the panel is visible. Wait for the roster to
      // settle before reading it — the assertion below is unchanged.
      await panel.getByText("No agents yet").waitFor({ state: "visible", timeout: 10_000 });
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
