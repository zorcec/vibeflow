/**
 * The per-agent model and the auto-registered MCP server reach the harness
 * argv (tickets kgtbuivd15bds6rz4o2t1xdi and the 2026-12-19 chat MCP wiring).
 *
 * ACCEPTANCE: a row carrying `settings.model` spawns `pi --mode rpc --no-session
 * --model <model>`; a row with no model (absent) and a row whose model was
 * CLEARED spawn NO `--model` flag. EVERY fresh session also carries
 * `--mcp-config <generated>` whose merged config contains the user's global MCP
 * servers plus a `vibeflow` server pinned to the right project (the chat's
 * project, or the enclosing project that holds the board pointer). Pinned at
 * the arg builder, at `startPiRpcSession` through a fake spawn, at the config
 * builder, and through the stream adapter's fresh-session spawn.
 */
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { piRpcArgs, startPiRpcSession } from "../../src/core/agents/pi-rpc.js";
import {
  createStreamAdapter,
  type AdapterSocket,
} from "../../src/core/agents/stream-adapter.js";
import {
  CHAT_MCP_SERVER_NAME,
  resolveChatMcpProjectDir,
  writeChatMcpConfig,
} from "../../src/core/agents/chat-mcp.js";

const CLI_ENTRY = "/opt/vibeflow/dist/cli/index.js";

class FakeChild extends EventEmitter {
  stdout = new EventEmitter() as EventEmitter & { setEncoding: (enc: string) => void };
  stderr = new EventEmitter() as EventEmitter & { setEncoding: (enc: string) => void };
  stdin = { write: () => true };
  pid = 9100;
  constructor() {
    super();
    this.stdout.setEncoding = () => {};
    this.stderr.setEncoding = () => {};
  }
  kill(): boolean {
    this.emit("exit", 0, null);
    return true;
  }
}

class FakeSocket extends EventEmitter implements AdapterSocket {
  sent: Array<Record<string, unknown>> = [];
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.emit("close");
  }
  deliver(body: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify(body)));
  }
}

interface TempWorld {
  root: string;
  projectDir: string;
  globalMcpPath: string;
  adapterMcpPath: string;
  tmpRoot: string;
  cleanup: () => void;
}

function tempWorld(prefix = "vf-mcp-"): TempWorld {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const projectDir = join(root, "project");
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  return {
    root,
    projectDir,
    globalMcpPath: join(root, "global-mcp.json"),
    adapterMcpPath: join(root, "adapter-mcp.json"),
    tmpRoot: join(root, "tmp"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function writePointer(projectDir: string, id: string): void {
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  writeFileSync(
    join(projectDir, ".vibeflow", "settings.json"),
    JSON.stringify({ workspace: { apiUrl: "https://app.vibeflow.tools", id } }),
    "utf8",
  );
}

function vibeflowArgs(projectDir: string): string[] {
  return [CLI_ENTRY, "mcp", "--project", resolve(projectDir)];
}

describe("piRpcArgs — optional `--model`, absent means harness default", () => {
  it("passes a model as ONE argument after the base argv", () => {
    expect(piRpcArgs("opencode-go/mimo-v2.6-flash")).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--model",
      "opencode-go/mimo-v2.6-flash",
    ]);
    expect(piRpcArgs("provider/id:max")).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--model",
      "provider/id:max",
    ]);
  });

  it("adds NO --model flag when the model is absent or cleared", () => {
    expect(piRpcArgs(undefined)).toEqual(["--mode", "rpc", "--no-session"]);
    expect(piRpcArgs(null)).toEqual(["--mode", "rpc", "--no-session"]);
    expect(piRpcArgs("   ")).toEqual(["--mode", "rpc", "--no-session"]);
  });

  it("appends --mcp-config <path> after the base/model argv when supplied", () => {
    expect(piRpcArgs(undefined, { mcpConfigPath: "/tmp/mcp.json" })).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--mcp-config",
      "/tmp/mcp.json",
    ]);
    expect(piRpcArgs("provider/id", { mcpConfigPath: "/tmp/mcp.json" })).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--model",
      "provider/id",
      "--mcp-config",
      "/tmp/mcp.json",
    ]);
  });
});

describe("chat MCP config — vibeflow server + merged globals", () => {
  it("merges global user servers and pins vibeflow at the chat's project", () => {
    const world = tempWorld();
    try {
      writeFileSync(
        world.globalMcpPath,
        JSON.stringify({
          mcpServers: {
            "analytics-mcp": { command: "pipx", args: ["run", "analytics-mcp"] },
          },
        }),
      );
      writeFileSync(
        world.adapterMcpPath,
        JSON.stringify({
          settings: { directTools: true },
          mcpServers: { "code-review-graph": { command: "code-review-graph", args: ["serve"] } },
        }),
      );
      const config = writeChatMcpConfig({
        projectDir: world.projectDir,
        cliEntry: CLI_ENTRY,
        globalPiMcpPath: world.globalMcpPath,
        adapterMcpPath: world.adapterMcpPath,
        tmpRoot: world.tmpRoot,
      });
      try {
        expect(existsSync(config.filePath)).toBe(true);
        const doc = JSON.parse(readFileSync(config.filePath, "utf8")) as {
          settings?: { directTools?: boolean };
          mcpServers?: Record<string, unknown>;
        };
        // Adapter settings survive the explicit config override.
        expect(doc.settings?.directTools).toBe(true);
        // User global servers from both files are preserved.
        expect(doc.mcpServers?.["analytics-mcp"]).toEqual({
          command: "pipx",
          args: ["run", "analytics-mcp"],
        });
        expect(doc.mcpServers?.["code-review-graph"]).toEqual({
          command: "code-review-graph",
          args: ["serve"],
        });
        // The vibeflow server is the generated one, pointing at this project.
        expect(doc.mcpServers?.[CHAT_MCP_SERVER_NAME]).toEqual({
          command: process.execPath,
          args: vibeflowArgs(world.projectDir),
        });
      } finally {
        config.cleanup();
      }
      expect(existsSync(config.directory)).toBe(false);
    } finally {
      world.cleanup();
    }
  });

  it("tolerates missing or malformed global MCP files", () => {
    const world = tempWorld();
    try {
      writeFileSync(world.globalMcpPath, "{not json");
      const config = writeChatMcpConfig({
        projectDir: world.projectDir,
        cliEntry: CLI_ENTRY,
        globalPiMcpPath: world.globalMcpPath,
        adapterMcpPath: join(world.root, "missing-adapter.json"),
        tmpRoot: world.tmpRoot,
      });
      try {
        const doc = JSON.parse(readFileSync(config.filePath, "utf8")) as {
          mcpServers?: Record<string, unknown>;
        };
        expect(doc.mcpServers?.[CHAT_MCP_SERVER_NAME]).toEqual({
          command: process.execPath,
          args: vibeflowArgs(world.projectDir),
        });
      } finally {
        config.cleanup();
      }
    } finally {
      world.cleanup();
    }
  });

  it("walks up to the enclosing project with the board pointer", () => {
    const world = tempWorld();
    try {
      // The chat runs in a nested checkout with no pointer of its own; the
      // workspace root holds the linked board (e.g. vibeflow/ inside a
      // workspace whose root has .vibeflow/settings.json workspace pointer).
      writePointer(world.root, "board_workspace");
      const nested = join(world.root, "nested", "repo");
      mkdirSync(join(nested, ".vibeflow"), { recursive: true });
      expect(resolveChatMcpProjectDir(nested)).toBe(resolve(world.root));

      const config = writeChatMcpConfig({
        projectDir: nested,
        cliEntry: CLI_ENTRY,
        globalPiMcpPath: join(world.root, "none.json"),
        adapterMcpPath: join(world.root, "none-adapter.json"),
        tmpRoot: world.tmpRoot,
      });
      try {
        const doc = JSON.parse(readFileSync(config.filePath, "utf8")) as {
          mcpServers?: Record<string, { args?: string[] }>;
        };
        expect(doc.mcpServers?.[CHAT_MCP_SERVER_NAME]?.args).toEqual(
          vibeflowArgs(world.root),
        );
      } finally {
        config.cleanup();
      }
    } finally {
      world.cleanup();
    }
  });

  it("prefers the chat's own pointer over a parent workspace pointer, and keeps local otherwise", () => {
    const world = tempWorld();
    try {
      const local = join(world.root, "local-only");
      mkdirSync(join(local, ".vibeflow"), { recursive: true });
      // No pointer anywhere above: a local project keeps its own dir.
      expect(resolveChatMcpProjectDir(local)).toBe(resolve(local));

      writePointer(world.root, "parent_board");
      writePointer(world.projectDir, "own_board");
      expect(resolveChatMcpProjectDir(world.projectDir)).toBe(resolve(world.projectDir));
    } finally {
      world.cleanup();
    }
  });
});

describe("startPiRpcSession — the spawn line", () => {
  function capture(model?: string | null) {
    const world = tempWorld();
    writeFileSync(
      world.globalMcpPath,
      JSON.stringify({
        mcpServers: { "analytics-mcp": { command: "pipx", args: ["run", "analytics-mcp"] } },
      }),
    );
    let args: string[] = [];
    const spawn = ((_command: string, childArgs: string[]) => {
      args = childArgs;
      return new FakeChild();
    }) as never;
    const session = startPiRpcSession({
      agent: "Ada",
      chatId: "chat_1",
      cwd: world.projectDir,
      ...(model !== undefined ? { model } : {}),
      mcpConfig: {
        cliEntry: CLI_ENTRY,
        globalPiMcpPath: world.globalMcpPath,
        adapterMcpPath: world.adapterMcpPath,
        tmpRoot: world.tmpRoot,
      },
      spawn,
      onFrames: () => {},
      onExit: () => {},
    });
    const flagIndex = args.indexOf("--mcp-config");
    const configPath = flagIndex >= 0 ? args[flagIndex + 1] ?? "" : "";
    const document =
      configPath === ""
        ? null
        : (JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>);
    return { args, configPath, document, session, world };
  }

  it("model set ⇒ --model <value> followed by the MCP config", () => {
    const cap = capture("opencode-go/mimo-v2.6-flash");
    try {
      expect(cap.args.slice(0, 5)).toEqual([
        "--mode",
        "rpc",
        "--no-session",
        "--model",
        "opencode-go/mimo-v2.6-flash",
      ]);
      expect(cap.args[5]).toBe("--mcp-config");
      expect(cap.args[6]).toBe(cap.configPath);
      expect(existsSync(cap.configPath)).toBe(true);
      const servers = (cap.document?.mcpServers ?? {}) as Record<string, unknown>;
      expect(servers[CHAT_MCP_SERVER_NAME]).toEqual({
        command: process.execPath,
        args: vibeflowArgs(cap.world.projectDir),
      });
      expect(servers["analytics-mcp"]).toEqual({
        command: "pipx",
        args: ["run", "analytics-mcp"],
      });
    } finally {
      cap.session.kill();
      cap.world.cleanup();
    }
  });

  it("absent ⇒ base argv plus --mcp-config (no --model)", () => {
    const cap = capture(undefined);
    try {
      expect(cap.args.slice(0, 3)).toEqual(["--mode", "rpc", "--no-session"]);
      expect(cap.args[3]).toBe("--mcp-config");
      expect(cap.args[4]).toBe(cap.configPath);
      expect(cap.args).not.toContain("--model");
    } finally {
      cap.session.kill();
      cap.world.cleanup();
    }
  });

  it("cleared (null) ⇒ no --model flag, still carries the MCP config", () => {
    const cap = capture(null);
    try {
      expect(cap.args.slice(0, 3)).toEqual(["--mode", "rpc", "--no-session"]);
      expect(cap.args[3]).toBe("--mcp-config");
      expect(cap.args[4]).toBe(cap.configPath);
      expect(cap.args).not.toContain("--model");
    } finally {
      cap.session.kill();
      cap.world.cleanup();
    }
  });

  it("removes the generated config when the session is killed", () => {
    const cap = capture(undefined);
    try {
      expect(existsSync(cap.configPath)).toBe(true);
      cap.session.kill();
      expect(existsSync(cap.configPath)).toBe(false);
    } finally {
      cap.session.kill();
      cap.world.cleanup();
    }
  });
});

describe("stream adapter — the model and MCP config ride every fresh session", () => {
  function openWith(model?: string | null) {
    const world = tempWorld();
    const socket = new FakeSocket();
    const calls: string[][] = [];
    const adapter = createStreamAdapter({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok",
      agent: "Ada",
      cwd: world.projectDir,
      ...(model !== undefined ? { model } : {}),
      mcpConfig: {
        cliEntry: CLI_ENTRY,
        globalPiMcpPath: join(world.root, "none.json"),
        adapterMcpPath: join(world.root, "none-adapter.json"),
        tmpRoot: world.tmpRoot,
      },
      socketFactory: () => socket,
      spawn: ((_command: string, args: string[]) => {
        calls.push(args);
        return new FakeChild();
      }) as never,
      heartbeatMs: 60_000,
    });
    void adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    socket.deliver({ t: "open", chatId: "chat_a" });
    const args = calls[0] ?? [];
    const flagIndex = args.indexOf("--mcp-config");
    const configPath = flagIndex >= 0 ? args[flagIndex + 1] ?? "" : "";
    const document =
      configPath === ""
        ? null
        : (JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>);
    adapter.stop();
    return { args, configPath, document, world };
  }

  it("spawns with --model when the agent row has one", () => {
    const opened = openWith("opencode-go/mimo-v2.6-flash");
    try {
      expect(opened.args.slice(0, 5)).toEqual([
        "--mode",
        "rpc",
        "--no-session",
        "--model",
        "opencode-go/mimo-v2.6-flash",
      ]);
      expect(opened.args[5]).toBe("--mcp-config");
      expect(opened.args[6]).toBe(opened.configPath);
      const servers = (opened.document?.mcpServers ?? {}) as Record<string, unknown>;
      expect(servers[CHAT_MCP_SERVER_NAME]).toEqual({
        command: process.execPath,
        args: vibeflowArgs(opened.world.projectDir),
      });
    } finally {
      opened.world.cleanup();
    }
  });

  it("spawns with no --model flag when absent or cleared, still with the MCP config", () => {
    for (const model of [undefined, null] as const) {
      const opened = openWith(model);
      try {
        expect(opened.args.slice(0, 3)).toEqual(["--mode", "rpc", "--no-session"]);
        expect(opened.args[3]).toBe("--mcp-config");
        expect(opened.args[4]).toBe(opened.configPath);
        expect(opened.args).not.toContain("--model");
      } finally {
        opened.world.cleanup();
      }
    }
  });
});
