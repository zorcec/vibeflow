/**
 * Harness version detection (P4-3; ticket dc9n0iwe09oijegsp9kriv1o).
 *
 * WHY THIS EXISTS. A row already says `harness: "pi"`; that names WHICH harness,
 * never WHICH VERSION, so an agent on an older pi fails in ways nobody can see
 * from the board ("it just does not answer"). The version is what makes drift
 * observable — "Ada, pi 1.5.0" beside "Bo, pi 1.6.2" is the whole point.
 *
 * THREE RULES, and each one is a test:
 *  1. **A version is a ROW FACT, not presence.** It is stored on the row with
 *     `name`/`role` (ADR-0008: a row is the durable identity; presence is
 *     computed at read time). Nothing here writes, refreshes or interprets
 *     `live`, and no surface may treat a stale version as "this agent is gone".
 *  2. **Unknown is a first-class answer.** No `pi` on PATH, a probe that times
 *     out, a `--version` that prints nothing recognisable: the answer is `null`
 *     and every rendering says `unknown`. NEVER a fabricated number and NEVER
 *     "up to date" — an absent version is not evidence of a current one.
 *  3. **A probe never breaks the caller.** `agents run` must attach even when
 *     the harness cannot be asked; detection failure degrades the row to
 *     `null`, it does not throw.
 *
 * The probe is bounded and injection-friendly: `exec` is a seam so the unit
 * suite never spawns a real process, and the default is a 3 s `spawnSync` that
 * returns `null` on any failure (ENOENT, timeout, non-zero exit).
 */
import { spawnSync } from "node:child_process";

/** The word every surface prints when a row carries no usable version. */
export const UNKNOWN_HARNESS_VERSION = "unknown";

/** Longest version string the shared row schema accepts (schema is authoritative). */
const MAX_VERSION_LENGTH = 120;

/**
 * A semver-shaped token: `1.5.0`, `v1.5.0`, `0.29.0-beta.3`, `2.0.0+build.7`.
 *
 * Deliberately tolerant: harnesses print banners (`pi 1.5.0 (node 22.11.0)`),
 * so the version is EXTRACTED rather than assumed to be the whole line. What it
 * will not do is invent one — no match means `null`, never `0.0.0`.
 */
const VERSION_TOKEN = /\bv?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/;

/**
 * The version out of raw `--version` output, or `null` when there is none.
 *
 * Pure: the caller passes whatever the harness printed and gets the same answer
 * every time. Both streams are searched because harnesses disagree about which
 * one a banner belongs on.
 */
export function parseHarnessVersion(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const match = VERSION_TOKEN.exec(raw);
  if (match === null) return null;
  // `v` prefix is a spelling of the same version; the row stores the number.
  const value = match[0].replace(/^v/, "");
  return value.length > MAX_VERSION_LENGTH
    ? value.slice(0, MAX_VERSION_LENGTH)
    : value;
}

/** How a version renders: the value when known, `unknown` when it is not. */
export function harnessVersionLabel(version: string | null | undefined): string {
  if (typeof version !== "string") return UNKNOWN_HARNESS_VERSION;
  const trimmed = version.trim();
  return trimmed === "" ? UNKNOWN_HARNESS_VERSION : trimmed;
}

/**
 * Whether a row's recorded version has drifted from the harness running HERE.
 *
 * `unknown` on either side is NOT drift: a row with no version is unmeasured,
 * and a machine with no `pi` cannot compare. Answering "drift" there would turn
 * a missing fact into a loud, false alarm — the exact failure the acceptance
 * line forbids ("a missing version renders unknown, never up to date" — and,
 * symmetrically, never "outdated").
 */
export function harnessVersionDrift(
  recorded: string | null | undefined,
  current: string | null | undefined,
): "match" | "drift" | "unknown" {
  if (harnessVersionLabel(recorded) === UNKNOWN_HARNESS_VERSION) return "unknown";
  if (harnessVersionLabel(current) === UNKNOWN_HARNESS_VERSION) return "unknown";
  return harnessVersionLabel(recorded) === harnessVersionLabel(current)
    ? "match"
    : "drift";
}

export interface HarnessVersionDeps {
  /** Test seam: returns the raw `--version` output (or null when unavailable). */
  runVersionCommand?: () => string | null;
}

/** The default probe: `pi --version`, bounded, silent, never throwing. */
function defaultRunVersionCommand(): string | null {
  try {
    const result = spawnSync("pi", ["--version"], {
      encoding: "utf8",
      timeout: 3000,
      // No shell: the binary is the harness, not a string a caller composed.
      shell: false,
    });
    // A probe that could not run (ENOENT), timed out (SIGTERM) or failed is
    // UNKNOWN — not an error the attach path has to handle.
    if (result.error !== undefined && result.error !== null) return null;
    if (result.status !== 0) return null;
    const out = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
    return out === "" ? null : out;
  } catch {
    return null;
  }
}

/**
 * Detect the harness version running on this machine.
 *
 * Returns `null` rather than throwing for every failure mode, because every
 * caller here is a path that must keep working (an attach, a listing).
 */
export function resolveHarnessVersion(
  deps: HarnessVersionDeps = {},
): string | null {
  const run = deps.runVersionCommand ?? defaultRunVersionCommand;
  let raw: string | null;
  try {
    raw = run();
  } catch {
    return null;
  }
  return parseHarnessVersion(raw);
}
