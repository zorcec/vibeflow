/**
 * The wake gate's LOCAL twin (ticket q2tguq76y7jxgp6vlluw8ovn, plan §P3-1b).
 *
 * A follower asked the feed to WAKE it; `notify = false` on its row means the
 * answer is no. The hosted board already says so by name — `409
 * NOTIFY_DISABLED` with a sentence naming the muted agent and the exact PATCH
 * that ends the mute (`packages/web/src/server/notifications/recipients.ts`,
 * `notifyOffMessage`) — but only when the caller STATES which agent it is. The
 * local board has no HTTP gate for this (there is no per-agent credential on a
 * loopback board), so the rule is read here, from `.vibeflow/agents.json`,
 * with no header: the identity is `$VIBEFLOW_ACTOR`, the same board identity
 * `claim_next_task` and `list_tasks {mine}` use.
 *
 * THREE PROPERTIES, all deliberate:
 *
 * 1. **Same sentence on both surfaces.** A muted agent's follower prints one
 *    line whoever refused it, and that line names the agent, says the row still
 *    exists, and names the write that turns the wake back on. Mirroring the
 *    hosted text is the point: two spellings would make the same mute read like
 *    two different faults. (The hosted copy lives in the private web package,
 *    which this repo cannot import — a comment, not a shared module, is what
 *    keeps them equal; changing one without the other is a defect.)
 * 2. **No identity, no gate.** `$VIBEFLOW_ACTOR` unset means the reader is
 *    anonymous — nothing is muted, exactly as the hosted gate behaves for a
 *    request with no `X-Vibeflow-Agent`.
 * 3. **Fail OPEN.** A registry that cannot be parsed refuses the WAKE no more
 *    than the hosted lookup does: a wrongly delivered notification costs a
 *    wasted wake, a wrongly muted one costs every notification after it.
 */
import { resolveBoardActor } from "../agent-identity.js";
import { findAgentByName } from "./registry.js";

/** The refusal a muted follower is handed — the one shape both surfaces use. */
export interface NotifyDisabledRefusal {
  ok: false;
  code: "NOTIFY_DISABLED";
  message: string;
  /** Present on the hosted path (the gate is an HTTP refusal); absent locally. */
  status?: number;
}

/**
 * The sentence a refused caller is shown.
 *
 * Names three things a reader can act on: WHICH agent is muted, that its row is
 * still on the board, and the write that ends the mute without a
 * re-registration. `agentId` is the local/hosted row id — spelled into the PATCH
 * when known, described when not.
 */
export function notifyOffMessage(agent: string, agentId?: string): string {
  const patch =
    agentId === undefined
      ? 'PATCH the agent with { "notify": true }'
      : `PATCH /api/v0/agents/${agentId} with { "notify": true }`;
  return (
    `Agent "${agent}" is registered with notify=false: the row stays on the board, but the notification feed does not wake it. ` +
    `Turn the wake on with ${patch} — it applies to the very next request, no re-registration.`
  );
}

/**
 * The local gate: does the board identity this process claims name a row whose
 * wake is off? `null` means "read normally" — no identity, no row, notify on,
 * or a registry this process cannot read (fail open, see 3 above).
 */
export function localNotifyRefusal(projectDir: string): NotifyDisabledRefusal | null {
  const actor = resolveBoardActor(process.env, { projectDir })?.name;
  if (actor === undefined) return null;
  let row: { id: string; name: string; notify: boolean } | null;
  try {
    row = findAgentByName(projectDir, actor);
  } catch {
    return null;
  }
  if (row === null || row.notify) return null;
  return {
    ok: false,
    code: "NOTIFY_DISABLED",
    message: notifyOffMessage(row.name, row.id),
  };
}
