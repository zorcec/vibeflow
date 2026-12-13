/**
 * One map decides the hint under an agent refusal (ticket c7ajkzjswqkt3j0oxbc0ju6z).
 *
 * The defect: hints were implemented TWICE — `AGENTS_ADD_HINT` in `index.ts` and
 * an if/else in `core/agents/run.ts` whose DEFAULT branch was the duplicate-name
 * sentence. That default was right only while `addAgent` was the only caller that
 * could reach it. The first path that answered anything else (a missing agent, a
 * streaming one) would have explained it as a naming conflict — the exact
 * wrong-hint bug `nxh5kls` fixed, sitting one file over and correct by luck.
 *
 * What is pinned here, in both directions:
 *  1. every `AgentErrorCode` has its OWN hint, and no code's hint is another
 *     code's sentence (the duplicate-name line under a missing agent is the bug);
 *  2. an UNKNOWN code — a newer board, a renamed code — gets the neutral
 *     "this failed" line, never a guess;
 *  3. `agents run`'s refusal builder reads that map, so ANY code it can carry is
 *     explained by its code rather than by whichever branch happens to be last.
 *
 * The behavioural proof that the CLI prints them is
 * `tests/e2e/agents-add-refusal-hint.test.ts` (spawned binary, both `agents add`
 * and `agents run`); this file pins the decision itself, which is where the
 * drift was.
 */
import { describe, expect, it } from "vitest";
import { AGENT_ERROR_CODES } from "@vibeflow-tools/shared";
import {
  AGENT_REFUSAL_HINT,
  NEUTRAL_REFUSAL_HINT,
  agentRefusalCode,
  agentRefusalHint,
} from "../../src/core/agents/refusal-hint.js";
import { registryRefusal } from "../../src/core/agents/run.js";
import { AgentRegistryError } from "../../src/core/agents/registry.js";

/** The sentence that belongs to ONE code and must never leak to another. */
const IDENTIFIERS_HINT = AGENT_REFUSAL_HINT.AGENT_NAME_TAKEN;

describe("one hint per code, and every code has one", () => {
  it("the map is COMPLETE — a new AgentErrorCode cannot ship hintless", () => {
    // Complete by type (`Record<AgentErrorCode, string>`), restated at runtime so
    // a cast or a `Partial` creeping back in fails here rather than in a refusal.
    for (const code of AGENT_ERROR_CODES) {
      expect(typeof AGENT_REFUSAL_HINT[code], `no hint for ${code}`).toBe(
        "string",
      );
      expect(AGENT_REFUSAL_HINT[code].trim().length).toBeGreaterThan(20);
    }
    expect(Object.keys(AGENT_REFUSAL_HINT).sort()).toEqual(
      [...AGENT_ERROR_CODES].sort(),
    );
  });

  it("the duplicate-name sentence belongs to AGENT_NAME_TAKEN ONLY", () => {
    for (const code of AGENT_ERROR_CODES) {
      if (code === "AGENT_NAME_TAKEN") continue;
      expect(
        AGENT_REFUSAL_HINT[code],
        `${code} carried the identifiers line`,
      ).not.toBe(IDENTIFIERS_HINT);
      expect(AGENT_REFUSAL_HINT[code]).not.toContain("Names are identifiers");
    }
    // …and the code that IS a naming conflict keeps the explanation that fits it.
    expect(AGENT_REFUSAL_HINT.AGENT_NAME_TAKEN).toContain(
      "Names are identifiers",
    );
  });

  it("every hint names a way forward, and no two codes share a sentence", () => {
    const hints = AGENT_ERROR_CODES.map((code) => AGENT_REFUSAL_HINT[code]);
    expect(new Set(hints).size).toBe(hints.length);
    for (const code of AGENT_ERROR_CODES) {
      // A hint earns its second line by naming a command or an act. A sentence
      // that says nothing actionable is the generic hint this ticket removed.
      expect(AGENT_REFUSAL_HINT[code], `${code} names no way forward`).toMatch(
        /vibeflow |Ctrl-C|1–64|not a second one|override/,
      );
    }
  });
});

describe("an unknown code never borrows someone else's hint", () => {
  it("a code this build does not know gets the neutral line", () => {
    // A newer board can answer a code this CLI was not built with; the refusal
    // must say "this failed", not guess what it was.
    expect(agentRefusalHint("AGENT_SOMETHING_NEW")).toBe(NEUTRAL_REFUSAL_HINT);
    expect(agentRefusalHint(undefined)).toBe(NEUTRAL_REFUSAL_HINT);
    expect(agentRefusalHint(null)).toBe(NEUTRAL_REFUSAL_HINT);
    expect(NEUTRAL_REFUSAL_HINT).not.toContain("Names are identifiers");
  });

  it("inherited Object properties are not codes", () => {
    // `constructor` / `toString` are not refusals — a lookup by index would hand
    // back a function (or a string) that reads like a hint.
    for (const key of [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(agentRefusalHint(key), key).toBe(NEUTRAL_REFUSAL_HINT);
    }
  });

  it("reads the code off a refusal, and nothing off anything else", () => {
    expect(agentRefusalCode(new AgentRegistryError("AGENT_STREAMING", "x"))).toBe(
      "AGENT_STREAMING",
    );
    expect(agentRefusalCode(new Error("no code"))).toBeUndefined();
    expect(agentRefusalCode(null)).toBeUndefined();
  });
});

describe("agents run's refusal builder reads the same map", () => {
  /** The refusal `agents run` answers for a registry error carrying `code`. */
  function runRefusal(code: string): { code: string; suggestion: string } {
    const refusal = registryRefusal(
      new AgentRegistryError(code as never, `${code} happened.`),
    );
    expect(refusal, `${code} produced no refusal`).not.toBeNull();
    return { code: refusal!.code, suggestion: refusal!.suggestion ?? "" };
  }

  it("a NAMING refusal carries the identifiers line", () => {
    const refusal = runRefusal("AGENT_NAME_TAKEN");
    expect(refusal.code).toBe("AGENT_NAME_TAKEN");
    expect(refusal.suggestion).toBe(IDENTIFIERS_HINT);
  });

  it("a MISSING agent is not explained as a naming conflict", () => {
    // THE LATENT BUG: this branch used to fall through to the identifiers line.
    const refusal = runRefusal("AGENT_NOT_FOUND");
    expect(refusal.code).toBe("AGENT_NOT_FOUND");
    expect(refusal.suggestion).toBe(AGENT_REFUSAL_HINT.AGENT_NOT_FOUND);
    expect(refusal.suggestion).not.toContain("Names are identifiers");
  });

  it("EVERY code gets its own hint — no branch, no default", () => {
    for (const code of AGENT_ERROR_CODES) {
      const refusal = runRefusal(code);
      expect(refusal.code, "the code travels unchanged").toBe(code);
      expect(refusal.suggestion, code).toBe(AGENT_REFUSAL_HINT[code]);
    }
  });

  it("an unknown code from a newer board gets the neutral line, not a guess", () => {
    const refusal = runRefusal("AGENT_FROM_THE_FUTURE");
    expect(refusal.suggestion).toBe(NEUTRAL_REFUSAL_HINT);
    expect(refusal.suggestion).not.toContain("Names are identifiers");
  });
});
