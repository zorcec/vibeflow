/**
 * The one attach per project (child 2 — the `STREAM_EXTENSION_ATTACHED` guard).
 *
 * THE COLLISION THIS PREVENTS: a pi session that streamed itself (the extension)
 * and `vibeflow agents chat` in the same project would register two agents that
 * both claim to serve the same human's session — one of them pointing at a
 * session nobody is looking at. The plan called it out (§6.2.1) and it is the
 * one case where "just let both run" is wrong rather than merely redundant.
 *
 * WHY A PID FILE AND NOT A ROSTER READ: the extension and the CLI are different
 * processes, and the roster is a network hop that can be down, slow, or scoped
 * to another board. `.vibeflow/pi-extension.lock` is local, instant, and cannot
 * lie about a process that is on THIS machine. A remote `agents chat --online`
 * from another laptop is not this guard's business.
 *
 * A STALE LOCK IS NOT A LOCK: a dead pid (crashed pi, rebooted box, pid reuse
 * by an unrelated program) is removed on read, so a ghost never blocks a real
 * attach. `pid === process.pid` is a no-op case (the extendion reading its own).
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROTO_DIR } from "./real-deps.js";

export interface ExtensionLock {
  /** The pi process that holds the attach. */
  pid: number;
  /** The agent name it registered, for the refusal message. */
  agent: string;
  /** ISO timestamp, for anyone reading the file by hand. */
  at: string;
}

/** `<projectDir>/.vibeflow/pi-extension.lock`. */
export function extensionLockPath(projectDir: string): string {
  return join(projectDir, PROTO_DIR, "pi-extension.lock");
}

/** Record that this process holds the attach. Best-effort: never throws. */
export function writeExtensionLock(projectDir: string, lock: Omit<ExtensionLock, "at">): void {
  try {
    writeFileSync(extensionLockPath(projectDir), `${JSON.stringify({ ...lock, at: new Date().toISOString() })}\n`, "utf8");
  } catch {
    /* the guard degrades to "no lock" — it must never break an attach */
  }
}

/** True when a pid exists on this machine. Signal 0 only asks. */
function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The live lock, or `null`. A dead holder's file is removed on read, so the
 * next attach starts clean without anybody clearing it by hand.
 */
export function readExtensionLock(projectDir: string): ExtensionLock | null {
  const path = extensionLockPath(projectDir);
  if (!existsSync(path)) return null;
  let parsed: Partial<ExtensionLock>;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ExtensionLock>;
  } catch {
    rmSync(path, { force: true });
    return null;
  }
  const pid = parsed.pid;
  if (typeof pid !== "number" || !isAlive(pid)) {
    rmSync(path, { force: true });
    return null;
  }
  return { pid, agent: typeof parsed.agent === "string" ? parsed.agent : "", at: typeof parsed.at === "string" ? parsed.at : "" };
}

/** Remove the lock — only when this process owns it, so a survivor keeps its claim. */
export function clearExtensionLock(projectDir: string, pid: number): void {
  const current = readExtensionLock(projectDir);
  if (current === null || current.pid !== pid) return;
  try {
    rmSync(extensionLockPath(projectDir), { force: true });
  } catch {
    /* a leftover file is re-checked (and removed) on the next read */
  }
}
