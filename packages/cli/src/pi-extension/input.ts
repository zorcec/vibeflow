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
 *     session unless `deliverAs` is passed (verified in `agent-session.js`),
 *     and it returns `void` — so a caller cannot "try and check". Idleness is
 *     decided BEFORE the call, and a busy session gets `followUp`, which is
 *     the semantic the human means: queue it after the current work.
 *  3. **The call throws anyway** (compaction, aborted run). The extension must
 *     never propagate that into pi: the outcome is reported to the caller, and
 *     the socket answers the viewer with a refusal it can read.
 */
import type { PiExtensionApi } from "./pi-api.js";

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
 * Best-effort idleness probe. `isIdle` is optional in the API subset: a
 * harness that does not expose it reads as "idle", because the alternative
 * (always `followUp`) would queue a first message behind nothing and look
 * broken on an empty session.
 */
export function isSessionIdle(api: PiExtensionApi): boolean {
  try {
    return api.isIdle?.() ?? true;
  } catch {
    return true;
  }
}

/**
 * Deliver one line from the board. Never throws, always returns a named
 * outcome — the socket needs something to say either way.
 */
export function deliverInput(
  api: PiExtensionApi,
  args: { text: string | undefined; inputMode: "on" | "off"; idle?: boolean },
): InputOutcome {
  const idle = args.idle ?? isSessionIdle(api);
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
    return {
      delivered: false,
      refusal: "error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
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
