/**
 * Harness VERSION on the row (P4-3; ticket dc9n0iwe09oijegsp9kriv1o).
 *
 * WHY EACH TEST EARNS ITS PLACE:
 *  1. **The version is extracted, not assumed.** Harnesses print banners
 *     (`pi 1.5.0 (node 22.11.0)`), and the row must carry `1.5.0` — not the
 *     banner, and not the first number it happens to see.
 *  2. **Unknown is a real answer.** No `pi`, a timeout, an exit code, an empty
 *     line: every one renders `unknown`. The acceptance line is explicit — a
 *     missing version must NEVER read as "up to date" or as a fabricated
 *     number, because a silent `0.0.0` would make drift undetectable.
 *  3. **Drift is only claimed when both sides are measured.** Unknown on either
 *     side is `unknown`, never `drift`: a fact we do not have is not a warning.
 *  4. **A probe never throws.** `agents run` must attach on a machine whose
 *     harness cannot answer, so every failure mode degrades to `null`.
 */
import { describe, expect, it } from "vitest";
import {
  UNKNOWN_HARNESS_VERSION,
  harnessVersionDrift,
  harnessVersionLabel,
  parseHarnessVersion,
  resolveHarnessVersion,
} from "../../src/core/agents/harness-version.js";

describe("parseHarnessVersion — extract the number, never invent one", () => {
  it("reads a bare version", () => {
    expect(parseHarnessVersion("1.5.0")).toBe("1.5.0");
  });

  it("reads a banner and keeps only the version", () => {
    expect(parseHarnessVersion("pi 1.5.0 (node 22.11.0)\n")).toBe("1.5.0");
  });

  it("drops the `v` spelling but keeps pre-release/build metadata", () => {
    expect(parseHarnessVersion("v0.29.0")).toBe("0.29.0");
    expect(parseHarnessVersion("0.29.0-beta.3")).toBe("0.29.0-beta.3");
    expect(parseHarnessVersion("2.0.0+build.7")).toBe("2.0.0+build.7");
  });

  it("answers null for everything that is not a version", () => {
    expect(parseHarnessVersion(null)).toBeNull();
    expect(parseHarnessVersion(undefined)).toBeNull();
    expect(parseHarnessVersion("")).toBeNull();
    expect(parseHarnessVersion("pi (unknown build)")).toBeNull();
    expect(parseHarnessVersion("1.5")).toBeNull();
    // A date like 2026.12.12 IS semver-shaped; the point of the next line is
    // that the parser only ever answers from a match, never from a default.
    expect(parseHarnessVersion("no digits here")).toBeNull();
  });

  it("caps at the row schema's 120 characters instead of overflowing it", () => {
    const long = `1.2.3+${"a".repeat(200)}`;
    const parsed = parseHarnessVersion(long);
    expect(parsed).not.toBeNull();
    expect(parsed?.length).toBe(120);
  });
});

describe("harnessVersionLabel — absent reads as unknown", () => {
  it("prints the version when the row has one", () => {
    expect(harnessVersionLabel("1.5.0")).toBe("1.5.0");
    expect(harnessVersionLabel(" 1.5.0 ")).toBe("1.5.0");
  });

  it("prints `unknown`, never a number, when the row has none", () => {
    expect(harnessVersionLabel(null)).toBe(UNKNOWN_HARNESS_VERSION);
    expect(harnessVersionLabel(undefined)).toBe(UNKNOWN_HARNESS_VERSION);
    expect(harnessVersionLabel("")).toBe(UNKNOWN_HARNESS_VERSION);
    expect(harnessVersionLabel("   ")).toBe(UNKNOWN_HARNESS_VERSION);
    // The acceptance line, spelled as an assertion: an absent version is not
    // evidence of a current one.
    expect(harnessVersionLabel(null)).not.toBe("up to date");
  });
});

describe("harnessVersionDrift — a warning only when both sides are measured", () => {
  it("matches when the row and this machine agree", () => {
    expect(harnessVersionDrift("1.5.0", "1.5.0")).toBe("match");
  });

  it("drifts when they disagree", () => {
    expect(harnessVersionDrift("1.5.0", "1.6.2")).toBe("drift");
  });

  it("is unknown — not drift — when either side is unmeasured", () => {
    expect(harnessVersionDrift(null, "1.6.2")).toBe("unknown");
    expect(harnessVersionDrift("1.5.0", null)).toBe("unknown");
    expect(harnessVersionDrift(null, null)).toBe("unknown");
    expect(harnessVersionDrift("", "  ")).toBe("unknown");
  });
});

describe("resolveHarnessVersion — a probe that cannot break the caller", () => {
  it("parses the injected command output", () => {
    expect(resolveHarnessVersion({ runVersionCommand: () => "pi 1.5.0" })).toBe(
      "1.5.0",
    );
  });

  it("answers null when the harness printed nothing usable", () => {
    expect(resolveHarnessVersion({ runVersionCommand: () => null })).toBeNull();
    expect(resolveHarnessVersion({ runVersionCommand: () => "" })).toBeNull();
    expect(
      resolveHarnessVersion({ runVersionCommand: () => "command not found" }),
    ).toBeNull();
  });

  it("answers null instead of throwing when the probe itself fails", () => {
    expect(
      resolveHarnessVersion({
        runVersionCommand: () => {
          throw new Error("spawn pi ENOENT");
        },
      }),
    ).toBeNull();
  });

  it("runs a REAL bounded probe by default and never fabricates a version", () => {
    // The seam is what the CLI uses the same way: no injected command here. On a
    // machine with `pi` this is the real number; on one without, null. Either
    // answer is legal — a made-up version is not.
    const version = resolveHarnessVersion();
    if (version !== null) {
      expect(version).toMatch(/^\d+\.\d+\.\d+/);
    }
  });
});
