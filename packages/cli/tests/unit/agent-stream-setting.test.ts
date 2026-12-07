/**
 * The streaming default (owner decision 2026-12-07: on by default, opt out).
 *
 * The truth table is the whole contract, so it is tested as one — a person's
 * explicit choice must beat the file, the file must beat the default, and a
 * missing value must mean ON (an existing project that never opted out keeps
 * streaming, which is what "on by default" has to mean to be true).
 */
import { describe, it, expect } from "vitest";
import { nextStoredStream, resolveStreamEnabled } from "../../src/core/agent-stream-setting.js";

describe("streaming is on unless somebody says otherwise", () => {
  it("defaults ON when nothing is stored and no flag was given", () => {
    expect(resolveStreamEnabled({ stored: undefined, flag: undefined })).toBe(true);
  });

  it("honours a stored opt-out", () => {
    expect(resolveStreamEnabled({ stored: false, flag: undefined })).toBe(false);
  });

  it("lets one run override the stored choice either way", () => {
    expect(resolveStreamEnabled({ stored: false, flag: true })).toBe(true);
    expect(resolveStreamEnabled({ stored: true, flag: false })).toBe(false);
  });

  it("persists only an explicit flag, never the default", () => {
    expect(nextStoredStream(undefined)).toBeUndefined();
    expect(nextStoredStream(true)).toBe(true);
    expect(nextStoredStream(false)).toBe(false);
  });
});
