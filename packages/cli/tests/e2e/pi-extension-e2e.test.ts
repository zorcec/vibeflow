/**
 * The pi extension in a REAL pi process (child D).
 *
 * WHY THESE LEGS AND NOT A BOARD-UI LEG: the two claims that can break a user's
 * day are (a) the extension attaches when it should and (b) pi keeps working
 * when it cannot. Both are provable with a real `pi`, a real prompt and a fake
 * local model — no board server, no paid provider, no browser. The happy-path
 * *streaming* leg (roster row → click → frames) needs a live board and is the
 * remaining TODO(D2) below; until it exists, this file must not be read as
 * "streaming works".
 *
 * HOW PI IS DRIVEN: `--mode rpc` with LF-delimited JSONL, per pi's docs — a
 * `prompt` response means ACCEPTED, not done, so the wait is on `agent_settled`.
 * Environment is built explicitly (never spread from `process.env`): the repo's
 * `cli-spawn-guard` test exists precisely because a poisoned parent env made a
 * spawn read the developer's own credentials.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PROTO_DIR } from "../../src/pi-extension/real-deps.js";

/** The built artefact is the subject: a stale/missing build must fail loudly. */
const EXTENSION = resolve(__dirname, "../../dist/extensions/vibeflow-pi.js");
const HAS_PI = spawnSync("pi", ["--version"], { encoding: "utf8" }).status === 0;

/** Both ports live in the scratch range the repo reserves for tests. */
const PROVIDER_PORT = 41_287;

interface Sandbox {
  root: string;
  project: string;
  agentDir: string;
  children: ChildProcess[];
  server: Server | null;
}

const sandboxes: Sandbox[] = [];

const cleanup = (): void => {
  for (const sandbox of sandboxes.splice(0)) {
    for (const child of sandbox.children) child.kill("SIGKILL");
    sandbox.server?.close();
    rmSync(sandbox.root, { recursive: true, force: true });
  }
};

afterEach(cleanup);

/** A 20-line OpenAI-completions stand-in: one turn, two text deltas, then stop. */
async function startFakeProvider(reply: string): Promise<Server> {
  const chunks = [`${reply} `, "from the fake model"];
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    req.resume();
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const text of chunks) {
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
  await new Promise<void>((ready) => server.listen(PROVIDER_PORT, "127.0.0.1", ready));
  return server;
}

function sandbox(config: Record<string, unknown> | null): Sandbox {
  const root = mkdtempSync(join(tmpdir(), "pi-ext-e2e-"));
  const project = join(root, "project");
  const agentDir = join(root, "agent");
  mkdirSync(project, { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  if (config !== null) {
    mkdirSync(join(project, PROTO_DIR), { recursive: true });
    writeFileSync(join(project, PROTO_DIR, "config.json"), JSON.stringify(config), "utf8");
  }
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
  const box: Sandbox = { root, project, agentDir, children: [], server: null };
  sandboxes.push(box);
  return box;
}

/** Explicit env — a spread of `process.env` is what the spawn guard forbids. */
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

interface TurnResult {
  /** Assistant text the model actually produced (joined deltas). */
  text: string;
  stderr: string;
  exitCode: number | null;
}

/**
 * One prompt, one turn: write the line, wait for `agent_settled`, close stdin,
 * wait for the process. Every wait is bounded — a hung `pi` fails the test with
 * a readable message instead of stalling the suite.
 */
async function runTurn(
  box: Sandbox,
  options: { timeoutMs?: number; lingerMs?: number } = {},
): Promise<TurnResult> {
  const { timeoutMs = 25_000, lingerMs = 0 } = options;
  const child = spawn(
    "pi",
    [
      "--mode",
      "rpc",
      "--no-session",
      "-ne",
      "-e",
      EXTENSION,
      "--provider",
      "fake",
      "--model",
      "fake-1",
    ],
    { cwd: box.project, env: piEnv(box), stdio: ["pipe", "pipe", "pipe"] },
  );
  box.children.push(child);

  let text = "";
  let stderr = "";
  let settled = false;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  const done = new Promise<void>((finished, failed) => {
    const timer = setTimeout(() => {
      failed(new Error(`pi did not settle within ${timeoutMs}ms\nstderr:\n${stderr}`));
    }, timeoutMs);
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      // LF-delimited JSONL, split by hand: `readline` batches differently.
      for (;;) {
        const newline = buffer.indexOf("\n");
        if (newline === -1) break;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.length === 0) continue;
        let record: unknown;
        try {
          record = JSON.parse(line);
        } catch {
          continue;
        }
        const event = record as { type?: string; assistantMessageEvent?: { delta?: string }; delta?: string };
        const delta = event.assistantMessageEvent?.delta ?? event.delta;
        if (typeof delta === "string") text += delta;
        if (event.type === "agent_settled") {
          settled = true;
          clearTimeout(timer);
          finished();
        }
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      failed(err);
    });
  });

  child.stdin.write(`${JSON.stringify({ id: "p1", type: "prompt", message: "say hi" })}\n`);
  try {
    await done;
    // A leg that watches for a retry log needs the session to OUTLIVE the first
    // failed connect; without this the process shuts down mid-attempt and the
    // absence of the log would be an artefact of the test, not of the product.
    if (lingerMs > 0) await new Promise((wait) => setTimeout(wait, lingerMs));
  } finally {
    child.stdin.end();
  }
  const exitCode = await new Promise<number | null>((exited) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      exited(null);
    }, 10_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      exited(code);
    });
  });
  expect(settled, `pi never settled\nstderr:\n${stderr}`).toBe(true);
  return { text, stderr, exitCode };
}

describe.skipIf(!HAS_PI)("pi extension in a real pi process", () => {
  it("the built extension is present and importable — the subject of this file", async () => {
    expect(
      existsSync(EXTENSION),
      `missing ${EXTENSION} — run \`pnpm build\` first (this test proves the BUILT artefact)`,
    ).toBe(true);
    const imported = (await import(EXTENSION)) as { default?: unknown };
    expect(typeof imported.default).toBe("function");
  });

  it(
    "attaches, cannot reach the board, and still answers the prompt",
    async () => {
      // Port 41_299 has no listener: attach must fail silently and pi must work.
      const box = sandbox({ port: 41_299 });
      box.server = await startFakeProvider("hello");
      const turn = await runTurn(box);

      expect(turn.text).toContain("hello");
      expect(turn.exitCode).toBe(0);
      // WHAT THIS PROVES: pi ran a full turn with the extension enabled and an
      // unreachable board, and nothing was thrown into the session.
      //
      // WHY IT DOES NOT ASSERT THE FAILURE LOG: on this network a connect to a
      // closed port is BLACK-HOLED — no RST, so `ws` sits in CONNECTING instead
      // of emitting `error`. The attach therefore reports "connect timeout" at
      // CONNECT_TIMEOUT_MS (10 s), which is unit-tested
      // (`pi-extension-attach.test.ts`, three cases) rather than waited out here.
      // Discovering that behaviour is why this leg exists.
      expect(turn.stderr).not.toMatch(/unhandled|UnhandledPromiseRejection|ERR_UNHANDLED/);
    },
    60_000,
  );

  it(
    "does not attach when the project opted out, and says why",
    async () => {
      const box = sandbox({ port: 41_299, stream: { extension: false } });
      box.server = await startFakeProvider("hello");
      const turn = await runTurn(box);

      expect(turn.text).toContain("hello");
      expect(turn.exitCode).toBe(0);
      expect(turn.stderr).toContain("pi extension inactive: stream.extension is false");
      expect(turn.stderr).not.toContain("attach failed");
    },
    60_000,
  );

  it(
    "does nothing outside a vibeflow project",
    async () => {
      const box = sandbox(null);
      box.server = await startFakeProvider("hello");
      const turn = await runTurn(box);

      expect(turn.text).toContain("hello");
      expect(turn.stderr).toContain("inactive: no .vibeflow directory above cwd");
    },
    60_000,
  );

  // TODO(D2) — the streaming legs, deliberately not faked here:
  //   happy path: local board on a scratch port → roster row pi-<pid> with
  //     streaming:true → open a chat → frames (status, delta, message, idle);
  //   input: viewer text reaches the fake provider as a second request;
  //   close ≠ kill: after {t:"close"} pi still answers a prompt;
  //   second window: two pi processes appear as two rows;
  //   teardown: stdin close and SIGTERM both expire the row with no orphan.
  // They need a real board process and a roster read, which is the next slice.
});
