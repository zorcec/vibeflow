/**
 * One name, one live socket — feature agents-team.second-live-socket-refused.
 *
 * A second machine attaching under a name that is already live is refused with
 * AGENT_ALREADY_LIVE (naming who holds it), never silently taking over; a chat
 * opened from the board lands on the FIRST socket; and the name becomes
 * attachable again once the first socket goes away.
 *
 * Hermetic: scratch project, ephemeral board port, real WebSocket clients and a
 * real browser click on the Team panel's chat button.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { WebSocket } from "ws";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const AGENT_PATH = "/api/stream/agent";
const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

interface Sink {
  socket: WebSocket;
  frames: Array<Record<string, unknown>>;
  next<T>(
    predicate: (msg: Record<string, unknown>) => T | null,
    timeoutMs?: number,
  ): Promise<T>;
  closed(): Promise<void>;
  hello(body: Record<string, unknown>): void;
  close(): void;
}

function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, unknown>) => unknown;
    resolve: (value: unknown) => void;
    timer: NodeJS.Timeout;
  }> = [];
  let markClosed: () => void = () => {};
  const closed = new Promise<void>((done) => {
    markClosed = done;
  });
  socket.on("message", (raw) => {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    frames.push(body);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i]!;
      const hit = waiter.predicate(body);
      if (hit === null || hit === undefined) continue;
      clearTimeout(waiter.timer);
      waiters.splice(i, 1);
      waiter.resolve(hit);
    }
  });
  socket.on("close", () => markClosed());

  return new Promise((resolve, reject) => {
    socket.once("open", () =>
      resolve({
        socket,
        frames,
        closed: () => closed,
        hello: (body) => socket.send(JSON.stringify({ t: "hello", v: 1, ...body })),
        close: () => {
          try {
            socket.close();
          } catch {
            /* already gone */
          }
        },
        next<T2>(
          predicate: (msg: Record<string, unknown>) => T2 | null,
          timeoutMs = 6000,
        ): Promise<T2> {
          for (const body of frames) {
            const hit = predicate(body);
            if (hit !== null && hit !== undefined) return Promise.resolve(hit);
          }
          return new Promise<T2>((res, rej) => {
            const timer = setTimeout(() => {
              const index = waiters.findIndex((w) => w.timer === timer);
              if (index !== -1) waiters.splice(index, 1);
              rej(
                new Error(`timed out waiting for a frame; saw ${JSON.stringify(frames)}`),
              );
            }, timeoutMs);
            waiters.push({
              predicate: predicate as (msg: Record<string, unknown>) => unknown,
              resolve: res as (value: unknown) => void,
              timer,
            });
          });
        },
      }),
    );
    socket.once("error", reject);
  });
}

describe("a second live socket under the same name is refused", () => {
  let tempDir: string;
  let instance: BootedBoard;
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  const sockets: Sink[] = [];
  const pageErrors: string[] = [];

  const base = (): string => `http://localhost:${instance.port}`;
  const wsUrl = (): string => `ws://localhost:${instance.port}${AGENT_PATH}`;

  async function attach(body: Record<string, unknown> = {}): Promise<Sink> {
    const sink = await connect(wsUrl());
    sockets.push(sink);
    sink.hello({
      token: "tok-agent",
      agent: "Ada",
      harness: "pi",
      pid: 4242,
      capabilities: ["stream", "input"],
      ...body,
    });
    return sink;
  }

  async function waitOffline(name: string): Promise<void> {
    const deadline = Date.now() + 6000;
    for (;;) {
      const res = await fetch(`${base()}/api/v0/agents`);
      const body = (await res.json()) as {
        agents: Array<{ name: string; live: boolean }>;
      };
      const row = body.agents.find((agent) => agent.name === name);
      if (row === undefined || row.live === false) return;
      if (Date.now() > deadline) throw new Error(`${name} never went offline`);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "second-live-socket-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by second-live-socket-refused.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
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
    for (const sink of sockets.splice(0)) sink.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[agents-team.second-live-socket-refused] refuses the loser, routes the chat click to the winner, and frees the name on disconnect", async () => {
    // Winner attaches first.
    const first = await attach();
    const registered = await first.next((m) => (m.t === "registered" ? m : null));
    expect(typeof registered.agentId).toBe("string");

    // Loser attaches under the same name from another pid: refused by name.
    const second = await attach({ pid: 9999 });
    const refusal = await second.next((m) => (m.t === "error" ? m : null));
    expect(refusal.code).toBe("AGENT_ALREADY_LIVE");
    expect(String(refusal.message)).toContain('"Ada"');
    expect(String(refusal.message)).toContain("pid 4242");
    expect(String(refusal.message)).not.toContain("Is the board running");
    await second.closed();

    // A chat click on the board opens on the FIRST socket, and a typed line
    // reaches only the winner.
    const page: Page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      await page.goto(`${base()}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      await page.click('[aria-label="Chat with Ada"]');
      await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
      const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
      expect(chatId).toMatch(/^chat_/);
      const open = await first.next((m) => (m.t === "open" ? m : null));
      expect(open.chatId).toBe(chatId);

      await page.fill("#agent-stream-input", "a line the loser must never see");
      await page.click('#agent-stream-panel button[type="submit"]');
      const delivered = await first.next((m) =>
        m.t === "input" && m.text === "a line the loser must never see" ? m : null,
      );
      expect(delivered.text).toBe("a line the loser must never see");
      // The refused socket was told nothing but the refusal: no open, no input.
      expect(second.frames.filter((m) => m.t === "open" || m.t === "input")).toEqual([]);
    } finally {
      await page.close();
    }

    // Close the winner: the name is free, so the same name attaches again.
    first.close();
    await waitOffline("Ada");
    const replacement = await attach({ pid: 7777 });
    const again = await replacement.next((m) => (m.t === "registered" ? m : null));
    expect(typeof again.agentId).toBe("string");
    const res = await fetch(`${base()}/api/v0/agents`);
    const body = (await res.json()) as { agents: Array<{ name: string }> };
    expect(body.agents.filter((agent) => agent.name === "Ada")).toHaveLength(1);
  }, 60_000);
});
