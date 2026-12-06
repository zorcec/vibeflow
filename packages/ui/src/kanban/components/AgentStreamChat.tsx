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
 * TRANSPORT IS INJECTED. The local board hands in a `ws` transport
 * (`/api/stream/chats/:id?since=`), the hosted board hands in a Socket.IO one
 * (`stream:open` / `stream:frame` / `stream:close`). This component owns only
 * the part that must not diverge between them: ordering, dedupe by `seq`,
 * auto-scroll, input gating, and the honest empty/closed states.
 */
import * as React from "react";
import type { StreamFrame, StreamFrameKind } from "@vibeflow-tools/shared";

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
  /** Test seam: disables the auto-scroll effect's smooth behaviour. */
  instantScroll?: boolean;
}

const KIND_STYLE: Record<
  StreamFrameKind,
  { label?: string; color: string; italic?: boolean }
> = {
  delta: { color: "var(--t-text-body)" },
  message: { color: "var(--t-text)" },
  tool: { label: "tool", color: "var(--t-text-muted)" },
  status: { label: "status", color: "var(--t-text-faint)", italic: true },
  user: { label: "you", color: "var(--t-accent)" },
  system: { label: "system", color: "var(--t-text-faint)", italic: true },
  close: { label: "closed", color: "var(--t-text-faint)", italic: true },
};

/**
 * Frames render as a line each. `delta` runs are coalesced by the SERVER, so the
 * panel does not try to merge them again — it would undo the server's batching
 * and make two viewers disagree about line breaks.
 */
function frameLine(frame: ChatFrame, index: number): React.ReactNode {
  const style = KIND_STYLE[frame.kind];
  const prefix =
    style.label !== undefined ? (
      <span
        style={{
          flexShrink: 0,
          fontSize: 10,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          color: "var(--t-text-faint)",
          paddingTop: 2,
        }}
      >
        {style.label}
      </span>
    ) : null;
  const tool =
    frame.tool !== undefined ? (
      <span style={{ color: "var(--t-text-faint)", fontSize: 11 }}>
        {frame.tool.name}
        {frame.tool.status === "running" ? " …" : frame.tool.status === "ok" ? " ✓" : " ✗"}
      </span>
    ) : null;
  return (
    <div
      key={`${frame.seq}-${index}`}
      data-frame-seq={frame.seq}
      data-frame-kind={frame.kind}
      style={{
        display: "flex",
        gap: 8,
        alignItems: "baseline",
        padding: "3px 0",
        fontSize: 12,
        lineHeight: 1.5,
        color: style.color,
        fontStyle: style.italic === true ? "italic" : undefined,
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
      }}
    >
      {prefix}
      {frame.text !== undefined && <span style={{ flex: 1, minWidth: 0 }}>{frame.text}</span>}
      {tool}
    </div>
  );
}

export function AgentStreamChat({
  agent,
  chatId,
  transport,
  onClose,
  instantScroll = false,
  inputAllowed = true,
}: AgentStreamChatProps) {
  // Order is the server's: `seq` is monotonic per chat, so the panel keeps a
  // map keyed by seq and appends whatever is new. A replay after reconnect
  // therefore cannot duplicate a line, and a gap cannot be silently papered
  // over (the boot counter renders "…" until the first frame batch arrives).
  const [frames, setFrames] = React.useState<ChatFrame[]>([]);
  const [open, setOpen] = React.useState(true);
  const [closedReason, setClosedReason] = React.useState<string | null>(null);
  const [text, setText] = React.useState("");
  const [waiting, setWaiting] = React.useState(true);
  const bodyRef = React.useRef<HTMLDivElement>(null);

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

  // Auto-scroll only while the reader is at the bottom: jumping to the newest
  // line under someone who scrolled up to read is the classic chat bug.
  React.useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [frames, instantScroll]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed === "" || !open || !inputAllowed) return;
    transport.send(trimmed);
    setText("");
  };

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
          data-state={closedReason !== null ? "closed" : open ? "open" : "closed"}
          style={{ fontSize: 10, color: "var(--t-text-faint)" }}
        >
          {closedReason !== null
            ? `closed · ${closedReason}`
            : open
              ? "live"
              : "closed"}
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

      <div
        ref={bodyRef}
        id="agent-stream-frames"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "8px 12px",
          display: "flex",
          flexDirection: "column-reverse",
          justifyContent: "flex-end",
        }}
      >
        {frames.length === 0 ? (
          <p style={{ fontSize: 11, color: "var(--t-text-faint)", padding: "6px 0" }}>
            {waiting
              ? closedReason !== null
                ? "The stream closed before the agent said anything."
                : "Opening a fresh session — nothing is sent to the agent until now."
              : "No output yet."}
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {frames.map(frameLine)}
          </div>
        )}
      </div>

      <form
        onSubmit={submit}
        style={{
          display: "flex",
          gap: 8,
          padding: "10px 12px",
          borderTop: "1px solid var(--t-border)",
        }}
      >
        <input
          id="agent-stream-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            !open
              ? "Chat closed"
              : inputAllowed
                ? "Type to this agent…"
                : "This agent is view-only"
          }
          disabled={!open || !inputAllowed}
          aria-label="Message the agent"
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            padding: "6px 8px",
            borderRadius: 8,
            border: "1px solid var(--t-border)",
            background: "transparent",
            color: "var(--t-text)",
          }}
        />
        <button
          type="submit"
          disabled={!open || !inputAllowed || text.trim() === ""}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: "6px 12px",
            borderRadius: 8,
            border: "1px solid var(--t-border)",
            background: "var(--t-accent)",
            color: "#fff",
            cursor: open && text.trim() !== "" ? "pointer" : "default",
            opacity: open ? 1 : 0.5,
          }}
        >
          Send
        </button>
      </form>
    </aside>
  );
}
