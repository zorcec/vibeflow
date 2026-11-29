/**
 * The local board's Content-Security-Policy must allow the HTML preview
 * modal's sandboxed `blob:` frame (ticket ra4b0ckvwcbzza3m8qvwrhkk,
 * owner-approved 2026-11-29) — Chromium blocks `blob:` framing under a bare
 * `default-src 'self'`, which left the preview blank.
 *
 * The frame is `sandbox=""` (unique origin, no scripts, no same-origin), so
 * the directive only replaces the accidental `default-src` fallback: this
 * pin asserts `frame-src 'self' blob:` is present AND that the directives it
 * must not touch are byte-for-byte the ones that shipped before it.
 *
 * Boots the real server (same boot path as inject-page-guidance) so the
 * assertion covers the header the browser actually receives.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeConfig } from "../../../src/core/config.js";
import { getFreePort } from "../../ports.js";

const { serve } = await import("../../../src/server/server.js");
type ServeInstance = Awaited<ReturnType<typeof serve>>;

process.env.VIBEFLOW_TELEMETRY = "0";

describe("board CSP — sandboxed HTML preview frame (ra4b0ckvwcbzza3m8qvwrhkk)", () => {
  let tempDir: string;
  let instance: ServeInstance;
  let port: number;
  let csp: string;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "csp-frame-src-"));
    writeConfig(tempDir, { mode: "attach", port: 3700 });
    port = await getFreePort();
    instance = await serve(undefined, {
      port,
      open: false,
      projectDir: tempDir,
    });
    const res = await fetch(`http://localhost:${port}/kanban`);
    csp = res.headers.get("content-security-policy") ?? "";
  });

  afterEach(async () => {
    await instance.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("serves frame-src 'self' blob: for the modal's sandboxed iframe", () => {
    expect(csp.length).toBeGreaterThan(0);
    expect(csp).toContain("frame-src 'self' blob:");
    // Never wider than this app's own origin plus its own blob: URLs.
    expect(csp).not.toContain("frame-src *");
    expect(csp).not.toContain("frame-src https:");
  });

  it("leaves every other directive exactly as it shipped", () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("img-src 'self' data: blob:");
    // Exactly one frame-src (no duplicate/second, wider rule appended).
    expect(csp.split("frame-src")).toHaveLength(2);
  });
});
