/**
 * The one-attach lock (decision D2): `agents chat` refuses when a pi session
 * already streams this project. Local, instant, and honest about dead pids —
 * the roster would be a network hop that can be down or scoped elsewhere.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearExtensionLock,
  extensionLockPath,
  readExtensionLock,
  writeExtensionLock,
} from "../../src/pi-extension/lock.js";

const dirs: string[] = [];
const project = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "pi-lock-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".vibeflow"), { recursive: true });
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("extension lock", () => {
  it("reads back what was written, with the holder's identity", () => {
    const dir = project();
    writeExtensionLock(dir, { pid: process.pid, agent: "pi-1" });
    expect(readExtensionLock(dir)).toMatchObject({ pid: process.pid, agent: "pi-1" });
  });

  it("treats a dead holder as no lock and removes the file", () => {
    const dir = project();
    writeFileSync(extensionLockPath(dir), JSON.stringify({ pid: 999_999, agent: "pi-dead" }), "utf8");
    expect(readExtensionLock(dir)).toBeNull();
    expect(readExtensionLock(dir)).toBeNull(); // second read: file gone, still null
  });

  it("removes a corrupt file instead of blocking the next attach", () => {
    const dir = project();
    writeFileSync(extensionLockPath(dir), "{not json", "utf8");
    expect(readExtensionLock(dir)).toBeNull();
  });

  it("clears only the caller's own lock", () => {
    const dir = project();
    writeExtensionLock(dir, { pid: process.pid, agent: "pi-mine" });
    clearExtensionLock(dir, process.pid + 1); // someone else's claim
    expect(readExtensionLock(dir)).toMatchObject({ agent: "pi-mine" });
    clearExtensionLock(dir, process.pid);
    expect(readExtensionLock(dir)).toBeNull();
  });

  it("is a no-op when there is nothing to clear", () => {
    const dir = project();
    expect(() => clearExtensionLock(dir, process.pid)).not.toThrow();
    expect(readExtensionLock(dir)).toBeNull();
  });

  it("survives an unwritable directory without breaking the attach", () => {
    const dir = project();
    rmSync(join(dir, ".vibeflow"), { recursive: true, force: true });
    expect(() => writeExtensionLock(dir, { pid: process.pid, agent: "pi-1" })).not.toThrow();
    expect(readExtensionLock(dir)).toBeNull();
  });
});
