"use client";

/**
 * ChatPanel — reusable agent-chat surface (ticket 0847833f).
 *
 * WHAT: a presentational intercom-style panel. It renders messages,
 * streaming tokens, tool-call cards, and approval cards, and collects
 * user input (text + pasted images). It performs NO network and owns NO
 * session: the host (overlay chat container, kanban, web app) drives it
 * through props — same component everywhere, one visual language.
 *
 * WHY props-driven: the overlay talks WS + REST, the kanban page may
 * talk tRPC, the web app something else. Transport differences must not
 * fork the UI. All async state (session id, streaming accumulation,
 * approvals) lives in the host container.
 */

import React from "react";
import { X, Send, Check, CheckCheck, Ban, Square, Paperclip, Bot, User, AlertTriangle } from "lucide-react";
import type { StreamMessageStatus } from "@vibeflow-tools/shared";
import type { ChatPart, ToolState } from "./kanban/components/shared/chatParts";
import { Button } from "./primitives";
// SAFE markdown subset parsed to React elements — no HTML strings, ever
// (ticket luxscyloiydtiq0wse2to97f).
import { renderChatMarkdown } from "./chatMarkdown";

export interface ChatToolCall {
  toolCallId: string;
  toolName: string;
  args: unknown;
  result?: unknown;
  isError?: boolean;
  done: boolean;
}

/**
 * One image a message carries (chat images, ticket vtpvatqpwnpy57usd6l9zga7).
 *
 * `url` is an object URL the composer made for a pasted file today (slice a);
 * an uploaded attachment's URL is the same shape later (slice b). The panel
 * never fetches — it only draws what it is handed.
 *
 * `mimeType` is the drawing guardrail: when a source says what the file is,
 * only `image/*` becomes a thumbnail, so a non-image attachment can never
 * arrive as a broken image. Absent means the source already filtered (the
 * composer only ever previews `image/*` files).
 */
export interface ChatImage {
  /** Local preview (object URL) — what the transcript renders. */
  url: string;
  alt?: string;
  mimeType?: string;
  /**
   * The bytes, base64 without the `data:` prefix (ticket
   * vtpvatqpwnpy57usd6l9zga7): a host forwards them to the agent. Absent when
   * the file could not be read or the host does not attach images.
   */
  data?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  toolCalls?: ChatToolCall[];
  /** Attachments this message was sent with; absent = a text-only message. */
  images?: ChatImage[];
}

export interface ChatApproval {
  approvalId: string;
  toolName: string;
  argsSummary: string;
}

export type ChatPanelStatus =
  | "idle"
  | "connecting"
  | "ready"
  | "busy"
  | "error"
  | "unavailable"
  | "no-pi"
  | "no-auth"
  /** The host's session ended — composer locked, statusMessage says why
   *  (dag86qw8bk9wp0owwesd2s1i). */
  | "closed";

export interface PastedImage {
  id: string;
  file: File;
  previewUrl: string;
}

export interface ChatPanelProps {
  messages: ChatMessage[];
  /**
   * The typed parts model (ticket iq4q4j72bexmofkzmueiq6wc). When given it
   * DRIVES the transcript and `messages`/`streamingText`/`thinking` are ignored
   * — a host migrates by passing parts and changes nothing else. Approvals
   * arrive as parts, already placed against the call they belong to.
   */
  parts?: ChatPart[];
  /** Live-streaming assistant text (appended after the last message). */
  streamingText: string;
  approvals: ChatApproval[];
  status: ChatPanelStatus;
  statusMessage?: string;
  /**
   * `previews` are the object URLs the composer already made for the pasted
   * files, in the same order as `images`. They are handed over, NOT copied:
   * the host pins them to the message it renders, so ChatPanel does not revoke
   * them here (revoking would blank the thumbnails it just gained); they die
   * with the document. Hosts that ignore them lose nothing — today's stream
   * transport is still text-only.
   */
  onSend: (message: string, images: File[], previews?: ChatImage[]) => void;
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
  onAbort: () => void;
  onClose: () => void;
  disabled?: boolean;
  /**
   * The host is waiting on the agent (ticket luxscyloiydtiq0wse2to97f).
   * While true the streaming area pulses the thinking dots. ChatPanel never
   * infers this — the host owns the session and decides.
   */
  thinking?: boolean;
  /**
   * Host-owned id for the composer textarea. The board pins
   * `#agent-stream-input` in Playwright when it adopts this panel
   * (dag86qw8bk9wp0owwesd2s1i); a host passes its id here instead of
   * ChatPanel inventing one.
   */
  inputId?: string;
  /**
   * Hide ChatPanel's own header (title + stop + close). The board shell keeps
   * ITS agent header and its single close button (dag86qw8bk9wp0owwesd2s1i) —
   * without this the chat would ship two headers and two close buttons.
   */
  hideHeader?: boolean;
}

/**
 * The single <style> the thinking pulse needs — design-system rule: tokens
 * only, the keyframes move opacity and every colour is a `var(--t-*)`).
 * Stolen from AgentStreamChat (81ad792d); the id/animation name are unique so
 * both panels can mount on one page without clobbering each other.
 */
const THINKING_STYLE_ID = "chat-panel-thinking-style";
const THINKING_KEYFRAMES =
  "@keyframes chat-panel-thinking { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }";

/**
 * Read one pasted file as base64 (no `data:` prefix), or reject.
 *
 * Base64 rather than an upload URL on purpose: the harness runs on the human's
 * own machine, so the bytes travel WITH the line through the board they are
 * already connected to — no upload store, no signed URL, no second fetch that
 * can fail. jsdom has no FileReader, which is why callers treat a rejection as
 * "no attachment" rather than an error.
 */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("unreadable file"));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : "");
    };
    reader.readAsDataURL(file);
  });
}

function argsPreview(args: unknown): string {
  if (args === null || args === undefined) return "{}";
  try {
    const text = JSON.stringify(args);
    return text.length > 220 ? `${text.slice(0, 220)}…` : text;
  } catch {
    return "[unserializable args]";
  }
}

/**
 * The three-dot pulse — ONE animation, used by "thinking" and by a running tool
 * call (owner, 2026-12-10: "tool calls should be shown same as thinking").
 *
 * Kept inline rather than in the stylesheet for the animation-delay values, and
 * the ease is spelled as its cubic-bezier equivalent on purpose:
 * gen-overlay-css.mjs @source-scans THIS file, so any literal timing-class token
 * would emit that utility into the size-budgeted shadow-root subset
 * (bundle-budget.json). Same curve, same pulse, zero subset growth
 * (luxscyloiydtiq0wse2to97f).
 */
function ThinkingDots({
  testId = "chat-activity-dots",
}: {
  testId?: string;
}): React.ReactElement {
  // Purely visual: the single ChatActivityStatus owns the accessible status
  // text, so the dots themselves are hidden from assistive tech and there is
  // exactly ONE status element / ONE moving element in the whole panel.
  return (
    <span data-testid={testId} data-thinking-dots="" aria-hidden="true" className="vf-chat-thinking">
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          className="vf-chat-thinking-dot"
          style={{
            animationDelay: `${dot * 0.2}s`,
            animationTimingFunction: "cubic-bezier(0.4, 0, 0.6, 1)",
          }}
        />
      ))}
    </span>
  );
}

/**
 * The ONE chat status element (ticket m3au6klfo1krjbvpbkqb5bwe, owner taste:
 * "minimal, non-intrusive, it is working — never it is stuck").
 *
 * Derived from SERVER-PUSHED state only (stream frames → parts, or the host's
 * server-backed props): a reasoning marker → "thinking", a running tool frame
 * → its short activity verb ("reading file…", "running a command…"), streaming
 * deltas → static "writing…", a pending approval → static "waiting for
 * approval" with NO spinner (the approval row is the affordance). Idle = an
 * empty, still slot: no animation is ever faked while the stream is quiet.
 *
 * It takes the colour/eye off the transcript affordances (tool runs, reasoning
 * rows) — they no longer pulse on their own, so exactly one moving element can
 * exist at a time. The slot has a fixed height in chat-panel.css, so appearing
 * and settling shift nothing.
 */
export type ChatActivityState = "idle" | "thinking" | "working" | "writing" | "approval";

export interface ChatActivity {
  state: ChatActivityState;
  label: string;
  moving: boolean;
}

const IDLE_ACTIVITY: ChatActivity = { state: "idle", label: "", moving: false };

/** Short human verb for a running tool call (pi's tool names, tolerant of others). */
export function activityLabelForTool(name: string): string {
  const key = name.toLowerCase();
  if (key.includes("read") || key.includes("view") || key.includes("cat")) return "reading file…";
  if (key.includes("edit") || key.includes("write") || key.includes("patch")) return "editing file…";
  if (key.includes("bash") || key.includes("exec") || key.includes("shell") || key.includes("cmd"))
    return "running a command…";
  if (key.includes("test")) return "running tests…";
  if (key.includes("grep") || key.includes("glob") || key.includes("search") || key.includes("find"))
    return "searching files…";
  return "working…";
}

export function deriveChatActivity(input: {
  parts?: ChatPart[];
  messages: ChatMessage[];
  streamingText: string;
  thinking?: boolean;
  approvals: ChatApproval[];
}): ChatActivity {
  const approval: ChatActivity = { state: "approval", label: "waiting for approval", moving: false };
  const writing: ChatActivity = { state: "writing", label: "writing…", moving: false };

  if (input.parts !== undefined) {
    const parts = input.parts;
    if (
      parts.some(
        (part) =>
          part.kind === "approval" ||
          (part.kind === "tool" && part.state === "approval-requested"),
      )
    ) {
      return approval;
    }
    const streaming = parts.some(
      (part) => part.kind === "text" && part.role === "assistant" && part.streaming,
    );
    if (streaming) return writing;
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const part = parts[i];
      if (part?.kind === "tool" && part.state === "running") {
        return { state: "working", label: activityLabelForTool(part.call.toolName), moving: true };
      }
      if (part?.kind === "reasoning" && part.state === "thinking") {
        return { state: "thinking", label: "thinking", moving: true };
      }
    }
    return IDLE_ACTIVITY;
  }

  if (input.approvals.length > 0) return approval;
  if (input.streamingText.length > 0) return writing;
  for (let i = input.messages.length - 1; i >= 0; i -= 1) {
    const calls = input.messages[i]?.toolCalls ?? [];
    for (let j = calls.length - 1; j >= 0; j -= 1) {
      const call = calls[j];
      if (call !== undefined && !call.done) {
        return { state: "working", label: activityLabelForTool(call.toolName), moving: true };
      }
    }
  }
  if (input.thinking === true) return { state: "thinking", label: "thinking", moving: true };
  return IDLE_ACTIVITY;
}

/** The single rendered status line. Idle keeps the same slot, empty and still. */
function ChatActivityStatus({ activity }: { activity: ChatActivity }): React.ReactElement {
  const active = activity.state !== "idle";
  return (
    <div
      className="vf-chat-activity"
      data-testid="chat-activity"
      data-state={activity.state}
      data-moving={activity.moving ? "true" : "false"}
      role={active ? "status" : undefined}
      aria-live={active ? "polite" : undefined}
    >
      {active && (
        <>
          {activity.moving && <ThinkingDots />}
          <span className="vf-chat-activity-label">{activity.label}</span>
        </>
      )}
    </div>
  );
}

/**
 * One tool call's details — the EXPANDED half of a tool run.
 *
 * Owner, 2026-12-10: agent text must be the only loud thing in the transcript.
 * This is therefore a whisper inside a whisper: name + state on one muted line,
 * arguments behind its own click, and it is only mounted when the run's toggle
 * is open.
 */
function ToolCard({ call }: { call: ChatToolCall }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div
      data-testid="chat-tool-card"
      data-tool-name={call.toolName}
      data-done={call.done ? "true" : "false"}
      className="vf-chat-tool"
    >
      <Button
        variant="ghost"
        size="sm"
        type="button"
        className="vf-chat-tool-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="vf-chat-tool-dot" aria-hidden="true" />
        <span className="vf-chat-tool-name">{call.toolName}</span>
        <span className="vf-chat-tool-state">
          {call.done ? (call.isError ? "failed" : "done") : "running"}
        </span>
      </Button>
      {open && <pre className="vf-chat-tool-args">{argsPreview(call.args)}</pre>}
    </div>
  );
}

/**
 * A tool run: while it works it IS the thinking animation (same dots, same
 * pulse, the tool's name in 10px), and once it settles it leaves one barely
 * visible toggle — "bash" or "3 tools" — whose only job is to be there if
 * someone wants to look. Nothing here competes with the reply.
 */
function ToolRun({
  calls,
  states,
}: {
  calls: ChatToolCall[];
  /** Per-call AI Elements state, when the host renders from parts. */
  states?: ToolState[];
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const running = calls.some((call) => !call.done);
  const failed = calls.some((call) => call.done && call.isError);
  // The AI Elements `Tool` vocabulary, in urgency order: a denial is terminal,
  // an approval request is what the human must answer (the call is not working,
  // it is WAITING), then running, a failure, and plain output.
  const state: ToolState =
    states?.find((candidate) => candidate === "denied") ??
    states?.find((candidate) => candidate === "approval-requested") ??
    (running ? "running" : failed ? "error" : (states?.at(-1) ?? "output"));
  // Only `running` pulses; asking for approval is a still, quiet line.
  const pulsing = state === "running";
  // ONE line per run, and never the same name twice (owner, 2026-12-10: "all
  // inlined, do not repeat"). Repeated calls of a tool collapse into a counter,
  // so a hundred `bash` calls are "bash ×100" on the same line instead of a
  // hundred rows that push the reply away.
  const tally = new Map<string, number>();
  for (const call of calls) tally.set(call.toolName, (tally.get(call.toolName) ?? 0) + 1);
  const chips = [...tally.entries()].map(([name, count]) => ({ name, count }));
  const label = chips
    .map((chip) => (chip.count === 1 ? chip.name : `${chip.name} ×${chip.count}`))
    .join(" · ");
  return (
    <div
      className="vf-chat-tool-run"
      data-testid="chat-tool-run"
      data-running={pulsing ? "true" : "false"}
      data-state={state}
      data-failed={failed ? "true" : "false"}
    >
      <Button
        variant="ghost"
        size="sm"
        type="button"
        className="vf-chat-tool-run-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={pulsing ? `${label}, running` : `${label}, show details`}
      >
        {/* A running tool is a still chip here: the ONE moving indicator is
            the chat activity status line, so the panel never shows two pulses. */}
        <span className="vf-chat-tool-run-dot" aria-hidden="true" />
        <span className="vf-chat-tool-run-label">{label}</span>
        {!pulsing && state === "approval-requested" && (
          <span className="vf-chat-tool-run-state">needs approval</span>
        )}
        {!pulsing && state === "denied" && <span className="vf-chat-tool-run-state">denied</span>}
        {!pulsing && state === "error" && (
          <span className="vf-chat-tool-run-state">failed</span>
        )}
      </Button>
      {open &&
        calls.map((call) => <ToolCard key={call.toolCallId} call={call} />)}
    </div>
  );
}

/**
 * The attachments on a SENT message: small wrapped thumbnails, click to
 * enlarge (chat images, ticket vtpvatqpwnpy57usd6l9zga7).
 *
 * Two guardrails, both visible in the UI: only `image/*` is drawn, and a
 * thumbnail whose image fails to load removes ITSELF — a missing or broken
 * file must not leave a hole (or the browser's broken-image glyph) in the
 * transcript. When nothing survives, nothing is drawn, so the message falls
 * back to exactly the row it was without images.
 */
function MessageImages({ images }: { images: ChatImage[] }): React.ReactElement | null {
  const [broken, setBroken] = React.useState<ReadonlySet<string>>(() => new Set());
  const [expanded, setExpanded] = React.useState<ChatImage | null>(null);

  React.useEffect(() => {
    if (expanded === null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [expanded]);

  const visible = images.filter(
    (image) =>
      (image.mimeType === undefined || image.mimeType.startsWith("image/")) &&
      !broken.has(image.url),
  );
  if (visible.length === 0) return null;

  return (
    <>
      <div className="vf-chat-msg-images" data-testid="chat-message-images">
        {visible.map((image, index) => (
          <button
            key={`${image.url}:${index}`}
            type="button"
            className="vf-chat-msg-image"
            title="Enlarge image"
            onClick={() => setExpanded(image)}
          >
            <img
              src={image.url}
              alt={image.alt ?? "attached image"}
              onError={() => setBroken((prev) => new Set(prev).add(image.url))}
            />
          </button>
        ))}
      </div>
      {expanded !== null && (
        <div
          className="vf-chat-lightbox"
          data-testid="chat-image-lightbox"
          onClick={() => setExpanded(null)}
        >
          <img src={expanded.url} alt={expanded.alt ?? "attached image"} />
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="vf-chat-lightbox-x"
            aria-label="Close image"
            onClick={() => setExpanded(null)}
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * The transcript rendered from PARTS (ticket iq4q4j72bexmofkzmueiq6wc).
 *
 * ONE AGENT TURN IS ONE VISUAL UNIT (owner, 2026-12-11: "the tool calls I would
 * add it visually as part of the agent message. so we do not have multiple
 * ones"). Owner, 2026-12-19: "we should group tool calls into one, and into
 * your response. All should be in one UI until the next message" — everything
 * the assistant does BETWEEN TWO USER MESSAGES is ONE block: one avatar, one
 * bubble, ONE grouped tool run (its per-tool collapsing stays inside), the
 * thinking indicator while it thinks, and all reply text. A new user message
 * starts a new block. A system/refusal line or an approval stays its own row
 * (the board speaking, not the agent).
 */
function PartsTranscript({
  parts,
  onApprove,
  onDeny,
}: {
  parts: ChatPart[];
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
}): React.ReactElement {
  type TextSegment = { text: string; streaming: boolean };
  type Turn = {
    kind: "turn";
    key: string;
    role: "user" | "assistant";
    texts: TextSegment[];
    /** Attachments this turn carries; absent = the text-only row it always was. */
    images: ChatImage[];
    calls: ChatToolCall[];
    states: ToolState[];
    reasonings: Array<Extract<ChatPart, { kind: "reasoning" }>>;
    /** A live thinking phase in this turn is shown by the ONE activity line. */
    thinking: boolean;
    /** Delivery status of a USER turn (server-confirmed receipts). */
    status?: StreamMessageStatus;
  };
  const blocks: Array<Turn | { kind: "part"; key: string; part: ChatPart }> = [];

  const openTurn = (role: "user" | "assistant"): Turn => {
    const turn: Turn = {
      kind: "turn",
      key: `turn-${blocks.length}`,
      role,
      texts: [],
      images: [],
      calls: [],
      states: [],
      reasonings: [],
      thinking: false,
    };
    blocks.push(turn);
    return turn;
  };
  const currentAssistantTurn = (): Turn | null => {
    const last = blocks.at(-1);
    return last !== undefined && last.kind === "turn" && last.role === "assistant" ? last : null;
  };
  const assistantTurn = (): Turn => currentAssistantTurn() ?? openTurn("assistant");

  for (const part of parts) {
    if (part.kind === "tool") {
      // Every call between two user messages joins ONE tool run in that turn.
      const turn = assistantTurn();
      turn.calls.push(part.call);
      turn.states.push(part.state);
      continue;
    }
    if (part.kind === "text") {
      // A boundary is a part with nothing to show: no text and no attachments.
      if (part.text.trim().length === 0 && (part.images ?? []).length === 0) continue;
      // A USER message starts a new block. An agent text part joins the current
      // assistant block instead of opening a second bubble/turn.
      const turn = part.role === "user" ? openTurn("user") : assistantTurn();
      if (part.text.length > 0) {
        turn.texts.push({ text: part.text, streaming: part.streaming });
      }
      if ((part.images ?? []).length > 0) turn.images.push(...(part.images ?? []));
      if (part.role === "user") turn.status = part.status ?? "sent";
      continue;
    }
    if (part.kind === "reasoning") {
      // pi's thinking marker is NOT a row of its own: the live phase pulses
      // inside the assistant turn, and a finished phase leaves nothing behind.
      const turn = assistantTurn();
      if (part.text !== undefined) {
        turn.reasonings.push(part);
      } else if (part.state === "thinking") {
        turn.thinking = true;
      }
      continue;
    }
    blocks.push({ kind: "part", key: part.id, part });
  }

  return (
    <>
      {blocks.map((block) => {
        if (block.kind === "turn") {
          const hasContent =
            block.texts.length > 0 ||
            block.images.length > 0 ||
            block.calls.length > 0 ||
            block.reasonings.length > 0;
          if (!hasContent) return null;
          return (
            <div key={block.key} className={`vf-chat-msg vf-chat-msg-${block.role}`}>
              <span className="vf-chat-avatar" aria-hidden="true">
                {block.role === "user" ? <User size={13} /> : <Bot size={13} />}
              </span>
              <div className="vf-chat-bubble">
                {block.reasonings.map((part) => (
                  <Reasoning key={part.id} part={part} />
                ))}
                {block.texts.map((segment, index) => {
                  // Inline receipt (ticket ngf3nazorjj7zyyz2vw1xam9): the ticks
                  // trail the last text line inside `.vf-chat-text` — estamp,
                  // not a footer row — so the status adds zero bubble height.
                  const inlineReceipt =
                    index === block.texts.length - 1 &&
                    block.role === "user" &&
                    block.status !== undefined ? (
                      <Receipt status={block.status} />
                    ) : null;
                  return (
                    <div
                      key={`${block.key}-text-${index}`}
                      className="vf-chat-text"
                      data-testid={segment.streaming ? "chat-streaming" : undefined}
                    >
                      {renderChatMarkdown(segment.text)}
                      {segment.streaming && <span className="vf-chat-caret" aria-hidden="true" />}
                      {inlineReceipt}
                    </div>
                  );
                })}
                {block.images.length > 0 && <MessageImages images={block.images} />}
                {block.calls.length > 0 && (
                  <ToolRun calls={block.calls} states={block.states} />
                )}
                {/* Image-only user line: no text to trail, so the inline
                    receipt still renders (with no separate footer row). */}
                {block.role === "user" &&
                  block.status !== undefined &&
                  block.texts.length === 0 && <Receipt status={block.status} />}
              </div>
            </div>
          );
        }
        const part = block.part;
        switch (part.kind) {
          case "status":
            return (
              <div
                key={block.key}
                className="vf-chat-system"
                data-testid="chat-system-line"
                data-tone={part.tone}
              >
                {renderChatMarkdown(part.text)}
              </div>
            );
          case "approval":
            return (
              <ApprovalCard
                key={block.key}
                approval={part.approval}
                onApprove={onApprove}
                onDeny={onDeny}
              />
            );
          default:
            return null;
        }
      })}
    </>
  );
}

/**
 * The WhatsApp-style delivery tick on a user line (ticket
 * n25g60ursjbm10dhoxy9bsgb): one tick = sent, two = delivered, two in the
 * accent blue = read. The status is the SERVER's (a `receipt` frame); the
 * panel never infers it. The status word is an on-hover toolbar beside the
 * ticks (owner: "to the ticks add the on hover toolbar with the status"),
 * revealed by `.vf-chat-msg:hover` / `:focus-within`; the accessible name is
 * on the receipt itself so screen readers read it without hovering.
 */
const RECEIPT_LABELS: Record<StreamMessageStatus, string> = {
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
};

function Receipt({ status }: { status: StreamMessageStatus }): React.ReactElement {
  const label = RECEIPT_LABELS[status];
  return (
    <span
      className="vf-chat-receipt"
      data-testid="chat-receipt"
      data-status={status}
      role="status"
      aria-label={`Message status: ${label.toLowerCase()}`}
      title={`Message ${label.toLowerCase()}`}
    >
      <span className="vf-chat-receipt-ticks" aria-hidden="true">
        {status === "sent" ? <Check size={12} /> : <CheckCheck size={12} />}
      </span>
      <span className="vf-chat-receipt-status" data-testid="chat-receipt-status" aria-hidden="true">
        {label}
      </span>
    </span>
  );
}

/**
 * The approval card, for the parts path. The messages path still renders its
 * own copy inline (untouched, so the legacy wiring cannot regress); both are
 * pinned by the same `chat-approval` / `chat-approve` / `chat-deny` contract.
 */
function ApprovalCard({
  approval,
  onApprove,
  onDeny,
}: {
  approval: ChatApproval;
  onApprove: (approvalId: string) => void;
  onDeny: (approvalId: string) => void;
}): React.ReactElement {
  return (
    <div className="vf-chat-approval" data-testid="chat-approval" data-tool-name={approval.toolName}>
      <AlertTriangle size={14} aria-hidden="true" />
      <div className="vf-chat-approval-body">
        <div className="vf-chat-approval-title">
          Allow <code>{approval.toolName}</code>?
        </div>
        <pre className="vf-chat-approval-args">{approval.argsSummary}</pre>
        <div className="vf-chat-approval-actions">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            data-testid="chat-approve"
            onClick={() => onApprove(approval.approvalId)}
          >
            <Check size={13} aria-hidden="true" /> Approve
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            data-testid="chat-deny"
            onClick={() => onDeny(approval.approvalId)}
          >
            <Ban size={13} aria-hidden="true" /> Deny
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A reasoning part: the dots while it thinks; one collapsed line ONLY when a
 * harness ever sends reasoning text. pi announces the phase and drops the
 * content, so today this renders the pulse it always did — the capability is
 * here without a rewrite.
 */
function Reasoning({ part }: { part: Extract<ChatPart, { kind: "reasoning" }> }): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  if (part.text === undefined) {
    // The live phase is shown by the ONE activity line, never a second pulse.
    return <></>;
  }
  return (
    <div className="vf-chat-tool-run" data-testid="chat-reasoning" data-state={part.state}>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        className="vf-chat-tool-run-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="reasoning, show details"
      >
        <span className="vf-chat-tool-run-dot" aria-hidden="true" />
        <span className="vf-chat-tool-run-label">reasoning</span>
      </Button>
      {open && <pre className="vf-chat-tool-args">{part.text}</pre>}
    </div>
  );
}

export function ChatPanel({
  messages,
  parts,
  streamingText,
  approvals,
  status,
  statusMessage,
  onSend,
  onApprove,
  onDeny,
  onAbort,
  onClose,
  disabled,
  thinking,
  inputId,
  hideHeader,
}: ChatPanelProps) {
  const [draft, setDraft] = React.useState("");
  const [images, setImages] = React.useState<PastedImage[]>([]);
  const listRef = React.useRef<HTMLDivElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const busy = status === "busy";
  const inputDisabled = disabled === true || status === "connecting";
  const degraded =
    status === "unavailable" ||
    status === "no-pi" ||
    status === "no-auth" ||
    status === "error";
  // A closed session is not an error, but it IS terminal: the banner carries
  // the reason (statusMessage) and the composer locks — the board's stream
  // panel maps its close event onto status "closed" (dag86qw8bk9wp0owwesd2s1i).
  const closed = status === "closed";
  const locked = degraded || closed;
  const activity = deriveChatActivity({
    parts,
    messages,
    streamingText,
    thinking,
    approvals,
  });

  React.useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, parts, streamingText, approvals]);

  const imagesRef = React.useRef(images);
  imagesRef.current = images;
  React.useEffect(() => {
    // Revoke any previews still alive at unmount; per-send cleanup
    // revokes eagerly through the same URL API.
    const current = imagesRef.current;
    return () => {
      for (const img of current) URL.revokeObjectURL(img.previewUrl);
    };
  }, []);

  const send = async () => {
    const text = draft.trim();
    if (text.length === 0 && images.length === 0) return;
    if (inputDisabled || locked) return;
    // Read the bytes so the AGENT sees the screenshot, not just the panel
    // (ticket vtpvatqpwnpy57usd6l9zga7). An unreadable file is simply not
    // attached: the thumbnail still shows and the line still sends.
    const withData = await Promise.all(
      images.map(async (image) => {
        const data = await readAsBase64(image.file).catch(() => undefined);
        return {
          url: image.previewUrl,
          alt: image.file.name,
          mimeType: image.file.type || undefined,
          ...(data !== undefined ? { data } : {}),
        };
      }),
    );
    // The previews go WITH the Files (host may render them on the message),
    // so they are not revoked here — the transcript needs them. The composer
    // still revokes what it discards (remove ×) and what is left at unmount.
    onSend(
      text,
      images.map((i) => i.file),
      withData,
    );
    setDraft("");
    setImages([]);
  };

  /**
   * ONE image-intake path for both clipboard paste and the file chooser, so a
   * picked file becomes exactly the chip a pasted one does (and the same
   * `File`s ride `onSend`). Non-images are dropped here rather than drawn as a
   * broken thumbnail.
   */
  const queueImages = (files: File[]) => {
    if (files.length === 0) return;
    setImages((prev) => [
      ...prev,
      ...files.map((file, i) => ({
        id: `${Date.now()}-${i}-${file.name}`,
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files: File[] = [];
    const items = e.clipboardData ? Array.from(e.clipboardData.items) : [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file && file.type.startsWith("image/")) files.push(file);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    queueImages(files);
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const files = Array.from(input.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    // Clear the picker's value so choosing the SAME file again still fires
    // `change` (browsers suppress it when the selection is unchanged).
    input.value = "";
    queueImages(files);
  };

  return (
    <div data-testid="chat-panel" className="vf-chat-panel" role="dialog" aria-label="Agent chat">
      {/* The keyframes are injected only while the ONE activity line is
          actually moving, and removed when it settles (the injection IS the
          signal the tests read). Idle never carries a pulse. */}
      {activity.moving && <style id={THINKING_STYLE_ID}>{THINKING_KEYFRAMES}</style>}
      {!hideHeader && (
        <div className="vf-chat-head">
          <Bot size={16} aria-hidden="true" />
          <span className="vf-chat-title">Agent</span>
          {busy && (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              className="vf-chat-abort"
              onClick={onAbort}
              aria-label="Stop the agent"
              data-testid="chat-abort"
            >
              <Square size={12} aria-hidden="true" /> Stop
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="vf-chat-close"
            onClick={onClose}
            aria-label="Close chat"
            data-testid="chat-close"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      )}

      {locked && (
        <div className="vf-chat-degraded" data-testid="chat-degraded" data-status={status}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            {status === "no-pi" &&
              "Chat needs the pi CLI — install pi to talk to the agent."}
            {status === "no-auth" &&
              "Chat needs a signed-in pi provider — run pi auth in your terminal."}
            {status === "unavailable" &&
              "Agent chat is off for this server."}
            {status === "error" && (statusMessage ?? "Chat hit an error — retry below.")}
            {closed && (statusMessage ?? "Chat closed.")}
          </span>
        </div>
      )}

      <div ref={listRef} className="vf-chat-list" data-testid="chat-messages">
        {parts !== undefined && (
          <PartsTranscript parts={parts} onApprove={onApprove} onDeny={onDeny} />
        )}
        {parts === undefined &&
          messages.map((m) =>
          // A SYSTEM row is the board talking, not the agent: it gets a muted
          // line instead of an avatar and a bubble, so "closed · <reason>" or a
          // refusal cannot be misread as the agent having said it
          // (jrpnca2zez2vlvo4be4xcyyyz).
          m.role === "system" ? (
            <div key={m.id} className="vf-chat-system" data-testid="chat-system-line">
              {m.text.length > 0 && renderChatMarkdown(m.text)}
            </div>
          ) : m.text.trim().length === 0 &&
              (m.toolCalls ?? []).length === 0 &&
              (m.images ?? []).length === 0
            ? null
            : (
          <div key={m.id} className={`vf-chat-msg vf-chat-msg-${m.role}`}>
            <span className="vf-chat-avatar" aria-hidden="true">
              {m.role === "user" ? <User size={13} /> : <Bot size={13} />}
            </span>
            <div className="vf-chat-bubble">
              {m.text.length > 0 && (
                <div className="vf-chat-text">{renderChatMarkdown(m.text)}</div>
              )}
              {(m.images ?? []).length > 0 && <MessageImages images={m.images ?? []} />}
              {(m.toolCalls ?? []).length > 0 && <ToolRun calls={m.toolCalls ?? []} />}
            </div>
          </div>
          ),
        )}
        {parts === undefined && streamingText.length > 0 && (
          <div className="vf-chat-msg vf-chat-msg-assistant">
            <span className="vf-chat-avatar" aria-hidden="true">
              <Bot size={13} />
            </span>
            <div className="vf-chat-bubble">
              <div className="vf-chat-text" data-testid="chat-streaming">
                {renderChatMarkdown(streamingText)}
                <span className="vf-chat-caret" aria-hidden="true" />
              </div>
            </div>
          </div>
        )}
        {parts === undefined &&
          approvals.map((a) => (
          <div
            key={a.approvalId}
            className="vf-chat-approval"
            data-testid="chat-approval"
            data-tool-name={a.toolName}
          >
            <AlertTriangle size={14} aria-hidden="true" />
            <div className="vf-chat-approval-body">
              <div className="vf-chat-approval-title">
                Allow <code>{a.toolName}</code>?
              </div>
              <pre className="vf-chat-approval-args">{a.argsSummary}</pre>
              <div className="vf-chat-approval-actions">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  data-testid="chat-approve"
                  onClick={() => onApprove(a.approvalId)}
                >
                  <Check size={13} aria-hidden="true" /> Approve
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  data-testid="chat-deny"
                  onClick={() => onDeny(a.approvalId)}
                >
                  <Ban size={13} aria-hidden="true" /> Deny
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <ChatActivityStatus activity={activity} />

      <div className="vf-chat-input-row">
        <button
          type="button"
          className="vf-chat-clip"
          aria-label="Attach images"
          title="Attach images"
          data-testid="chat-attach"
          onClick={() => fileInputRef.current?.click()}
          disabled={inputDisabled || locked}
        >
          <Paperclip size={14} aria-hidden="true" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          data-testid="chat-attach-input"
          style={{ display: "none" }}
          onChange={onFileChange}
        />
        <textarea
          data-testid="chat-input"
          id={inputId}
          value={draft}
          disabled={inputDisabled || locked}
          placeholder={
            closed
              ? "Chat closed"
              : degraded
                ? "Chat unavailable"
                : "Ask the agent… (paste or attach images)"
          }
          // The board's e2e pins this accessible name (dag86qw8bk9wp0owwesd2s1i).
          aria-label="Message the agent"
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {disabled === true ? (
          // The composer is dead ON PURPOSE (stream.input off): say so instead
          // of shipping a silently disabled send button (luxscyloiydtiq0wse2to97f).
          <span
            data-testid="chat-view-only"
            style={{
              flexShrink: 0,
              maxWidth: 150,
              padding: "0 6px 4px",
              fontSize: 11,
              lineHeight: 1.4,
              textAlign: "right",
              color: "var(--t-text-faint)",
            }}
          >
            view only — the agent accepts no input here
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            // type="submit" is the selector the board's Playwright pins
            // (#agent-stream-panel button[type="submit"], dag86qw8bk9wp0owwesd2s1i).
            // The button is NOT inside a form, so onClick stays the one send
            // path — no submit event fires, no double-send.
            type="submit"
            data-testid="chat-send"
            onClick={send}
            disabled={
              inputDisabled || locked || (draft.trim().length === 0 && images.length === 0)
            }
            aria-label="Send message"
          >
            <Send size={15} aria-hidden="true" />
          </Button>
        )}
      </div>

      {images.length > 0 && (
        // BELOW the field, in the layout (owner, 2026-12-10): an attachment is
        // part of the composer, not a sticker floating over it. Each is a chip
        // with its own image, and the remove control sits INSIDE the chip —
        // the old markup overlaid a stray icon and floated the × outside the
        // 48 px box, which is what looked broken.
        <div className="vf-chat-previews" data-testid="chat-previews">
          {images.map((img) => (
            <span key={img.id} className="vf-chat-preview">
              <img src={img.previewUrl} alt={img.file.name} />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                className="vf-chat-preview-x"
                aria-label={`Remove ${img.file.name}`}
                title={`Remove ${img.file.name}`}
                onClick={() =>
                  setImages((prev) => {
                    URL.revokeObjectURL(img.previewUrl);
                    return prev.filter((p) => p.id !== img.id);
                  })
                }
              >
                <X size={11} aria-hidden="true" />
              </Button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
