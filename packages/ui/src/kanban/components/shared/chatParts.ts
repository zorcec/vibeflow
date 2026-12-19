/**
 * chatParts — the typed parts model the chat renders from (ticket
 * iq4q4j72bexmofkzmueiq6wc, owner-approved adoption of the shadcn AI Elements
 * `Tool`/`Reasoning` pattern as a typed model: no runtime dependency, no
 * Tailwind utility soup).
 *
 * WHY PARTS AND NOT PROPS: ChatPanel's `messages`/`streamingText`/`approvals`
 * props describe the transcript as the HOST happened to accumulate it, so every
 * host re-derives tool states, streaming and approval placement itself. A
 * ChatPart list is that derivation AS ONE PURE FUNCTION — `framesToParts` —
 * computed from the ordered frames, so the board, the overlay and any future
 * host render the identical transcript from the identical input. This module is
 * deliberately React-free: it is data in, data out, unit-testable without a
 * DOM (the rendering lives in ChatPanel.tsx).
 *
 * THE MAPPING RULES (all of them — the tests pin each):
 *   · dedupe by `seq` — FIRST occurrence wins — and NEVER re-order: `seq` is
 *     the server's order; the caller sorts, this function only drops repeats
 *     (a reconnect replay must not print a line twice).
 *   · a run of consecutive `delta` frames becomes ONE `text` part, joined; it
 *     is `streaming` (caret attached) only while it is the LAST part — the
 *     run a settled `message` repeats is dropped (groupFrames, below).
 *   · `message`/`user` frames become `text` parts (assistant/user), settled;
 *     a frame that carries `meta.images` carries them onto the part (the
 *     thumbnails a pasted attachment renders as), malformed entries dropped.
 *   · a tool execution is TWO frames — `running` on start, `ok`/`error` on
 *     end — and ONE `tool` part (ticket p45tsuaq4udb9fhc8wi00ldz): the end
 *     frame settles the start frame's part in place (`running` → `output` /
 *     `error`) instead of appending a second row that left the start frame
 *     "running" forever. Frames pair by the harness `callId` when present,
 *     falling back to the oldest still-running call of the same tool name for
 *     harnesses that send none; an end frame whose start is outside the
 *     replayed window renders as a settled call, never as a running one.
 *     Approvals refine it: the MOST RECENT tool part matching a pending
 *     approval's `toolName` → `approval-requested`; matching a DENIED approval
 *     → `denied` (a denial is the terminal answer, so it wins over pending).
 *   · a `status "thinking"` frame (pi's `thinking_delta` phase marker) becomes
 *     ONE `reasoning` part — consecutive markers merge into the same part,
 *     `state: "thinking"` until any later frame ends the phase (`"done"`), and
 *     `text` only when a harness sends reasoning content (`meta.reasoning` —
 *     pi never does, it announces the phase and drops the content). The marker
 *     is NEVER a transcript line of its own: the assistant turn renders the
 *     pulse from the reasoning part, so a finished phase leaves no leftover
 *     `thinking` row (owner, 2026-12-19: one assistant block between two user
 *     messages).
 *   · other `status`/`system` frames become `status` parts; an error-looking
 *     refusal (`STREAM_CHAT_*`) gets `tone: "error"`, everything else `info`.
 *     The chat's own `live` acknowledgement is dropped (jrpnca2zez2vlvo4be4xcyyz).
 *   · a `close` frame becomes NO part — it folds into the panel's closed
 *     status, which the host derives (mapFramesToChat in AgentStreamChat.tsx).
 *   · pending `approvals` become `approval` parts, appended last — exactly
 *     where ChatPanel has always rendered them.
 *   · a `receipt` frame is NOT a transcript row: it annotates an earlier human
 *     `user` frame with its delivery status (sent / delivered / read, ticket
 *     n25g60ursjbm10dhoxy9bsgb). Receipts are applied BEFORE rows are grouped
 *     (last receipt wins) so the user part carries the latest server-confirmed
 *     status, and a fresh replay reproduces the same ticks.
 *   · an empty frame list becomes ONE `status` part carrying the honest empty
 *     state (waiting/silent/closed), same copy as the messages path.
 */
import type { StreamMessageStatus } from "@vibeflow-tools/shared";
import type { ChatFrame } from "../AgentStreamChat";
import type { ChatApproval, ChatImage, ChatToolCall } from "../../../ChatPanel";

/** Delivery status a user message part carries (server-confirmed receipts). */
export type { StreamMessageStatus };

/** The AI Elements tool-call state vocabulary (research a7781q0u4o9nzvx5rgyigify). */
export type ToolState =
  | "input-streaming"
  | "running"
  | "output"
  | "error"
  | "approval-requested"
  | "denied";

export type ChatPart =
  | {
      kind: "text";
      id: string;
      role: "user" | "assistant";
      text: string;
      streaming: boolean;
      /**
       * Attachments this message was sent with (chat images,
       * vtpvatqpwn57usd6l9zga7), read off the frame's `meta.images`.
       * Absent = the text-only part it has always been — additive, so a frame
       * without the field renders exactly as today.
       */
      images?: ChatImage[];
      /**
       * Delivery status of a USER line (ticket n25g60ursjbm10dhoxy9bsgb), read
       * off the server's `receipt` frames. `sent` is the server having accepted
       * the line (every stored user frame is at least that); `delivered` and
       * `read` only ever come from a harness ack pushed by the board. Absent on
       * assistant parts.
       */
      status?: StreamMessageStatus;
    }
  | { kind: "reasoning"; id: string; state: "thinking" | "done"; text?: string }
  | { kind: "tool"; id: string; call: ChatToolCall; state: ToolState }
  | { kind: "status"; id: string; text: string; tone: "info" | "error" }
  | { kind: "approval"; id: string; approval: ChatApproval };

/** What `framesToParts` needs from the host beyond the frames themselves. */
export interface FramesToPartsOptions {
  /** The panel has produced nothing yet — picks the honest empty copy. */
  waiting: boolean;
  /** Why the stream closed, or null while it lives (the empty-state copy). */
  closedReason: string | null;
  /** Pending approvals (the host's ChatPanel `approvals` prop). */
  approvals: ChatApproval[];
  /**
   * Approvals the human answered DENY. They produce no card (already
   * answered) but stamp the tool line they stalled as `denied`, so the
   * transcript keeps saying WHY that call never ran.
   */
  deniedApprovals?: ChatApproval[];
}

/** The honest states of a chat that has produced nothing yet, verbatim. */
export const EMPTY_WAITING = "Opening a fresh session — nothing is sent to the agent until now.";
export const EMPTY_SILENT = "No output yet.";
export const EMPTY_CLOSED = "The stream closed before the agent said anything.";

/** pi's `thinking_delta` phase marker — one status frame per thinking phase. */
const THINKING_MARKER = "thinking";

/** A refusal the transport spells as a code — error tone, not quiet info. */
const REFUSAL_PREFIX = "STREAM_CHAT_";

/** One frame → one row: a single frame, or one run of consecutive deltas. */
export type FrameRow = { kind: "run"; frames: ChatFrame[] } | { kind: "single"; frame: ChatFrame };

/**
 * Consecutive `delta` frames become ONE flowing block of text, not a line each
 * (ticket lfet6oktymbs6hj1hpwb3w2h): the extension batches at 100 ms, so a
 * sentence arrives as many small frames and a row per frame rendered the reply
 * as ~4-word lines. The merge happens HERE, as a pure function of the ordered
 * frame list: every viewer computes the same rows from the same frames, so two
 * panels still agree about line breaks.
 *
 * Any non-delta frame ends the run. A `message` frame whose text equals the
 * run it follows is a SETTLEMENT, not new content: the pi extension ends a
 * turn by sending the whole accumulated reply (pi's `message_end`), which the
 * viewer has already read as deltas. The message KEEPS the row and the run it
 * repeats is dropped (dag86qw8bk9wp0owwesd2s1i), so the reply still prints
 * exactly once. The local adapter settles with an EMPTY `message` (pi-rpc.ts),
 * which never equals a non-empty run and still renders as the turn boundary.
 */
export function groupFrames(frames: ChatFrame[]): FrameRow[] {
  const rows: FrameRow[] = [];
  let run: ChatFrame[] = [];
  const flush = (dropRun: boolean): void => {
    if (run.length > 0 && !dropRun) rows.push({ kind: "run", frames: run });
    run = [];
  };
  for (const frame of frames) {
    if (frame.kind === "delta") {
      run.push(frame);
      continue;
    }
    const runText = run.map((delta) => delta.text ?? "").join("");
    const settlesRun =
      frame.kind === "message" && run.length > 0 && frame.text === runText;
    flush(settlesRun);
    rows.push({ kind: "single", frame });
  }
  flush(false);
  return rows;
}

/** First occurrence of each `seq` wins; input order is never changed. */
function dedupeBySeq(frames: ChatFrame[]): ChatFrame[] {
  const seen = new Set<number>();
  const out: ChatFrame[] = [];
  for (const frame of frames) {
    if (seen.has(frame.seq)) continue;
    seen.add(frame.seq);
    out.push(frame);
  }
  return out;
}

/**
 * `meta.images` on a frame — the optional attachment data a user line may
 * carry (slice a stamps it locally from the composer's object URLs; slice b
 * gets it from the upload endpoint). The wire never carries bytes, only these
 * references, and anything malformed is dropped here: this reads `unknown`
 * meta, so a bad entry must not reach the renderer.
 */
function imagesFromMeta(frame: ChatFrame): ChatImage[] {
  const raw = frame.meta?.images;
  if (!Array.isArray(raw)) return [];
  const images: ChatImage[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const { url, alt, mimeType } = entry as { url?: unknown; alt?: unknown; mimeType?: unknown };
    if (typeof url !== "string" || url.length === 0) continue;
    images.push({
      url,
      ...(typeof alt === "string" ? { alt } : {}),
      ...(typeof mimeType === "string" ? { mimeType } : {}),
    });
  }
  return images;
}

/** Ascending order of the closed status set — a receipt never regresses. */
const RECEIPT_RANK: Record<StreamMessageStatus, number> = {
  sent: 0,
  delivered: 1,
  read: 2,
};

/** The latest receipt status per user-frame `seq` (highest status wins). */
function receiptStatuses(frames: ChatFrame[]): Map<number, StreamMessageStatus> {
  const out = new Map<number, StreamMessageStatus>();
  for (const frame of frames) {
    if (frame.kind !== "receipt") continue;
    const receipt = frame.receipt;
    if (receipt === undefined) continue;
    const current = out.get(receipt.forSeq);
    if (current !== undefined && RECEIPT_RANK[current] >= RECEIPT_RANK[receipt.status]) continue;
    out.set(receipt.forSeq, receipt.status);
  }
  return out;
}

function textPart(
  frame: ChatFrame,
  streaming: boolean,
  status?: StreamMessageStatus,
): ChatPart {
  const images = imagesFromMeta(frame);
  return {
    kind: "text",
    id: `frame-${frame.seq}`,
    role: frame.kind === "user" ? "user" : "assistant",
    text: frame.text ?? "",
    streaming,
    ...(images.length > 0 ? { images } : {}),
    ...(frame.kind === "user" ? { status: status ?? "sent" } : {}),
  };
}

function statusPart(frame: ChatFrame): ChatPart {
  const text = frame.text ?? "";
  return {
    kind: "status",
    id: `frame-${frame.seq}`,
    text,
    tone: text.startsWith(REFUSAL_PREFIX) ? "error" : "info",
  };
}

type ToolPart = Extract<ChatPart, { kind: "tool" }>;

/** The harness call id when it sends one, else the frame's own seq identity. */
function callIdOf(frame: ChatFrame): string {
  const callId = frame.tool?.callId;
  return callId !== undefined && callId.length > 0 ? callId : `frame-${frame.seq}`;
}

function toolStateOf(status: "running" | "ok" | "error"): ToolState {
  return status === "running" ? "running" : status === "ok" ? "output" : "error";
}

function toolPart(frame: ChatFrame, tool: NonNullable<ChatFrame["tool"]>): ToolPart {
  const call: ChatToolCall = {
    toolCallId: callIdOf(frame),
    toolName: tool.name,
    // `detail` is the only payload a tool frame carries — it becomes the
    // card's args preview (the mapping's argsSummary).
    args: tool.detail ?? {},
    done: tool.status !== "running",
    isError: tool.status === "error",
  };
  return { kind: "tool", id: `frame-${frame.seq}`, call, state: toolStateOf(tool.status) };
}

/**
 * The still-open call a tool END frame settles (ticket p45tsuaq4udb9fhc8wi00ldz).
 *
 * A callId is the harness's own identity, so it pairs two parallel calls of the
 * same tool exactly. Older frames without one fall back to the OLDEST still-
 * running call of the same name (FIFO: tools usually finish in start order);
 * when a callId IS present but its start was trimmed from the replayed window
 * we do NOT guess by name — that could settle another call's row.
 */
function findOpenTool(
  parts: ChatPart[],
  toolName: string,
  callId: string | undefined,
): ToolPart | undefined {
  if (callId !== undefined && callId.length > 0) {
    for (const part of parts) {
      if (part.kind === "tool" && part.call.toolCallId === callId) return part;
    }
    return undefined;
  }
  for (const part of parts) {
    if (part.kind === "tool" && !part.call.done && part.call.toolName === toolName) {
      return part;
    }
  }
  return undefined;
}

/**
 * One tool frame → a part: a start opens a call, an end settles its call in
 * place. An end whose start frame is gone (ring trimmed before the viewer
 * joined) still renders as a settled row rather than being dropped.
 */
function applyToolFrame(parts: ChatPart[], frame: ChatFrame): void {
  const tool = frame.tool;
  // A tool frame without a payload has no call to show — the old messages
  // path drew an empty bubble for it; there is nothing honest to render.
  if (tool === undefined) return;
  if (tool.status === "running") {
    parts.push(toolPart(frame, tool));
    return;
  }
  const open = findOpenTool(parts, tool.name, tool.callId);
  if (open === undefined) {
    parts.push(toolPart(frame, tool));
    return;
  }
  open.call.done = true;
  open.call.isError = tool.status === "error";
  if (tool.detail !== undefined) open.call.args = tool.detail;
  open.state = toolStateOf(tool.status);
}

/** The reasoning content a harness MAY attach; pi sends the bare marker. */
function reasoningText(frame: ChatFrame): string | undefined {
  const reasoning = frame.meta?.reasoning;
  return typeof reasoning === "string" && reasoning.length > 0 ? reasoning : undefined;
}

/**
 * Stamp the MOST RECENT tool part with this name — an approval belongs to the
 * call it is about, not to every earlier run of the same tool.
 */
function markLastTool(
  parts: ChatPart[],
  toolName: string,
  state: ToolState,
): void {
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part?.kind === "tool" && part.call.toolName === toolName) {
      part.state = state;
      return;
    }
  }
}

/**
 * FRAMES → PARTS. Pure, ordered, deduped — the whole mapping contract in the
 * file header. The host keeps deriving the panel's CLOSED status separately
 * (a close frame is not a part), and passes the result to ChatPanel's
 * optional `parts` prop; without `parts` ChatPanel renders `messages` as
 * before, so hosts migrate one at a time.
 */
export function framesToParts(
  frames: ChatFrame[],
  opts: FramesToPartsOptions,
): ChatPart[] {
  const unique = dedupeBySeq(frames);
  if (unique.length === 0) {
    return [
      {
        kind: "status",
        id: "empty",
        text: opts.waiting
          ? opts.closedReason !== null
            ? EMPTY_CLOSED
            : EMPTY_WAITING
          : EMPTY_SILENT,
        tone: "info",
      },
    ];
  }

  // Receipt frames are status annotations, not rows: fold them into a map and
  // keep them OUT of `groupFrames` so a receipt landing between deltas can
  // never split or end a streaming run.
  const receipts = receiptStatuses(unique);
  const rowsFrames = unique.filter((frame) => frame.kind !== "receipt");
  const rows = groupFrames(rowsFrames);
  const parts: ChatPart[] = [];
  const lastRow = rows.length - 1;
  // The reasoning part the current thinking phase is writing into; any later
  // frame ends the phase and flips it to "done" (the part object IS the one
  // already in `parts`).
  let openReasoning: Extract<ChatPart, { kind: "reasoning" }> | null = null;
  const endPhase = (): void => {
    if (openReasoning !== null) {
      openReasoning.state = "done";
      openReasoning = null;
    }
  };

  rows.forEach((row, index) => {
    if (row.kind === "run") {
      endPhase();
      const text = row.frames.map((delta) => delta.text ?? "").join("");
      parts.push({
        kind: "text",
        id: `run-${row.frames[0]?.seq ?? 0}`,
        role: "assistant",
        text,
        streaming: index === lastRow,
      });
      return;
    }
    const frame = row.frame;
    switch (frame.kind) {
      case "close":
        endPhase(); // folded into the panel's closed status, never a part
        return;
      case "message":
      case "user":
        endPhase();
        parts.push(textPart(frame, false, receipts.get(frame.seq)));
        return;
      case "receipt":
        endPhase(); // applied via `receipts` above, never a row
        return;
      case "tool": {
        endPhase();
        applyToolFrame(parts, frame);
        return;
      }
      case "system":
        endPhase();
        parts.push(statusPart(frame));
        return;
      case "status": {
        // The open acknowledgement is not a line of the transcript
        // (jrpnca2zez2vlvo4be4xcyyyz); genuine status lines still render.
        if (frame.text === "live") {
          endPhase();
          return;
        }
        if (frame.text === THINKING_MARKER) {
          if (openReasoning !== null) {
            // Same phase, another marker — one reasoning part, ever, and NO
            // second transcript line: the batch may deliver several markers
            // for one phase, and a stack of "thinking" lines is exactly the
            // noise this part exists to avoid.
            openReasoning.text ??= reasoningText(frame);
          } else {
            openReasoning = {
              kind: "reasoning",
              id: `frame-${frame.seq}`,
              state: "thinking",
              ...(reasoningText(frame) === undefined ? {} : { text: reasoningText(frame) }),
            };
            parts.push(openReasoning);
            // The phase marker is NOT a transcript row: the reasoning part's
            // pulse is the only thing it paints, and a finished phase leaves
            // no leftover `thinking` line (owner, 2026-12-19).
          }
          return;
        }
        endPhase();
        parts.push(statusPart(frame));
        return;
      }
      default:
        endPhase();
        return;
    }
  });

  // Approvals refine the tool line they belong to (most recent matching
  // call), then ride along as parts — pending ones only: a denied approval
  // already has its answer and must not offer the buttons again.
  for (const approval of opts.approvals) {
    markLastTool(parts, approval.toolName, "approval-requested");
  }
  for (const approval of opts.deniedApprovals ?? []) {
    markLastTool(parts, approval.toolName, "denied");
  }
  for (const approval of opts.approvals) {
    parts.push({ kind: "approval", id: approval.approvalId, approval });
  }
  return parts;
}
