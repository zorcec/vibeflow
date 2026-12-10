/**
 * The drift alarm for `src/pi-extension/pi-api.ts` (child 3 of "keep going").
 *
 * WHY THIS EXISTS: the extension compiles against a HAND-WRITTEN subset of pi's
 * extension API (decision D3 — the real package is a ~158 MB devDependency). A
 * subset compiles forever, even after pi renames the thing it models. Two
 * specific assumptions are load-bearing and silent when they break:
 *
 *   1. `sendUserMessage(content, options?)` exists — the only way board input
 *      reaches a running session.
 *   2. Streaming text arrives as `assistantMessageEvent.delta` deltas — reading
 *      it as cumulative text produced EMPTY frames for every token and looked
 *      exactly like "streaming is broken" (it cost a full debugging round).
 *
 * The alarm is cheap: read pi's own `types.d.ts` and assert those two shapes are
 * still declared. It skips cleanly when pi is not installed, because a machine
 * without pi cannot drift.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** This test lives in `<pkg>/tests/e2e/`, so the package root is two up. */
const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const HAS_PI = spawnSync("pi", ["--version"], { encoding: "utf8" }).status === 0;
const PI_VERSION = HAS_PI ? spawnSync("pi", ["--version"], { encoding: "utf8" }).stdout.trim() : "";

/** The installed pi package root, from `npm root -g`. */
function piPackageDir(): string | null {
  const root = spawnSync("npm", ["root", "-g"], { encoding: "utf8" });
  if (root.status !== 0) return null;
  const dir = join(root.stdout.trim(), "@earendil-works", "pi-coding-agent");
  return existsSync(dir) ? dir : null;
}

/** `.../dist/core/extensions/types.d.ts` — the extension event surface. */
function piTypesPath(): string | null {
  const dir = piPackageDir();
  if (dir === null) return null;
  const candidate = join(dir, "dist", "core", "extensions", "types.d.ts");
  return existsSync(candidate) ? candidate : null;
}

/** The AI SDK's event types — where the incremental text delta is declared. */
function piAiTypesPath(): string | null {
  const dir = piPackageDir();
  if (dir === null) return null;
  const candidate = join(dir, "node_modules", "@earendil-works", "pi-ai", "dist", "types.d.ts");
  return existsSync(candidate) ? candidate : null;
}

describe.skipIf(!HAS_PI)("pi extension API drift", () => {
  it("pi is still on the major version this extension was written against", () => {
    // A major bump is the signal to re-read pi's docs and this subset together,
    // not a reason to panic: the assertion names the file to look at.
    expect(
      PI_VERSION,
      `pi ${PI_VERSION} is a different major than the 1.x this extension was built ` +
        "against — re-check src/pi-extension/pi-api.ts against pi's docs/extensions.md",
    ).toMatch(/^1\./);
  });

  it("still declares sendUserMessage and the incremental assistant delta", () => {
    const path = piTypesPath();
    if (path === null) {
      // Not a failure: a global-install layout we cannot read means the e2e legs
      // (which run real pi) remain the alarm. Say so instead of pretending.
      expect(path, "pi types not readable — the real-pi e2e legs cover this machine").toBeNull();
      return;
    }
    const types = readFileSync(path, "utf8");
    // 1. The input path: the only way a board line reaches a running session.
    expect(types).toContain("sendUserMessage(");
    // 2. The streaming path: the event that carries assistant text.
    expect(types).toContain("assistantMessageEvent");

    // 3. The INCREMENTAL shape nextDelta relies on. It lives in the AI SDK's
    // types, one package deeper; when it is unreadable the real-pi e2e legs are
    // the alarm, so say that instead of failing on a layout detail.
    const aiPath = piAiTypesPath();
    if (aiPath === null) {
      expect(aiPath, "pi-ai types not readable — the real-pi e2e legs cover this machine").toBeNull();
      return;
    }
    const aiTypes = readFileSync(aiPath, "utf8");
    expect(aiTypes).toContain('type: "text_delta"');
    expect(aiTypes).toMatch(/delta\??:/);
  });

  it("declares isIdle on the CONTEXT, not on the extension API", () => {
    // The bug this pins (ticket pcfir5slreso7mcw6jiqgo7e): the extension read
    // `api.isIdle?.()`, which is `undefined` in real pi, so a line typed while
    // the agent was mid-turn was sent without `deliverAs` and pi threw "Agent is
    // already processing" into the session. A unit test cannot catch that — it
    // asserts against our own vendored types. This reads pi's.
    const path = piTypesPath();
    if (path === null) {
      expect(path, "pi types not readable — the real-pi e2e legs cover this machine").toBeNull();
      return;
    }
    const blocks = interfaceBlocks(readFileSync(path, "utf8"));
    // `isIdle()` must exist somewhere in the surface (the probe is real) …
    expect(blocks.get("ExtensionContext") ?? "").toMatch(/isIdle\s*\(\s*\)\s*:/);
    // … and must NOT be a member of the API object the factory receives.
    const api = blocks.get("ExtensionAPI") ?? blocks.get("PiExtensionApi") ?? "";
    expect(api, "ExtensionAPI is gone — re-read pi's types before trusting pi-api.ts").not.toBe("");
    expect(api).not.toMatch(/isIdle/);

    // The vendored subset must agree. Without this half, re-adding
    // `isIdle?()` to PiExtensionApi compiles clean and the production bug
    // returns silently (nothing else reads pi's file).
    const ours = interfaceBlocks(readFileSync(join(PACKAGE_ROOT, "src", "pi-extension", "pi-api.ts"), "utf8"));
    expect(ours.get("ExtensionContext") ?? "", "our ExtensionContext lost isIdle").toMatch(/isIdle/);
    expect(ours.get("PiExtensionApi") ?? "", "our PiExtensionApi must NOT declare isIdle").not.toMatch(/isIdle/);
  });
});

/**
 * Split a `.d.ts` into `interface Name { … }` bodies, brace-matched. Enough for
 * the ownership check above; a declaration-file parser would be a dependency
 * to keep for one assertion.
 */
function interfaceBlocks(source: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /(?:export\s+)?interface\s+(\w+)(?:<[^>]*>)?\s*(?:extends[^{]+)?\{/g;
  for (const match of source.matchAll(re)) {
    const name = match[1];
    if (name === undefined) continue;
    let depth = 1;
    let i = (match.index ?? 0) + match[0].length;
    const start = i;
    for (; i < source.length && depth > 0; i += 1) {
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}") depth -= 1;
    }
    out.set(name, source.slice(start, i - 1));
  }
  return out;
}
