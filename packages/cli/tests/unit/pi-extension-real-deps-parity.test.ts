/**
 * The extension's standalone readers must agree with the CLI's real ones.
 *
 * `real-deps.ts` deliberately re-implements four small readers so the bundle
 * does not pull zod (1.24 MB → 145 KB, measured). That trade is only safe if a
 * divergence fails HERE, loudly, instead of confusing a user whose board "just
 * does not connect". This test imports the real modules — it is a test, so it
 * may be heavy.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getApiUrl, DEFAULT_API_URL } from "../../src/core/api-url.js";
import { readConfig } from "../../src/core/config.js";
import { PROTO_DIR as CORE_PROTO_DIR } from "../../src/core/types.js";
import { readProjectPointer } from "../../src/auth/project-pointer.js";
import {
  DEFAULT_API_URL as LOCAL_DEFAULT_API_URL,
  PROTO_DIR,
  apiUrlFromEnv,
  findProjectDir,
  normalizeApiUrl,
  readProjectBoard,
  readProjectConfig,
} from "../../src/pi-extension/real-deps.js";

const dirs: string[] = [];
const project = (config?: Record<string, unknown>, settings?: Record<string, unknown>): string => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ext-parity-"));
  dirs.push(dir);
  mkdirSync(join(dir, PROTO_DIR), { recursive: true });
  if (config !== undefined) {
    writeFileSync(join(dir, PROTO_DIR, "config.json"), JSON.stringify(config), "utf8");
  }
  if (settings !== undefined) {
    writeFileSync(join(dir, PROTO_DIR, "settings.json"), JSON.stringify(settings), "utf8");
  }
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("constants", () => {
  it("uses the same project directory name as the core", () => {
    expect(PROTO_DIR).toBe(CORE_PROTO_DIR);
  });

  it("uses the same default API URL as the core", () => {
    expect(LOCAL_DEFAULT_API_URL).toBe(DEFAULT_API_URL);
  });
});

describe("apiUrlFromEnv", () => {
  it("matches the core for the default, a trailing slash, and a bogus scheme", () => {
    // `getApiUrl()` reads process.env itself, so the comparison must set it —
    // passing an env object to the core would silently test the default.
    const saved = process.env.VIBEFLOW_API_URL;
    try {
      for (const value of [undefined, "https://example.test/", "file:///etc/passwd"]) {
        if (value === undefined) delete process.env.VIBEFLOW_API_URL;
        else process.env.VIBEFLOW_API_URL = value;
        expect(apiUrlFromEnv(process.env)).toBe(getApiUrl());
      }
    } finally {
      if (saved === undefined) delete process.env.VIBEFLOW_API_URL;
      else process.env.VIBEFLOW_API_URL = saved;
    }
  });
});

describe("readProjectConfig", () => {
  it("agrees with the core on a normal config", () => {
    const dir = project({ port: 41234, stream: { extension: false, input: "on" } });
    expect(readProjectConfig(dir).port).toBe(readConfig(dir).port);
    expect(readProjectConfig(dir).stream).toEqual(readConfig(dir).stream);
  });

  it("reports port 0 rather than guessing when the file is broken", () => {
    const dir = project();
    writeFileSync(join(dir, PROTO_DIR, "config.json"), "{not json", "utf8");
    expect(readProjectConfig(dir).port).toBe(0);
  });
});

describe("readProjectBoard", () => {
  it("agrees with the core pointer reader", () => {
    const dir = project(
      { port: 41234 },
      { workspace: { apiUrl: "https://app.example.test", id: "ws_1" } },
    );
    expect(readProjectBoard(dir)).toEqual(readProjectPointer(dir));
  });

  it("reads null when there is no pointer, exactly like the core", () => {
    const dir = project({ port: 41234 }, {});
    expect(readProjectBoard(dir)).toEqual(readProjectPointer(dir));
  });

  it("reads null for a malformed pointer instead of throwing", () => {
    const dir = project({ port: 41234 }, { workspace: { apiUrl: "https://x.test" } });
    expect(readProjectBoard(dir)).toBeNull();
  });
});

describe("resolveAuth", () => {
  it("mints a NON-EMPTY local token — the hello schema rejects an empty one", async () => {
    const dir = project({ port: 41234 });
    const { REAL_DEPS } = await import("../../src/pi-extension/real-deps.js");
    const { auth, token } = await REAL_DEPS.resolveAuth(dir);
    expect(auth.kind).toBe("local");
    expect(typeof token).toBe("string");
    expect((token ?? "").length).toBeGreaterThan(8);
  });

  it("refuses to attach a project linked to a different board", async () => {
    const dir = project({ port: 41234 }, { workspace: { apiUrl: "https://other.test", id: "ws_x" } });
    const { REAL_DEPS } = await import("../../src/pi-extension/real-deps.js");
    const { auth } = await REAL_DEPS.resolveAuth(dir);
    expect(auth.kind).toBe("unlinked");
  });
});

describe("findProjectDir", () => {
  it("finds the owner from a nested directory", () => {
    const dir = project({ port: 41234 });
    const nested = join(dir, "src", "deep");
    mkdirSync(nested, { recursive: true });
    expect(findProjectDir(nested)).toBe(dir);
  });

  it("returns null outside a project", () => {
    const dir = project();
    // No config.json written → not a vibeflow project.
    expect(findProjectDir(dir)).toBeNull();
  });
});

describe("normalizeApiUrl", () => {
  it("ignores the trailing slash and host casing the way the CLI does", () => {
    expect(normalizeApiUrl("HTTPS://App.Vibeflow.Tools/")).toBe(
      normalizeApiUrl("https://app.vibeflow.tools"),
    );
  });
});
