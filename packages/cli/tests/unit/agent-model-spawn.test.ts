/**
 * The per-agent model reaches the harness argv (ticket kgtbuivd15bds6rz4o2t1xdi).
 *
 * ACCEPTANCE: a row carrying `settings.model` spawns `pi --mode rpc --no-session
 * --model <model>`; a row with no model (absent) and a row whose model was
 * CLEARED spawn EXACTLY today's argv with NO `--model` flag. Pinned at the arg
 * builder, at `startPiRpcSession` through a fake spawn, and through the stream
 * adapter's fresh-session spawn.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { piRpcArgs, startPiRpcSession } from "../../src/core/agents/pi-rpc.js";
import {
  createStreamAdapter,
  type AdapterSocket,
} from "../../src/core/agents/stream-adapter.js";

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
});

describe("startPiRpcSession — the spawn line", () => {
  function capture(model?: string | null): string[] {
    let args: string[] = [];
    const spawn = ((_command: string, childArgs: string[]) => {
      args = childArgs;
      return new FakeChild();
    }) as never;
    startPiRpcSession({
      agent: "Ada",
      chatId: "chat_1",
      ...(model !== undefined ? { model } : {}),
      spawn,
      onFrames: () => {},
      onExit: () => {},
    });
    return args;
  }

  it("model set ⇒ --model <value>", () => {
    expect(capture("opencode-go/mimo-v2.6-flash")).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--model",
      "opencode-go/mimo-v2.6-flash",
    ]);
  });

  it("absent ⇒ exactly today's argv", () => {
    expect(capture(undefined)).toEqual(["--mode", "rpc", "--no-session"]);
  });

  it("cleared (null) ⇒ no flag, exactly today's argv", () => {
    expect(capture(null)).toEqual(["--mode", "rpc", "--no-session"]);
  });
});

describe("stream adapter — the model rides every fresh session", () => {
  function openWith(model?: string | null): string[][] {
    const socket = new FakeSocket();
    const calls: string[][] = [];
    const adapter = createStreamAdapter({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok",
      agent: "Ada",
      ...(model !== undefined ? { model } : {}),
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
    adapter.stop();
    return calls;
  }

  it("spawns with --model when the agent row has one", () => {
    expect(openWith("opencode-go/mimo-v2.6-flash")[0]).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--model",
      "opencode-go/mimo-v2.6-flash",
    ]);
  });

  it("spawns with no --model flag when absent or cleared", () => {
    expect(openWith(undefined)[0]).toEqual(["--mode", "rpc", "--no-session"]);
    expect(openWith(null)[0]).toEqual(["--mode", "rpc", "--no-session"]);
  });
});
