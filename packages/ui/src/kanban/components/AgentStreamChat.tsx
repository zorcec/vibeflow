/**
 * Agent stream panel — the board-scoped, 1-1 chat a human opens by clicking an
 * agent (child 5 of the streaming-chat feature; parent esh964fr5jlde6d8ptv0q6h7).
 *
 * WHERE IT LIVES: next to the board, never inside a task. The entry point is
 * the AGENT in the Watching popover; a task panel never hosts this, and the
 * per-task chat tab is dead by owner decision.
 *
 * WHAT IT IS NOT: a transcript, a notification, or a memory. Frames arrive from
 * a per-chat ring that dies with the chat; nothing is persisted here; closing
 * the panel closes the stream (which is what makes the agent's session end).
 *
 * A THIN HOST OVER ChatPanel (dag86qw8bk9wp0owwesd2s1i): this component keeps
 * only what must not diverge between transports — ordering, dedupe by `seq`,
 * the honest empty/closed states, input gating — and maps its frames onto
 * ChatPanel props, so the board renders the SAME chat component and one visual
 * language as the overlay. Markdown, streaming caret, thinking pulse and the
 * composer come from ChatPanel for free; the frame→prop mapping lives in
 * `mapFramesToChat` below.
 *
 * TRANSPORT IS INJECTED. The local board hands in a `ws` transport
 * (`/api/stream/chats/:id?since=`), the hosted board hands in a Socket.IO one
 * (`stream:open` / `stream:frame` / `stream:close`). This component owns only
 * the part that must not diverge between them: ordering, dedupe by `seq`, the
 * empty/closed states, and forwarding typed input to the transport.
 */
import * as React from "react";
import type { StreamFrame } from "@vibeflow-tools/shared";
import {
  ChatPanel,
  type ChatApproval,
  type ChatImage,
  type ChatMessage,
  type ChatPanelStatus,
  type ChatToolCall,
} from "../../ChatPanel";
import { framesToParts, groupFrames } from "./shared/chatParts";
import { queuedTicketsLabel } from "../queued-tickets";
import {
  historyFor,
  readChatTranscripts,
  writeChatTranscript,
} from "./shared/chatTranscriptCache";

// groupFrames lives in shared/chatParts (one implementation of the delta-run
// merge); re-exported here because the panel's tests import it from this module.
export { groupFrames };

/**
 * The width of the docked chat on the right edge of the board — ONE constant
 * shared by the dock itself and every host that lays out panels beside it
 * (ticket vu3fc89swv7ms0h52xf62hwk), so the two cannot drift apart.
 */
export const AGENT_CHAT_DOCK_WIDTH = 380;

/** A frame as this panel renders it — the shared contract's shape, verbatim. */
export type ChatFrame = StreamFrame;

/** Anything that can carry frames for one chat. Closed = `onClose` fires. */
export interface ChatTransport {
  /**
   * Type a line into the chat (the board relays it to the agent).
   *
   * `images` are the pasted attachments' references (chat images,
   * vtpvatqpwnpy57usd6l9zga7) — OPTIONAL and additive: a transport with no
   * wire for them (today's `StreamViewerInput` is `{t:'input', text}`) simply
   * ignores the argument and sends the text it always sent. A transport that
   * CAN carry them (slice b: upload, then ids/urls) takes them here.
   */
  send(text: string, images?: ChatImage[]): void;
  /** Leave the chat; the agent's session is terminated by the board. */
  close(): void;
  /** Subscribe to frames + terminal close. Returns an unsubscribe. */
  subscribe(handlers: {
    onFrames: (frames: ChatFrame[], nextSeq: number, open: boolean) => void;
    onClose: (reason: string) => void;
  }): () => void;
}

export interface AgentStreamChatProps {
  /** The agent this chat belongs to — a name, not an id, is what a human reads. */
  agent: string;
  /**
   * Tickets assigned to this agent that are still waiting for it — the board's
   * own count (`queuedTicketCount` over the host's task list), handed in so the
   * panel cannot recount mid-render (P2-2, hpgyflru9hi11qvlin9g3nx6).
   *
   * CHROME, not a frame: the number states a fact the board already knows. An
   * absent or zero count renders NOTHING (never "Queued 0"), and the line is
   * deliberately not a button — a click would have to lead somewhere real, and
   * the board has no per-agent ticket view yet. A dead click is worse than no
   * chrome.
   */
  queuedTickets?: number;
  /** Created by the click: `openStreamChat()` → chatId + since. */
  chatId: string;
  transport: ChatTransport;
  /** Panel close (X / Escape / the row toggled again). */
  onClose: () => void;
  /**
   * False when the agent declared it does not accept typed input (opt-out,
   * ticket e8y6imlsgzqd9ni27x5wqh56). The composer is then shown DISABLED with
   * the reason — never a box that silently drops what a human types.
   */
  inputAllowed?: boolean;
}

/** The honest states of a chat that has produced nothing yet, verbatim. */
const EMPTY_WAITING = "Opening a fresh session — nothing is sent to the agent until now.";
const EMPTY_SILENT = "No output yet.";
const EMPTY_CLOSED = "The stream closed before the agent said anything.";

/**
 * Attach the previews a send handed over to the user frame the SERVER echoes
 * back (chat images, vtpvatqpwnpy57usd6l9zga7). The wire stays text-only —
 * `StreamViewerInput` has no images — so the object URLs never leave the page:
 * they ride along here, keyed by the line they were sent with, and are stamped
 * onto the echo as `meta.images`, which is exactly the field slice (b)'s
 * upload endpoint will fill from the server. A frame with no match (history,
 * replay, a text-only send) passes through untouched.
 */
function stampUserImages(frames: ChatFrame[], sent: Map<string, ChatImage[]>): ChatFrame[] {
  let stamped = frames;
  frames.forEach((frame, index) => {
    if (frame.kind !== "user") return;
    const images = sent.get(frame.text ?? "");
    if (images === undefined) return;
    sent.delete(frame.text ?? ""); // one echo consumes the send it belongs to
    if (stamped === frames) stamped = [...frames];
    stamped[index] = { ...frame, meta: { ...frame.meta, images } };
  });
  return stamped;
}

/**
 * No approval cards ever reach this surface (thin meta cannot carry them —
 * approvals stay as today, out of scope), but ChatPanel's contract requires
 * the callbacks; the panel only renders approvals when the array is non-empty.
 */
const APPROVALS: ChatApproval[] = [];
/** Never called while APPROVALS is empty and the status is never "busy". */
const noop = (): void => {};

/** A row this panel maps: a single frame, or one run of consecutive deltas. */

interface MappedChat {
  messages: ChatMessage[];
  streamingText: string;
  thinking: boolean;
  status: ChatPanelStatus;
  statusMessage?: string;
}

/**
 * FRAME → PROP mapping (dag86qw8bk9wp0owwesd2s1i) — every semantic of the old
 * frame-log, in ChatPanel's vocabulary:
 *   user frame → user message · settled message → assistant message ·
 *   trailing delta run → streamingText (one joined value, caret attached) ·
 *   earlier delta runs → assistant messages · tool frame → a tool card ·
 *   status/system frame → system message, EXCEPT the newest "thinking" status
 *   (consumed by ChatPanel's thinking pulse while it is newest) ·
 *   close → status "closed" + statusMessage "closed · <reason>".
 * The duplicate-final-message drop lives in groupFrames (above).
 */
function mapFramesToChat(
  frames: ChatFrame[],
  opts: { waiting: boolean; open: boolean; closedReason: string | null },
): MappedChat {
  const newest = frames.length > 0 ? frames[frames.length - 1] : undefined;
  const thinking =
    newest !== undefined && newest.kind === "status" && newest.text === "thinking";

  // A close arrives two ways — the transport's onClose(reason) or a `close`
  // frame inside a batch — and both end as the panel's closed status.
  const closeFrame = [...frames].reverse().find((frame) => frame.kind === "close");
  const isClosed = !opts.open || opts.closedReason !== null || closeFrame !== undefined;
  const reason = opts.closedReason ?? closeFrame?.text;

  const messages: ChatMessage[] = [];
  let streamingText = "";

  if (frames.length === 0) {
    messages.push({
      id: "empty",
      role: "system",
      text: opts.waiting
        ? opts.closedReason !== null
          ? EMPTY_CLOSED
          : EMPTY_WAITING
        : EMPTY_SILENT,
    });
  } else {
    const rows = groupFrames(frames);
    const last = rows.length - 1;
    rows.forEach((row, index) => {
      if (row.kind === "run") {
        const text = row.frames.map((delta) => delta.text ?? "").join("");
        if (index === last) {
          streamingText = text;
        } else {
          messages.push({ id: `run-${row.frames[0].seq}`, role: "assistant", text });
        }
        return;
      }
      const frame = row.frame;
      if (frame.kind === "close") return; // folded into status/statusMessage
      // Delivery receipts annotate the user message; they are not lines.
      if (frame.kind === "receipt") return;
      if (frame === newest && thinking) return; // consumed by the pulse
      // The OPEN ACKNOWLEDGEMENT is not a message from the agent. Every chat
      // begins with a `live` status frame (the adapter's "the session is
      // attached" signal) and the panel header already shows `live` — the
      // transcript repeated it in a bubble carrying the agent's avatar and its
      // copy/edit actions, which reads as the agent having replied with the
      // word "live" (jrpnca2zez2vlvo4be4xcyyyz). Genuine status lines
      // (refusals, "closed · <reason>") still come through below.
      if (frame.kind === "status" && frame.text === "live") return;
      messages.push(frameToMessage(frame));
    });
  }

  return {
    messages,
    streamingText,
    thinking,
    status: isClosed ? "closed" : "ready",
    statusMessage: isClosed
      ? reason !== undefined && reason !== ""
        ? `closed · ${reason}`
        : "closed"
      : undefined,
  };
}

/** One frame → one ChatPanel message (the run rows are handled by the caller). */
function frameToMessage(frame: ChatFrame): ChatMessage {
  const id = `frame-${frame.seq}`;
  if (frame.kind === "tool") {
    const tool = frame.tool;
    const toolCalls: ChatToolCall[] =
      tool === undefined
        ? []
        : [
            {
              toolCallId: id,
              toolName: tool.name,
              // `detail` is the only payload a tool frame carries — it becomes
              // the card's args preview (the mapping's argsSummary).
              args: tool.detail ?? {},
              done: tool.status !== "running",
              isError: tool.status === "error",
            },
          ];
    return { id, role: "assistant", text: "", toolCalls };
  }
  if (frame.kind === "user") return { id, role: "user", text: frame.text ?? "" };
  if (frame.kind === "message") return { id, role: "assistant", text: frame.text ?? "" };
  // status + system frames stay visible in the transcript as system lines.
  return { id, role: "system", text: frame.text ?? "" };
}

export function AgentStreamChat({
  agent,
  chatId,
  transport,
  onClose,
  inputAllowed = true,
  queuedTickets = 0,
}: AgentStreamChatProps) {
  // Order is the server's: `seq` is monotonic per chat, so the panel keeps a
  // map keyed by seq and appends whatever is new. A replay after reconnect
  // therefore cannot duplicate a line, and a gap cannot be silently papered
  // over (the empty state renders until the first frame batch arrives).
  // Rehydrate this agent's conversation (j0pdujxqahbncilwyhmoa0mn): the chats
  // BEFORE this one render as history, and the chat being opened continues from
  // its own stored frames when the board hands back the same chatId — replay
  // then dedupes by seq, so nothing is printed twice.
  const [history] = React.useState<ChatFrame[]>(() => historyFor(agent, chatId));
  const [frames, setFrames] = React.useState<ChatFrame[]>(
    () => readChatTranscripts(agent).find((chat) => chat.chatId === chatId)?.frames ?? [],
  );
  const [open, setOpen] = React.useState(true);
  const [closedReason, setClosedReason] = React.useState<string | null>(null);
  const [waiting, setWaiting] = React.useState(true);

  // Previews handed to `send`, keyed by the line they went out with, waiting
  // for that line's echo (stampUserImages, below).
  const sentImages = React.useRef(new Map<string, ChatImage[]>());

  React.useEffect(() => {
    const unsubscribe = transport.subscribe({
      onFrames: (incoming, _nextSeq, stillOpen) => {
        setWaiting(false);
        setOpen(stillOpen);
        // Pasted previews are stamped onto the echoed user line BEFORE the
        // frames reach state: `framesToParts` then reads `meta.images` the
        // same way it will when the server sends it (slice b).
        const withImages = stampUserImages(incoming, sentImages.current);
        setFrames((prev) => {
          const seen = new Set(prev.map((f) => f.seq));
          const fresh = withImages.filter((f) => !seen.has(f.seq));
          if (fresh.length === 0) return prev;
          return [...prev, ...fresh].sort((a, b) => a.seq - b.seq);
        });
      },
      onClose: (reason) => {
        setOpen(false);
        setClosedReason(reason);
        setWaiting(false);
      },
    });
    return unsubscribe;
  }, [transport]);

  // Persist the LIVE conversation only: the cached history's frames carry
  // shifted seq bands that must never be written back (they are re-derived on
  // read), and an empty cache entry would erase a stored conversation.
  React.useEffect(() => {
    if (frames.length === 0) return;
    writeChatTranscript(agent, chatId, frames);
  }, [agent, chatId, frames]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Mapped once per state change: ChatPanel's auto-scroll effect keys on
  // message identity, so a fresh array on every board re-render would yank
  // the transcript to the bottom under someone reading up there.
  // The board renders from the PARTS MODEL (ticket iq4q4j72bexmofkzmueiq6wc):
  // one pure derivation of what the frames mean, shared with any future host.
  // ChatPanel takes `parts` and ignores the legacy props; the panel's closed
  // status still comes from the host, because a `close` frame is not a part.
  const parts = React.useMemo(
    () => framesToParts([...history, ...frames], {
      waiting,
      closedReason,
      // Approvals are not wired into this panel yet (APPROVALS below is the
      // empty constant); when they are, they arrive as parts here.
      approvals: [],
    }),
    [history, frames, waiting, closedReason],
  );

  const handleSend = (text: string, _files: File[], previews?: ChatImage[]) => {
    // The stream transport is text-only (StreamViewerInput has no images):
    // what ChatPanel collects as pasted images has no wire path here, so only
    // the text reaches the agent — slice (b) uploads the bytes. What the
    // transcript CAN show is already in memory: the previews are kept for the
    // echo and passed along for a transport that does support them.
    if (text.length === 0 || !open || !inputAllowed) return;
    if (previews !== undefined && previews.length > 0) {
      sentImages.current.set(text, previews);
    }
    transport.send(text, previews);
  };

  // The panel's CLOSED state is the host's, not a part: a `close` frame folds
  // into this status line rather than becoming a transcript row
  // (iq4q4j72bexmofkzmueiq6wc).
  const closeFrame = [...frames].reverse().find((frame) => frame.kind === "close");
  const isClosed = !open || closedReason !== null || closeFrame !== undefined;
  const closeReason = closedReason ?? closeFrame?.text;
  const statusMessage = isClosed
    ? closeReason !== undefined && closeReason !== ""
      ? `closed · ${closeReason}`
      : "closed"
    : undefined;

  // Read from the prop, NEVER recomputed here: the host counts once per data
  // read, so an unrelated re-render (a streamed token, a WS patch) cannot make
  // the number blink. Null = the panel says nothing.
  const queuedLabel = queuedTicketsLabel(queuedTickets);

  return (
    <aside
      id="agent-stream-panel"
      role="complementary"
      aria-label={`Chat with ${agent}`}
      data-chat-id={chatId}
      style={{
        display: "flex",
        flexDirection: "column",
        // The dock fills the board row: height:100% + minHeight:0 are the
        // height chain that keeps .vf-chat-list the scrolling element instead
        // of the panel growing past the viewport (ticket vu3fc89swv7ms0h52xf62hwk).
        height: "100%",
        minHeight: 0,
        width: AGENT_CHAT_DOCK_WIDTH,
        maxWidth: "100vw",
        flexShrink: 0,
        borderLeft: "1px solid var(--t-border)",
        background: "var(--t-surface, var(--t-bg))",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px",
          borderBottom: "1px solid var(--t-border)",
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--t-text)" }}>{agent}</span>
        <span
          id="agent-stream-state"
          data-state={isClosed ? "closed" : "open"}
          style={{ fontSize: 10, color: "var(--t-text-faint)" }}
        >
          {/* The badge says WHICH state; the reason itself is ChatPanel's
              statusMessage — one place shows it, not two (dag86qw8bk9wp0owwesd2s1i). */}
          {isClosed ? "closed" : "live"}
        </span>
        {queuedLabel !== null && (
          // A plain span on purpose (see the prop's doc): the number is a fact,
          // not an affordance. `data-queued` carries it as data so a browser pin
          // reads the count instead of parsing copy.
          <span
            id="agent-stream-queued"
            data-queued={queuedTickets}
            title={`${queuedLabel} — the board lists them under ${agent}`}
            style={{ fontSize: 10, color: "var(--t-text-muted)", whiteSpace: "nowrap" }}
          >
            {queuedLabel}
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          style={{
            marginLeft: "auto",
            background: "transparent",
            border: "none",
            color: "var(--t-text-muted)",
            cursor: "pointer",
            fontSize: 14,
            lineHeight: 1,
            padding: 2,
          }}
        >
          ×
        </button>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <ChatPanel
          messages={[]}
          parts={parts}
          streamingText={""}
          approvals={APPROVALS}
          status={isClosed ? "closed" : "ready"}
          statusMessage={statusMessage}
          onSend={handleSend}
          onApprove={noop}
          onDeny={noop}
          onAbort={noop}
          onClose={onClose}
          disabled={!inputAllowed}
          thinking={false}
          // The shell owns the header + the single close button above.
          hideHeader
          // The board's Playwright fills this id (dag86qw8bk9wp0owwesd2s1i).
          inputId="agent-stream-input"
        />
      </div>
    </aside>
  );
}
