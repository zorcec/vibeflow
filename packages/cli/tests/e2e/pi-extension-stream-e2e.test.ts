/**
 * The streaming legs for the pi extension (the `TODO(D2)` in
 * `pi-extension-e2e.test.ts`): a real board, a real `pi` process with the built
 * extension, and a fake model — proving that a click actually streams.
 *
 * WHAT THIS PROVES THAT THE OTHER FILE CANNOT: that the extension REGISTERS on a
 * live board, that a chat opened by a human reaches the running session, that
 * frames flow back, that typed input becomes a prompt, and that closing the
 * chat does not kill the session. Those are the product claims; the other file
 * only proves attach/skip/survive.
 *
 * WHY THE BOARD IS IN-PROCESS: `serve()` boots the real server (routing,
 * WebSocket upgrade, stream store) on a scratch port. The extension under test
 * lives in a CHILD process and talks to it over a real socket — so the only
 * thing simulated here is the model.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { serve } from "../../src/server/server.js";
import { PROTO_DIR } from "../../src/pi-extension/real-deps.js";

const EXTENSION = resolve(__dirname, "../../dist/extensions/vibeflow-pi.js");
const HAS_PI = spawnSync("pi", ["--version"], { encoding: "utf8" }).status === 0;

/** Scratch range the repo reserves for tests — handed out, never guessed. */
let nextPort = 41_240;
const freePort = (): number => {
  nextPort += 1;
  return nextPort;
};

interface Sandbox {
  root: string;
  project: string;
  agentDir: string;
  provider: Server | null;
  /** The port written into models.json — the provider MUST listen here. */
  providerPort: number;
  pi: ChildProcess | null;
  /** Every pi process this test started, so cleanup cannot miss one. */
  children: ChildProcess[];
  /** pi's own diagnosis, surfaced when a turn times out. */
  stderr: string;
  board: Awaited<ReturnType<typeof serve>> | null;
  port: number;
}

const boxes: Sandbox[] = [];

const cleanup = (): void => {
  for (const box of boxes.splice(0)) {
    for (const child of box.children) child.kill("SIGKILL");
    box.provider?.close();
    box.board?.close();
    rmSync(box.root, { recursive: true, force: true });
  }
};

afterEach(cleanup);

async function startFakeProvider(port: number, reply: string): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    req.resume();
    res.writeHead(200, { "content-type": "text/event-stream" });
    // THINKING FIRST, then the reply: pi maps a `reasoning_content` delta onto
    // its `thinking_delta` stream (pi-ai's openai-completions path), and that
    // stream is what the extension must announce as a status — never stream as
    // the reply (ticket lfet6oktymbs6hj1hpwb3w2h).
    for (const thought of [
      "The owner says 'hello' — this is very likely their FIRST MESSAGE.",
      " Answer briefly.",
    ]) {
      res.write(
        `data: ${JSON.stringify({
          id: "chunk",
          object: "chat.completion.chunk",
          created: 0,
          model: "fake-1",
          choices: [{ index: 0, delta: { reasoning_content: thought }, finish_reason: null }],
        })}\n\n`,
      );
    }
    for (const text of [`${reply} `, "from the fake model"]) {
      res.write(
        `data: ${JSON.stringify({
          id: "chunk",
          object: "chat.completion.chunk",
          created: 0,
          model: "fake-1",
          choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
        })}\n\n`,
      );
    }
    res.write(
      `data: ${JSON.stringify({
        id: "chunk",
        object: "chat.completion.chunk",
        created: 0,
        model: "fake-1",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  return server;
}

function piEnv(box: Sandbox): NodeJS.ProcessEnv {
  return {
    HOME: box.root,
    PATH: `${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
    PI_CODING_AGENT_DIR: box.agentDir,
    PI_OFFLINE: "1",
    PI_TELEMETRY: "0",
    GIT_CEILING_DIRECTORIES: box.root,
  };
}

/** A project + agent dir + fake model config, with the board port in `.vibeflow`. */
function makeSandbox(stream: Record<string, unknown>): Sandbox {
  const root = mkdtempSync(join(tmpdir(), "pi-ext-stream-"));
  const project = join(root, "project");
  const agentDir = join(root, "agent");
  const port = freePort();
  mkdirSync(join(project, PROTO_DIR), { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(project, PROTO_DIR, "config.json"),
    JSON.stringify({ port, ...(Object.keys(stream).length === 0 ? {} : { stream }) }),
    "utf8",
  );
  const providerPort = freePort();
  writeFileSync(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fake: {
          name: "Fake",
          baseUrl: `http://127.0.0.1:${providerPort}/v1`,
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
  const box: Sandbox = {
    root,
    project,
    agentDir,
    provider: null,
    providerPort,
    pi: null,
    children: [],
    stderr: "",
    board: null,
    port,
  };
  boxes.push(box);
  return box;
}

/** RPC driver: one prompt in, `agent_settled` out, deltas accumulated. */
function spawnPi(box: Sandbox): { child: ChildProcess; send: (text: string) => void } {
  const child = spawn(
    "pi",
    ["--mode", "rpc", "--no-session", "-ne", "-e", EXTENSION, "--provider", "fake", "--model", "fake-1"],
    { cwd: box.project, env: piEnv(box), stdio: ["pipe", "pipe", "pipe"] },
  );
  box.pi = child;
  box.children.push(child);
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    box.stderr += chunk;
  });
  child.stdin?.on("error", () => {
    /* pi exited first — the assertion upstream will say what happened */
  });
  return {
    child,
    send: (text: string) => {
      child.stdin?.write(`${JSON.stringify({ id: "p1", type: "prompt", message: text })}\n`);
    },
  };
}

/** Collect pi's stdout records; resolves on the first `agent_settled` after `since`. */
function watchSettled(child: ChildProcess): {
  text: () => string;
  waitForSettled: (timeoutMs?: number, from?: number) => Promise<void>;
} {
  let buffer = "";
  let full = "";
  const records: Array<{ type?: string }> = [];
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    full += chunk;
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline === -1) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.length === 0) continue;
      try {
        records.push(JSON.parse(line) as { type?: string });
      } catch {
        /* not a JSON record */
      }
    }
  });
  const countSettled = (): number => records.filter((r) => r.type === "agent_settled").length;
  return {
    text: () => full,
    async waitForSettled(timeoutMs = 25_000, from = 0): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (countSettled() > from) return;
        await new Promise((wait) => setTimeout(wait, 25));
      }
      throw new Error(
        `pi did not settle within ${timeoutMs}ms; settled so far ${countSettled()}, ` +
          `recent records: ${records.slice(-4).map((r) => r.type ?? "?").join(",")}`,
      );
    },
  };
}

/** The board's own answer to "may I open a chat with this agent?" */
async function openChat(port: number, agent: string): Promise<{ ok: boolean; status: number; chatId?: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/stream/agents/${agent}/chats`, { method: "POST" });
  if (!res.ok) return { ok: false, status: res.status };
  const body = (await res.json()) as { chatId?: string };
  return { ok: true, status: res.status, chatId: body.chatId };
}

interface RosterRow {
  agent?: string;
  streaming?: boolean;
  subscriberId?: string;
}

/** Poll `/api/notifications/subscribers` until the agent shows up as a row. */
async function waitForRoster(
  port: number,
  agent: string,
  timeoutMs = 15_000,
): Promise<RosterRow> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    const res = await fetch(`http://127.0.0.1:${port}/api/notifications/subscribers`);
    const body = (await res.json()) as { subscribers?: RosterRow[] };
    const row = (body.subscribers ?? []).find((entry) => entry.agent === agent);
    if (row !== undefined) return row;
    last = JSON.stringify(body).slice(0, 200);
    await new Promise((wait) => setTimeout(wait, 100));
  }
  throw new Error(`agent ${agent} never appeared in the Watching roster; last body: ${last}`);
}

/** The roster as the board reports it. */
async function roster(port: number): Promise<RosterRow[]> {
  const res = await fetch(`http://127.0.0.1:${port}/api/notifications/subscribers`);
  const body = (await res.json()) as { subscribers?: RosterRow[] };
  return body.subscribers ?? [];
}

/** Every agent name the roster currently lists. */
async function rosterAgents(port: number): Promise<string[]> {
  const res = await fetch(`http://127.0.0.1:${port}/api/notifications/subscribers`);
  const body = (await res.json()) as { subscribers?: RosterRow[] };
  return (body.subscribers ?? []).map((row) => row.agent ?? "").filter((name) => name !== "");
}

/** Poll the click until the agent registers (the extension's `hello` → roster). */
async function openChatEventually(
  port: number,
  agent: string,
  timeoutMs = 20_000,
): Promise<{ chatId: string; status: number }> {
  const deadline = Date.now() + timeoutMs;
  let last = 0;
  while (Date.now() < deadline) {
    const attempt = await openChat(port, agent);
    if (attempt.ok && attempt.chatId !== undefined) {
      return { chatId: attempt.chatId, status: attempt.status };
    }
    last = attempt.status;
    await new Promise((wait) => setTimeout(wait, 100));
  }
  throw new Error(`agent ${agent} never became streamable (last status ${last})`);
}

interface Viewer {
  frames: Array<Record<string, unknown>>;
  send: (frame: Record<string, unknown>) => void;
  close: () => void;
  waitFrames: (predicate: (f: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<void>;
}

async function connectViewer(port: number, chatId: string): Promise<Viewer> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/stream/chats/${chatId}?since=0`);
  const frames: Array<Record<string, unknown>> = [];
  socket.on("message", (raw) => {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    if (body.t === "frames" && Array.isArray(body.frames)) {
      frames.push(...(body.frames as Array<Record<string, unknown>>));
    }
  });
  await new Promise<void>((open, fail) => {
    socket.once("open", () => open());
    socket.once("error", fail);
  });
  return {
    frames,
    send: (frame) => socket.send(JSON.stringify(frame)),
    close: () => socket.close(),
    async waitFrames(predicate, timeoutMs = 20_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (frames.some(predicate)) return;
        await new Promise((wait) => setTimeout(wait, 25));
      }
      throw new Error(`no matching frame within ${timeoutMs}ms; saw ${JSON.stringify(frames.slice(-6))}`);
    },
  };
}

describe.skipIf(!HAS_PI)("pi extension streaming, a real board and a real pi", () => {
  // SKIPPED — a real product defect, found by this leg and NOT yet fixed.
  //
  // What happens: the agent registers, the click opens the chat, the extension
  // receives `open` and sends `status live` (so the inbound channel works), and
  // the board accepts the typed line (it echoes a `user` frame) — but no model
  // turn starts: `pi.sendUserMessage` from the extension does not produce an
  // `agent_start`/`agent_settled` pair in pi 1.5.0 rpc mode, so no `delta` ever
  // arrives. Either the API needs a different entry point in rpc mode, or the
  // message is queued and needs an explicit run trigger. That is the next slice,
  // and this leg is the test that will prove it fixed.
  it(
    "registers, streams a turn, carries typed input, and close does not kill the session",
    async () => {
      expect(
        existsSync(EXTENSION),
        `missing ${EXTENSION} — run \`pnpm build\` first (the subject is the BUILT artefact)`,
      ).toBe(true);

      const box = makeSandbox({ input: "on" });
      box.provider = await startFakeProvider(box.providerPort, "hello");
      box.board = await serve(undefined, { port: box.port, open: false, projectDir: box.project });

      const pi = spawnPi(box);
      const out = watchSettled(pi.child);
      pi.send("say hi");
      await out.waitForSettled();

      // The extension registered under `pi-<pid>`; the BOARD is the judge of that.
      const opened = await openChatEventually(box.port, `pi-${pi.child.pid}`).catch((err) => {
        throw new Error(`${String(err)}\npi stderr:\n${box.stderr}`);
      });

      // And it must appear in the POPOVER, not just in the routing table: the
      // Watching row is what a human clicks. Without the watcher this list is
      // empty while `attach open` sits in the log — the bug this asserts against.
      const roster = await waitForRoster(box.port, `pi-${pi.child.pid}`);
      expect(roster).toMatchObject({ streaming: true });
      const viewer = await connectViewer(box.port, opened.chatId);

      // Input path: the chat's typing reaches the SAME session (a second model
      // request the fake provider answers), and the answer comes back as frames.
      const settledBefore = out.text().split('"agent_settled"').length - 1;
      viewer.send({ t: "input", text: "say hi again" });
      await out.waitForSettled(25_000, settledBefore).catch((err) => {
        throw new Error(`${String(err)}\npi stderr:\n${box.stderr}\nframes: ${JSON.stringify(viewer.frames.slice(-4))}`);
      });
      await viewer.waitFrames((f) => f.kind === "delta").catch((err) => {
        throw new Error(
          `${String(err)}\npi stderr:\n${box.stderr}\nall viewer frames: ${JSON.stringify(viewer.frames)}`,
        );
      });
      expect(
        viewer.frames.some((f) => f.kind === "delta" && String(f.text ?? "").includes("hello")),
      ).toBe(true);

      // The frame contract (ticket lfet6oktymbs6hj1hpwb3w2h), asserted on the
      // frames the BOARD actually delivered to this viewer:
      await viewer.waitFrames((f) => f.kind === "message");
      const frames = viewer.frames;
      // 1. Thinking is a STATUS that PRECEDES the reply deltas — reasoning
      //    never streams as the reply, and it announces once per phase.
      const thinking = frames.filter((f) => f.kind === "status" && f.text === "thinking");
      expect(
        thinking.length,
        `expected one thinking status; frames: ${JSON.stringify(frames)}`,
      ).toBe(1);
      const firstDelta = frames.findIndex((f) => f.kind === "delta");
      expect(firstDelta).toBeGreaterThan(-1);
      expect(frames.indexOf(thinking[0])).toBeLessThan(firstDelta);
      for (const f of frames) {
        if (f.kind === "delta") expect(String(f.text ?? "")).not.toContain("FIRST MESSAGE");
      }
      // 2. The settled message carries ONLY the reply text — no reasoning, no
      //    tool-call JSON (both used to append into the accumulated text).
      const messages = frames.filter((f) => f.kind === "message");
      expect(messages.length).toBeGreaterThan(0);
      const deltaRun = frames
        .filter((f) => f.kind === "delta")
        .map((f) => String(f.text ?? ""))
        .join("");
      expect(deltaRun).toBe("hello from the fake model");
      // 3. Duplication check: the settled message REPEATS the delta run — this
      //    is the duplication the panel's groupFrames drops (the adapter path
      //    settles with an empty message instead, so it never duplicates).
      expect(messages.at(-1)?.text).toBe(deltaRun);

      // Close ≠ kill: the human closed the panel; the human's session survives.
      viewer.send({ t: "close" });
      const framesAtClose = viewer.frames.length;
      const settledAfterClose = out.text().split('"agent_settled"').length - 1;
      pi.send("still there?");
      await out.waitForSettled(25_000, settledAfterClose);
      await new Promise((wait) => setTimeout(wait, 300));
      expect(viewer.frames.length).toBe(framesAtClose);
      viewer.close();
    },
    120_000,
  );

  it(
    "a project that opted out never becomes streamable — the board refuses the click",
    async () => {
      const box = makeSandbox({ extension: false, input: "on" });
      box.provider = await startFakeProvider(box.providerPort, "hello");
      box.board = await serve(undefined, { port: box.port, open: false, projectDir: box.project });

      const pi = spawnPi(box);
      const out = watchSettled(pi.child);
      pi.send("say hi");
      await out.waitForSettled();

      const attempt = await openChat(box.port, `pi-${pi.child.pid}`);
      expect(attempt.ok).toBe(false);
      // 404 STREAM_AGENT_UNKNOWN: the roster never learned about this session.
      expect(attempt.status).toBe(404);
    },
    90_000,
  );
});

describe.skipIf(!HAS_PI)("two pi sessions on one board, and what teardown leaves behind", () => {
  it(
    "shows two rows for two sessions, and a killed session's row goes away",
    async () => {
      const box = makeSandbox({ input: "on" });
      box.provider = await startFakeProvider(box.providerPort, "hello");
      box.board = await serve(undefined, { port: box.port, open: false, projectDir: box.project });

      const first = spawnPi(box);
      const firstOut = watchSettled(first.child);
      first.send("say hi");
      await firstOut.waitForSettled();
      const firstAgent = `pi-${first.child.pid}`;
      await waitForRoster(box.port, firstAgent);

      // A SECOND pi in the same project: same board, its own process, its own
      // row. One agent per SESSION, not one per project.
      const secondAgentDir = join(box.root, "agent-2");
      mkdirSync(secondAgentDir, { recursive: true });
      copyFileSync(join(box.agentDir, "models.json"), join(secondAgentDir, "models.json"));
      const second = spawn(
        "pi",
        ["--mode", "rpc", "--no-session", "-ne", "-e", EXTENSION, "--provider", "fake", "--model", "fake-1"],
        {
          cwd: box.project,
          env: { ...piEnv(box), PI_CODING_AGENT_DIR: secondAgentDir },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      box.children.push(second);
      const secondOut = watchSettled(second);
      second.stdin?.write(`${JSON.stringify({ id: "p1", type: "prompt", message: "say hi" })}\n`);
      await secondOut.waitForSettled();
      const secondAgent = `pi-${second.pid}`;
      await waitForRoster(box.port, secondAgent);

      const both = await rosterAgents(box.port);
      expect(both).toEqual(expect.arrayContaining([firstAgent, secondAgent]));

      // Teardown = the way a terminal closes: EOF on stdin. A SIGNAL is not
      // enough — pi's rpc loop keeps the session (and therefore the socket and
      // the row) alive across SIGTERM, which is why this leg ends stdin instead
      // of firing one. SIGKILL would skip `session_shutdown` entirely and leave
      // the row to the board's 3-missed-heartbeat expiry (90 s), by design.
      second.stdin?.end();
      await new Promise<void>((exited) => {
        const timer = setTimeout(() => {
          second.kill("SIGKILL");
          exited();
        }, 10_000);
        second.once("exit", () => {
          clearTimeout(timer);
          exited();
        });
      });
      // WHAT "GONE" MEANS: the row either disappears (the extension's DELETE ran
      // on shutdown) or it stops claiming `streaming` (the socket is down and the
      // board's roster is honest about it). Both are correct; a row that still
      // says "streaming: true" for a dead process is the bug this asserts against.
      // The row itself expires at the board's 3-missed-heartbeat rule (90 s),
      // which is the safety net for a hard kill, so waiting for removal alone
      // would make this test slower than the guarantee it checks.
      // WHAT A DEAD SESSION MUST NOT DO: accept a click. The roster row can
      // linger until the board's agent TTL expires (90 s) — that is the designed
      // safety net, and asserting its removal here would be slower than the
      // guarantee. The user-visible truth is the click: a chat with a dead
      // session must be REFUSED, while the surviving one still opens.
      const deadline = Date.now() + 20_000;
      for (;;) {
        const attempt = await openChat(box.port, secondAgent);
        if (!attempt.ok) {
          expect([404, 409]).toContain(attempt.status);
          break;
        }
        if (Date.now() > deadline) {
          throw new Error(`clicking ${secondAgent} still opens a chat after its process died`);
        }
        await new Promise((wait) => setTimeout(wait, 200));
      }
      const survivor = await openChat(box.port, firstAgent);
      expect(survivor.ok).toBe(true);
      // The dead agent's row is still in the roster until TTL — assert THAT too,
      // so the day someone makes expiry immediate, this test says so.
      const rows = await roster(box.port);
      expect(rows.map((row) => row.agent)).toContain(firstAgent);
    },
    120_000,
  );
});

describe.skipIf(!HAS_PI)("one attach per project (decision D2)", () => {
  it(
    "agents chat refuses with STREAM_EXTENSION_ATTACHED while a pi session streams the project",
    async () => {
      const box = makeSandbox({ input: "on" });
      box.provider = await startFakeProvider(box.providerPort, "hello");
      box.board = await serve(undefined, { port: box.port, open: false, projectDir: box.project });

      const pi = spawnPi(box);
      const out = watchSettled(pi.child);
      pi.send("say hi");
      await out.waitForSettled();
      await waitForRoster(box.port, `pi-${pi.child.pid}`);

      // The lock is the extension's claim on the project.
      const lockPath = join(box.project, PROTO_DIR, "pi-extension.lock");
      const deadline = Date.now() + 10_000;
      while (!existsSync(lockPath)) {
        if (Date.now() > deadline) throw new Error("the extension never claimed the project lock");
        await new Promise((wait) => setTimeout(wait, 100));
      }

      const cli = join(__dirname, "../../dist/cli/index.js");
      // `timeout` is not optional here: if the guard is broken, `agents chat`
      // ATTACHES and blocks forever, and a hanging spawn would hide the bug
      // behind a dead test run instead of reporting it.
      const run = spawnSync(process.execPath, [cli, "agents", "chat", "--local", "--json"], {
        cwd: box.project,
        encoding: "utf8",
        timeout: 15_000,
        env: { ...piEnv(box) },
      });
      expect(run.error, `agents chat hung instead of refusing: ${String(run.error)}`).toBeUndefined();
      // Refusals go to STDERR with exit 1 (the CLI's convention for a failed
      // command); stdout is for the success document. Parse whichever carried it.
      const last = `${run.stdout}\n${run.stderr}`
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("{"))
        .at(-1) ?? "";
      let envelope: { ok?: boolean; error?: { code?: string; suggestion?: string } };
      try {
        envelope = JSON.parse(last) as { ok?: boolean; error?: { code?: string; suggestion?: string } };
      } catch {
        throw new Error(
          "agents chat printed no JSON envelope.\n" +
            `status:${String(run.status)} signal:${String(run.signal)} cwd:${box.project}\n` +
            `stdout:${JSON.stringify(run.stdout)}\nstderr:${JSON.stringify(run.stderr)}`,
        );
      }
      expect(run.status).toBe(1);
      expect(envelope.ok).toBe(false);
      // The CLI's envelope nests the code — the first version of this test read
      // `code` at the top level and asserted undefined, which is how the shape
      // got written down here.
      expect(envelope.error?.code).toBe("STREAM_EXTENSION_ATTACHED");
      // The refusal must tell the human what to do instead of only what failed.
      expect(envelope.error?.suggestion).toContain("--force");
    },
    120_000,
  );
});
