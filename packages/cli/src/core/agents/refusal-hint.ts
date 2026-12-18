/**
 * THE HINT UNDER AN AGENT REFUSAL — one map, chosen by the refusal CODE
 * (tickets nxh5kls4v7fecaji2wehp7sm and c7ajkzjswqkt3j0oxbc0ju6z).
 *
 * WHY A HINT IS MAPPED AND NOT GENERIC: `agents add` used to print the
 * duplicate-name line under EVERY registry refusal, so the correct and useful
 * `ORCHESTRATOR_EXISTS` refusal ("this board already has one") ended with an
 * explanation of identifiers — a confident answer to a question the user had not
 * asked, in the exact seconds they are learning the model. A hint earns its
 * second line by naming the way forward for THAT refusal.
 *
 * WHY IT LIVES IN ONE PLACE: the same defect was sitting one file over.
 * `core/agents/run.ts` carried its own if/else whose FALLBACK branch was the
 * duplicate-name sentence — right only because `addAgent` happened to be the
 * call that reached it. The moment `agents run` gained a path that answers
 * `AGENT_NOT_FOUND` (e.g. `--promote` on a name that does not exist), a missing
 * agent would have been explained as a naming conflict: the exact bug nxh5kls
 * fixed, reintroduced as a copy. Two implementations of "which hint" is two
 * answers, and one of them is always the stale one.
 *
 * THE RULE THE MAP ENFORCES: `Record<AgentErrorCode, string>` is COMPLETE, so
 * adding a code to `AGENT_ERROR_CODES` fails the type-check until somebody
 * writes the hint that belongs to it. A code this build does not know (a newer
 * board, a renamed code) gets {@link NEUTRAL_REFUSAL_HINT} — "this failed" —
 * never another refusal's explanation. Guessing a cause is worse than saying
 * nothing about it.
 */
import type { AgentErrorCode } from "@vibeflow-tools/shared";

/**
 * The hint for each code, in the words the user needs next.
 *
 * `AGENT_NAME_TAKEN` may keep the identifiers sentence: for that code it is the
 * true explanation. It must not appear anywhere else.
 */
export const AGENT_REFUSAL_HINT: Readonly<Record<AgentErrorCode, string>> = {
  AGENT_NAME_INVALID:
    "A name is 1–64 characters after trimming and cannot contain control characters — nothing was taken, the name itself was unusable.",
  AGENT_NAME_TAKEN:
    "Names are identifiers: an existing name means a different agent, not a second one.",
  ORCHESTRATOR_EXISTS:
    "One front door per board: `vibeflow agents promote <name>` demotes the current orchestrator and promotes its successor in the same write.",
  AGENT_NOT_FOUND:
    "`vibeflow agents list` shows the names this board knows — a name resolves on THIS board, never across boards.",
  AGENT_STREAMING:
    "Removal is manual and for inactive agents only: stop it (Ctrl-C in the agent's terminal), then remove it.",
  AGENT_ALREADY_LIVE:
    "One name is one agent: `vibeflow agents list` shows the session that holds it — stop that one (Ctrl-C in its terminal) or present a different `--name` here.",
  ASSIGNED_TO_OTHER:
    "That ticket already has an owner: pass `override` to claim it deliberately, or reassign the ticket first.",
  LOCAL_TEAM_FULL:
    "A local board runs one orchestrator + one worker and refuses a third; existing agents stay listed. Remove one (`vibeflow agents remove <name>`) or run a full team on the online board — https://app.vibeflow.tools.",
  AGENT_MODEL_INVALID:
    "A model is one token of 1–120 characters after trimming (provider/id, optionally :<thinking>), with no control characters or whitespace inside — set it with `vibeflow agents model <name> <model>`, or `--clear` for the harness default.",
};

/**
 * What an UNKNOWN code gets: one line that claims nothing.
 *
 * Not a silent empty string — a refusal with no second line reads like the CLI
 * was truncated — and emphatically not a guess at the cause.
 */
export const NEUTRAL_REFUSAL_HINT =
  "This refusal has no specific hint in this build — the message above is the whole explanation, and nothing was changed.";

/** The hint for a refusal code; the neutral line for anything unmapped. */
export function agentRefusalHint(code: string | undefined | null): string {
  if (typeof code !== "string") return NEUTRAL_REFUSAL_HINT;
  // OWN property, not a lookup through the prototype chain: `constructor`,
  // `toString` and `__proto__` are strings a caller can receive from a board,
  // and `map[key]` would hand back a function (or a prototype) that reads like
  // a hint. Found by this module's own test.
  if (!Object.hasOwn(AGENT_REFUSAL_HINT, code)) return NEUTRAL_REFUSAL_HINT;
  return (
    (AGENT_REFUSAL_HINT as Record<string, string>)[code] ?? NEUTRAL_REFUSAL_HINT
  );
}

/** The code a registry refusal carries, or undefined for anything else. */
export function agentRefusalCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
