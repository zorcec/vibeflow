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
  type ChatMessage,
  type ChatPanelStatus,
  type ChatToolCall,
} from "../../ChatPanel";
import {
  historyFor,
  readChatTranscripts,
  writeChatTranscript,
} from "./shared/chatTranscriptCache";

/** A frame as this panel renders it — the shared contract's shape, verbatim. */
export type ChatFrame = StreamFrame;

/** Anything that can carry frames for one chat. Closed = `onClose` fires. */
export interface ChatTransport {
  /** Type a line into the chat (the board relays it to the agent). */
  send(text: string): void;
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
 * No approval cards ever reach this surface (thin meta cannot carry them —
 * approvals stay as today, out of scope), but ChatPanel's contract requires
 * the callbacks; the panel only renders approvals when the array is non-empty.
 */
const APPROVALS: ChatApproval[] = [];
/** Never called while APPROVALS is empty and the status is never "busy". */
const noop = (): void => {};

/** A row this panel maps: a single frame, or one run of consecutive deltas. */
type FrameRow = { kind: "run"; frames: ChatFrame[] } | { kind: "single"; frame: ChatFrame };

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
 * repeats is dropped (dag86qw8bk9wp0owwesd2s1i — in ChatPanel's vocabulary
 * the settled message is the persistent copy and the run was only ever the
 * streaming one), so the reply still prints exactly once. The local adapter
 * settles with an EMPTY `message` (pi-rpc.ts), which never equals a non-empty
 * run and still renders as the turn boundary, so both harnesses look the same
 * on screen.
 */
function groupFrames(frames: ChatFrame[]): FrameRow[] {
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

  React.useEffect(() => {
    const unsubscribe = transport.subscribe({
      onFrames: (incoming, _nextSeq, stillOpen) => {
        setWaiting(false);
        setOpen(stillOpen);
        setFrames((prev) => {
          const seen = new Set(prev.map((f) => f.seq));
          const fresh = incoming.filter((f) => !seen.has(f.seq));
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
  const chat = React.useMemo(
    () => mapFramesToChat([...history, ...frames], { waiting, open, closedReason }),
    [history, frames, waiting, open, closedReason],
  );

  const handleSend = (text: string) => {
    // The stream transport is text-only (StreamViewerInput has no images):
    // what ChatPanel collects as pasted images has no wire path here and is
    // not sent — text always is.
    if (text.length === 0 || !open || !inputAllowed) return;
    transport.send(text);
  };

  const isClosed = chat.status === "closed";

  return (
    <aside
      id="agent-stream-panel"
      role="complementary"
      aria-label={`Chat with ${agent}`}
      data-chat-id={chatId}
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        width: 380,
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
          messages={chat.messages}
          streamingText={chat.streamingText}
          approvals={APPROVALS}
          status={chat.status}
          statusMessage={chat.statusMessage}
          onSend={handleSend}
          onApprove={noop}
          onDeny={noop}
          onAbort={noop}
          onClose={onClose}
          disabled={!inputAllowed}
          thinking={chat.thinking}
          // The shell owns the header + the single close button above.
          hideHeader
          // The board's Playwright fills this id (dag86qw8bk9wp0owwesd2s1i).
          inputId="agent-stream-input"
        />
      </div>
    </aside>
  );
}
