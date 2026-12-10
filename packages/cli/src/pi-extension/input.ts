/**
 * Board input → the running pi session (child C).
 *
 * THE WHOLE TRICK, AND WHY IT IS SAFE: `pi.sendUserMessage(text)` injects a
 * user message into the session pi ALREADY has — no second process, no second
 * model context (verified in `docs/extensions.md`; the message follows the
 * ordinary input path). That is the difference between this extension and the
 * `agents chat` adapter, which must spawn a fresh `pi --mode rpc`.
 *
 * THE THREE WAYS THIS CAN GO WRONG, each handled rather than hoped over:
 *  1. **The project is view-only** (`input: "off"`, the default). A board
 *     member must not be able to type into a session this machine started
 *     for a plugin; the line is dropped with a named reason, never sent.
 *  2. **The session is busy.** `sendUserMessage` THROWS for a streaming
 *     session unless `deliverAs` is passed (verified in `agent-session.js`):
 *     "Agent is already processing. Specify streamingBehavior ('steer' or
 *     'followUp')". It returns `void`, so a caller cannot "try and read the
 *     result" — only catch.
 *
 *     THE LESSON PAID FOR IN PRODUCTION (ticket pcfir5slreso7mcw6jiqgo7e):
 *     idleness is NOT readable from the extension API. pi declares `isIdle()`
 *     on the ExtensionContext handed to each handler, not on the API object the
 *     factory receives, so polling `api.isIdle?.()` always read `undefined` and
 *     fell back to "idle" — every line typed while the agent was mid-turn hit
 *     that throw and surfaced as `Extension "<runtime>" error` in the session.
 *     The pre-check stays (it is right when a context is available), but the
 *     ACT is now: send now → if pi answers "already processing", send again as
 *     `followUp`. That is race-proof (a turn can start between any check and
 *     any call) and it works on a harness that exposes no idle probe at all.
 *  3. **The call throws anyway** (compaction, aborted run). The extension must
 *     never propagate that into pi: the outcome is reported to the caller, and
 *     the socket answers the viewer with a refusal it can read.
 */
import type { ExtensionContext, PiExtensionApi } from "./pi-api.js";

/** Why a line did not reach the session. Never a silent drop. */
export type InputRefusal = "view-only" | "empty" | "error";

/** What the sender should be told, and what a viewer sees. */
export interface InputOutcome {
  delivered: boolean;
  /** How it was delivered — `followUp` means it was queued behind live work. */
  mode?: "now" | "followUp";
  refusal?: InputRefusal;
  /** Human-readable detail for the refusal; never a stack trace. */
  detail?: string;
}

/** The pure part: what we intend to do with this line. */
export type InputPlan =
  | { action: "ignore"; refusal: InputRefusal }
  | { action: "send"; deliverAs?: "followUp" };

/**
 * Decide, then act. Exported separately so the rule is testable without a
 * session double and the action is testable without the rule.
 */
export function planInput(args: {
  text: string | undefined;
  /** `input` from `.vibeflow/config.json`; `off` is the default. */
  inputMode: "on" | "off";
  /** True when the agent is running; from `pi.isIdle()` when available. */
  idle: boolean;
}): InputPlan {
  if (args.inputMode !== "on") return { action: "ignore", refusal: "view-only" };
  const text = args.text ?? "";
  if (text.trim().length === 0) return { action: "ignore", refusal: "empty" };
  // Busy → queue behind the current turn. `steer` would interrupt work the
  // human did not ask to interrupt, so it is never chosen here.
  return args.idle ? { action: "send" } : { action: "send", deliverAs: "followUp" };
}

/**
 * Best-effort idleness probe, read from the CONTEXT (never from the API — see
 * the header: `api.isIdle` does not exist in pi 1.5.0 and reading it is what
 * broke this). Absent or throwing reads as "idle", because always
 * `followUp` would queue a first message behind nothing and look broken on an
 * empty session — and because {@link deliverInput} retries when the guess was
 * wrong.
 */
export function isSessionIdle(ctx: Pick<ExtensionContext, "isIdle"> | undefined): boolean {
  try {
    return ctx?.isIdle?.() ?? true;
  } catch {
    return true;
  }
}

/**
 * pi's "you must say how to queue this" refusal. Matched on the message
 * because pi throws a plain `Error`; a narrower test would decay into "every
 * busy send is a user-visible failure", which is the bug this closes.
 */
export function isBusyError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /already processing|streamingBehavior/i.test(message);
}

/**
 * Deliver one line from the board. Never throws, always returns a named
 * outcome — the socket needs something to say either way.
 */
export function deliverInput(
  api: PiExtensionApi,
  args: {
    text: string | undefined;
    inputMode: "on" | "off";
    idle?: boolean;
    /** The handler context, when the caller has one — the only honest idle probe. */
    ctx?: Pick<ExtensionContext, "isIdle">;
  },
): InputOutcome {
  const idle = args.idle ?? isSessionIdle(args.ctx);
  const plan = planInput({ text: args.text, inputMode: args.inputMode, idle });

  if (plan.action === "ignore") return { delivered: false, refusal: plan.refusal };

  const text = args.text ?? "";
  // Never expand prompt templates: a chat line is prose, and `expandPromptTemplates`
  // would turn an innocent "$skill" into a command the human never ran.
  const options = plan.deliverAs === undefined
    ? { expandPromptTemplates: false as const }
    : { deliverAs: plan.deliverAs, expandPromptTemplates: false as const };

  try {
    api.sendUserMessage(text, options);
    return { delivered: true, mode: plan.deliverAs === undefined ? "now" : "followUp" };
  } catch (err) {
    // A busy session is the one EXPECTED failure (see the header): the guess
    // was stale, or the harness has no idle probe. Queue it behind live work —
    // the semantic the human means — instead of letting pi print an error.
    if (plan.deliverAs === undefined && isBusyError(err)) {
      try {
        api.sendUserMessage(text, { deliverAs: "followUp", expandPromptTemplates: false as const });
        return { delivered: true, mode: "followUp" };
      } catch (retryErr) {
        return { delivered: false, refusal: "error", detail: detailOf(retryErr) };
      }
    }
    return { delivered: false, refusal: "error", detail: detailOf(err) };
  }
}

function detailOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The refusal a viewer sees. Codes match the transport's style (`SCREAMING`,
 * one string) so a client can branch on it instead of parsing prose.
 */
export function inputRefusalCode(outcome: InputOutcome): string | null {
  if (outcome.delivered) return null;
  if (outcome.refusal === "view-only") return "STREAM_CHAT_VIEW_ONLY";
  if (outcome.refusal === "empty") return "STREAM_CHAT_EMPTY_INPUT";
  return "STREAM_CHAT_INPUT_FAILED";
}
