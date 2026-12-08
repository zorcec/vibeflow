/**
 * `resolveExtensionTarget` — one case per skip reason, plus the two positive
 * legs. Every case is constructed by hand (no temp dirs, no fs, no clock):
 * the module is pure, and a pure module tested through I/O hides the very
 * thing under test.
 */
import { describe, expect, it } from "vitest";
import {
  localSocketUrl,
  onlineSocketUrl,
  readStreamConfig,
  resolveExtensionTarget,
  type ExtensionTargetInput,
} from "../../src/pi-extension/target.js";

const LOCAL = { kind: "local" } as const;
const SAAS = { kind: "saas", apiUrl: "https://app.example.test", workspaceId: "ws_1" } as const;

const base = (over: Partial<ExtensionTargetInput> = {}): ExtensionTargetInput => ({
  projectDir: "/tmp/project",
  mode: "tui",
  env: {},
  stream: undefined,
  auth: LOCAL,
  localPort: 41234,
  ...over,
});

describe("resolveExtensionTarget — skips", () => {
  it("never attaches from json", () => {
    const result = resolveExtensionTarget(base({ mode: "json" }));
    expect(result).toMatchObject({ ok: false, skip: "mode" });
  });

  it("never attaches from print", () => {
    const result = resolveExtensionTarget(base({ mode: "print" }));
    expect(result).toMatchObject({ ok: false, skip: "mode" });
  });

  it("treats rpc as interactive — the extension still serves a viewer", () => {
    expect(resolveExtensionTarget(base({ mode: "rpc" })).ok).toBe(true);
  });

  it("honours the env kill switch in any spelling a person types", () => {
    for (const value of ["off", "OFF", " 0 ", "false", "no"]) {
      expect(resolveExtensionTarget(base({ env: { VIBEFLOW_PI_EXTENSION: value } }))).toMatchObject({
        ok: false,
        skip: "env",
      });
    }
  });

  it("does not treat any other env value as a kill switch", () => {
    expect(resolveExtensionTarget(base({ env: { VIBEFLOW_PI_EXTENSION: "on" } })).ok).toBe(true);
    expect(resolveExtensionTarget(base({ env: { VIBEFLOW_PI_EXTENSION: "" } })).ok).toBe(true);
  });

  it("skips when no .vibeflow was found", () => {
    expect(resolveExtensionTarget(base({ projectDir: null }))).toMatchObject({
      ok: false,
      skip: "no-project",
    });
  });

  it("skips a project that pins a board it has no credential for", () => {
    const result = resolveExtensionTarget(base({ auth: { kind: "unlinked" } }));
    expect(result).toMatchObject({ ok: false, skip: "unlinked" });
    // The detail must name the fix, not just the state.
    if (!result.ok) expect(result.detail).toContain("vibeflow login");
  });

  it("skips when config says stream: false", () => {
    expect(resolveExtensionTarget(base({ stream: false }))).toMatchObject({
      ok: false,
      skip: "disabled",
    });
  });

  it("skips when config says stream.extension: false", () => {
    expect(resolveExtensionTarget(base({ stream: { extension: false } }))).toMatchObject({
      ok: false,
      skip: "disabled",
    });
  });

  it("skips a local attach when the board port is unknown instead of guessing one", () => {
    expect(resolveExtensionTarget(base({ localPort: undefined }))).toMatchObject({
      ok: false,
      skip: "no-project",
    });
  });
});

describe("resolveExtensionTarget — positive legs", () => {
  it("attaches to the local board, view-only by default", () => {
    const result = resolveExtensionTarget(base());
    expect(result).toEqual({
      ok: true,
      projectDir: "/tmp/project",
      target: "local",
      socketUrl: "ws://127.0.0.1:41234/api/stream/agent",
      input: "off",
    });
  });

  it("attaches to the hosted board under /api/v0", () => {
    const result = resolveExtensionTarget(base({ auth: SAAS }));
    expect(result).toEqual({
      ok: true,
      projectDir: "/tmp/project",
      target: "online",
      socketUrl: "wss://app.example.test/api/v0/stream/agent",
      input: "off",
    });
  });

  it("lets a project opt into typing without changing the default", () => {
    const result = resolveExtensionTarget(base({ stream: { input: "on" } }));
    expect(result.ok && result.input).toBe("on");
  });
});

describe("config normalisation and socket URLs", () => {
  it("treats an absent stream field as ON with input off", () => {
    expect(readStreamConfig(undefined)).toEqual({ extension: true, input: "off" });
  });

  it("treats a bare boolean as the extension switch", () => {
    expect(readStreamConfig(true)).toEqual({ extension: true, input: "off" });
    expect(readStreamConfig(false)).toEqual({ extension: false, input: "off" });
  });

  it("defaults a partial object to ON / view-only", () => {
    expect(readStreamConfig({})).toEqual({ extension: true, input: "off" });
    expect(readStreamConfig({ extension: true })).toEqual({ extension: true, input: "off" });
  });

  it("keeps the hosted path at v0 and tolerates a trailing slash", () => {
    expect(onlineSocketUrl("https://app.example.test/")).toBe(
      "wss://app.example.test/api/v0/stream/agent",
    );
    expect(onlineSocketUrl("http://localhost:3000")).toBe("ws://localhost:3000/api/v0/stream/agent");
  });

  it("builds the local path without a version segment", () => {
    expect(localSocketUrl(41234)).toBe("ws://127.0.0.1:41234/api/stream/agent");
  });
});
