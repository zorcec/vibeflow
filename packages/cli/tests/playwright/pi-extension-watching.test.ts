/**
 * The pi extension, driven the way a PERSON drives it (child 1 of "keep going"):
 * a real board, a real `pi` process with the BUILT extension, a fake local model
 * — and a real Chromium opening the session from the TEAM panel.
 *
 * (Until ticket g0m65q4f this opened from the header's Watching badge; the badge
 * is gone and the Team panel is the roster, so the entry point moved with it —
 * and since ticket o7o4oj8sn3djgfr0j3wavbuq the panel has a "Live sessions"
 * section for a socket that never registers a row, which is exactly this case: a
 * pi attach under an ALIAS registers nothing by design.)
 *
 * WHY THIS EXISTS ON TOP OF THE TWO E2E FILES: those prove the API contract
 * (register, click through HTTP, frames, close ≠ kill). Only a browser proves
 * the thing the owner actually asked for: the session APPEARS in the panel, its
 * chat entry is clickable, the chat opens on it, and the text streams into it.
 * Everything below that line was untested when this file was written.
 *
 * No paid provider: the fake model answers every request with a fixed line.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { createTask } from "../../src/core/tasks.js";
import { guardPage, type ErrorGuard } from "./error-guard";
import { PROTO_DIR } from "../../src/pi-extension/real-deps.js";

const PORT = 41_395;
const PROVIDER_PORT = 41_396;
const BASE = `http://localhost:${PORT}`;
const EXTENSION = resolve(__dirname, "../../dist/extensions/vibeflow-pi.js");

interface RosterRow {
  agent?: string;
  streaming?: boolean;
}

describe("pi extension in a browser: the row appears, the row streams", () => {
  let browser: Browser;
  let page: Page;
  let guard: ErrorGuard;
  let root: string;
  let project: string;
  let instance: ServeInstance;
  let provider: Server;
  let pi: ChildProcess;
  let agentName = "pi-unknown";

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pi-ext-pw-"));
    project = join(root, "project");
    const agentDir = join(root, "agent");
    mkdirSync(join(project, PROTO_DIR), { recursive: true });
    mkdirSync(agentDir, { recursive: true });

    // The extension dials the board named in the project's own config.
    writeFileSync(
      join(project, PROTO_DIR, "config.json"),
      JSON.stringify({ port: PORT, stream: { input: "on" } }),
      "utf8",
    );
    writeFileSync(
      join(agentDir, "models.json"),
      JSON.stringify({
        providers: {
          fake: {
            name: "Fake",
            baseUrl: `http://127.0.0.1:${PROVIDER_PORT}/v1`,
            api: "openai-completions",
            apiKey: "fake-key",
            models: [
              {
                id: "fake-1",
                name: "Fake One",
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 8_000,
                maxTokens: 1_000,
              },
            ],
          },
        },
      }),
      "utf8",
    );

    provider = createServer((req, res) => {
      req.resume();
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const text of ["streamed ", "from the fake model"]) {
        res.write(
          `data: ${JSON.stringify({
            id: "c",
            object: "chat.completion.chunk",
            created: 0,
            model: "fake-1",
            choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
          })}\n\n`,
        );
      }
      res.end(
        `data: ${JSON.stringify({
          id: "c",
          object: "chat.completion.chunk",
          created: 0,
          model: "fake-1",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((ready) => provider.listen(PROVIDER_PORT, "127.0.0.1", ready));

    createTask(project, {
      title: "Boarded task",
      description: "seeded by pi-extension-watching.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await serve(undefined, { port: PORT, open: false, projectDir: project });

    // Real pi, real extension, fake model. `tail -f` keeps stdin open the way a
    // terminal does; the prompt file is how this test types into it.
    const prompts = join(root, "prompts.txt");
    writeFileSync(prompts, "", "utf8");
    pi = spawn(
      "bash",
      [
        "-c",
        `tail -f '${prompts}' | pi --mode rpc --no-session -ne -e '${EXTENSION}' --provider fake --model fake-1`,
      ],
      {
        cwd: project,
        env: {
          HOME: root,
          PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
          PI_CODING_AGENT_DIR: agentDir,
          PI_OFFLINE: "1",
          PI_TELEMETRY: "0",
          GIT_CEILING_DIRECTORIES: root,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    writeFileSync(prompts, `${JSON.stringify({ id: "p1", type: "prompt", message: "say hi" })}\n`, "utf8");
    // The agent names ITSELF `pi-<its own pid>`, and pi runs inside the bash
    // wrapper here — so the name is read from the roster rather than computed
    // from the wrapper's pid (that mistake cost one run: the row existed, the
    // test looked for a different name).
    const deadline = Date.now() + 25_000;
    for (;;) {
      const res = await fetch(`${BASE}/api/notifications/subscribers`);
      const body = (await res.json()) as { subscribers?: RosterRow[] };
      const row = (body.subscribers ?? []).find((entry) => entry.agent?.startsWith("pi-"));
      if (row?.agent !== undefined) {
        agentName = row.agent;
        break;
      }
      if (Date.now() > deadline) throw new Error("no pi agent appeared in the roster");
      await new Promise((wait) => setTimeout(wait, 200));
    }

    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // Any console error / page error during the stream fails the test: a panel
    // that renders the right text while throwing in React is not "working".
    guard = guardPage(page);
  }, 90_000);

  afterEach(() => guard?.assertNoErrors());

  afterAll(async () => {
    await browser?.close();
    pi?.kill("SIGKILL");
    provider?.close();
    instance?.close();
    rmSync(root, { recursive: true, force: true });
  });

  // RE-ENABLED (ticket o7o4oj8sn3djgfr0j3wavbuq). It was skipped because the
  // badge was the only place a SESSION could be seen: a pi attach that presents an
  // ALIAS (`pi-1479`) registers NO row by design (`register-attach.ts`: an alias
  // names THIS PROCESS, a name names an agent), so the Team panel — which listed
  // registry ROWS — could not show it. The panel now grows a "Live sessions"
  // section for exactly that socket, which is what this spec drives.
  it(
    "the Team panel lists the pi session, opens its chat, and streams into it",
    async () => {
      await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });

      // The roster is read when the panel OPENS. The badge used to poll while it
      // was being looked at; the panel does not, so waiting for the pi session to
      // register BEFORE opening it is what makes this deterministic instead of a
      // race the old spec won by accident.
      //
      // AND THE POINT OF THE WHOLE TICKET: the session is LIVE in the roster and
      // has NO row. `beforeAll` already waited for the pi name to register as a
      // subscriber; this waits for the SOCKET to be the live one behind that
      // row, and asserts the registry does not list the alias — if a row ever
      // appears, this spec would go on to prove the WRONG thing (a row, not an
      // unregistered session).
      await expect
        .poll(
          async () => {
            const res = await page.request.get(`${BASE}/api/notifications/subscribers`);
            const body = (await res.json().catch(() => ({}))) as {
              subscribers?: Array<{ agent?: string; streaming?: boolean }>;
            };
            const row = (body.subscribers ?? []).find((entry) => entry.agent === agentName);
            return row?.streaming === true;
          },
          { timeout: 30_000 },
        )
        .toBe(true);

      const registered = await page.request.get(`${BASE}/api/v0/agents`);
      const registry = (await registered.json().catch(() => ({}))) as {
        agents?: Array<{ name?: string }>;
      };
      expect((registry.agents ?? []).some((a) => a.name === agentName)).toBe(false);

      // The Team panel is the human's entry point since the Watching badge was
      // removed (ticket g0m65q4f): the header button opens the shared roster,
      // and the live session's chat button is what the badge's row used to be.
      const team = page.getByRole("button", { name: /^Team/ }).first();
      await team.waitFor({ state: "visible", timeout: 20_000 });
      await team.click();

      // The section exists because this socket has no row, and the chat entry is
      // the SAME one a row offers (`aria-label="Chat with <name>"`).
      const live = page.getByRole("group", { name: "Live sessions" });
      await live.waitFor({ state: "visible", timeout: 20_000 });
      await live.getByText("unregistered session").waitFor({ state: "visible", timeout: 20_000 });

      const chat = live.getByRole("button", { name: `Chat with ${agentName}` });
      await chat.waitFor({ state: "visible", timeout: 20_000 });
      await chat.click();

      // The panel is an `<aside role="complementary" aria-label="Chat with …">`
      // with a stable id — not a dialog. Anchor on the id and assert the label,
      // so a rename of either one fails here rather than silently passing.
      const panel = page.locator("#agent-stream-panel");
      await panel.waitFor({ state: "visible", timeout: 20_000 });
      expect(await panel.getAttribute("aria-label")).toBe(`Chat with ${agentName}`);

      // WHY THE TYPING COMES FIRST: a chat is a WINDOW, not a memory — the turn
      // that ran before the click is deliberately not replayed (ADR-0021). The
      // stream proof is therefore "type a line and watch the answer arrive",
      // which is also exactly what a human does.
      const composer = panel.getByRole("textbox", { name: /message the agent/i });
      await composer.fill("say hi again");
      await composer.press("Enter");

      const replies = panel.getByText(/from the fake model/i);
      await expect
        .poll(async () => replies.count(), { timeout: 25_000 })
        .toBeGreaterThan(0);

      await page.screenshot({ path: join(tmpdir(), "pi-extension-panel.png"), fullPage: false });
    },
    120_000,
  );
});
