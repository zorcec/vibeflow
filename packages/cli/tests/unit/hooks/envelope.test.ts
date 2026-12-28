/**
 * Envelope v2 drift pin (ADR-0007): only `core/hooks/envelope.ts` may
 * version a hook envelope, and only `core/hooks/emit.ts` may call its
 * builder.
 *
 * The pure builder shape assertions that used to live here were removed
 * under the behavioral-only testing policy (owner directive 2026-12-28);
 * this real-filesystem source guard stays because it enforces the ADR
 * invariant that no second assembly point can appear.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// tests/unit/hooks/ → packages/cli/src
const SRC_DIR = join(HERE, "..", "..", "..", "src");

describe("hook envelope assembly point", () => {
  it("drift pin: only envelope.ts versions an envelope; only emit.ts calls the builder", () => {
    const versionedOutside: string[] = [];
    const buildersOutside: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(path);
          continue;
        }
        if (!entry.name.endsWith(".ts")) continue;
        // Generated bundles embed unrelated third-party state (including
        // their own `schemaVersion` keys) — they are build output, not a
        // second envelope assembly point.
        if (entry.name.endsWith(".gen.ts")) continue;
        const isEnvelope = path.endsWith(join("core", "hooks", "envelope.ts"));
        const isEmit = path.endsWith(join("core", "hooks", "emit.ts"));
        // Public authoring shell (ADR-0007): src/hooks.ts declares the
        // envelope SHAPE for hook authors (including the schemaVersion
        // field type) but never assembles one — the builder ban below
        // stays absolute, so this allowlist cannot hide a second assembly
        // point. Parity with core is compile-pinned in hooks.ts.
        const isPublicShell = path.endsWith(join("src", "hooks.ts"));
        const isTest = path.endsWith(".test.ts");
        const text = readFileSync(path, "utf8");
        if (/schemaVersion\s*:/.test(text) && !isEnvelope && !isPublicShell) {
          versionedOutside.push(path);
        }
        if (/buildHookEnvelope\s*\(/.test(text) && !isEnvelope && !isEmit && !isTest) {
          buildersOutside.push(path);
        }
      }
    };
    walk(SRC_DIR);
    expect(versionedOutside).toEqual([]);
    expect(buildersOutside).toEqual([]);
  });
});
