/**
 * Local board transport for the agent stream panel (child 5 of the streaming
 * chat feature). One raw websocket per chat, on the path the board already
 * serves: `/api/stream/chats/<chatId>?since=<seq>`.
 *
 * Why a hand-rolled socket and not the board's existing connection: the local
 * board's websocket is a one-way board-events socket (it broadcasts task
 * changes), while a chat is a bidirectional, per-chat stream with its own ring
 * and its own lifetime. The hosted board reuses Socket.IO instead; this file is
 * the local half of the same `ChatTransport` interface, so the panel is
 * identical on both.
 *
 * Deliberate: no reconnect loop. A chat is a window — if the socket drops, the
 * panel says closed and the human re-clicks; silently re-opening a session the
 * agent has already torn down would be a lie. (`?since=` exists for a viewer
 * that reconnects deliberately, which needs the chatId to still be open.)
 */
import type { ChatImage, ChatTransport, ChatFrame } from "@vibeflow-tools/ui";
import { streamSocketUrl } from "@vibeflow-tools/ui";

interface ServerFrames {
  t?: string;
  frames?: unknown;
  nextSeq?: unknown;
  open?: unknown;
  reason?: unknown;
}

function isFrame(raw: unknown): raw is ChatFrame {
  if (typeof raw !== "object" || raw === null) return false;
  const f = raw as Record<string, unknown>;
  return (
    typeof f.seq === "number" &&
    Number.isInteger(f.seq) &&
    f.seq > 0 &&
    typeof f.at === "string" &&
    typeof f.kind === "string" &&
    typeof f.role === "string"
  );
}

export interface LocalStreamTransportOptions {
  chatId: string;
  /** Last seq already seen (0 for a fresh chat; the board answers `since`). */
  since: number;
  /** Test seam: injectable WebSocket implementation. */
  WebSocketImpl?: typeof WebSocket;
}

/**
 * A stable id for one typed line (ticket n25g60ursjbm10dhoxy9bsgb). The board
 * stamps it onto the stored user frame's `meta.clientId` and echoes it, so a
 * send can be correlated with its server confirmation — the client still never
 * renders a line the server did not accept. Bounded to the protocol's cap.
 */
function newClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the timestamp id */
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createLocalStreamTransport({
  chatId,
  since,
  WebSocketImpl,
}: LocalStreamTransportOptions): ChatTransport {
  const Impl = WebSocketImpl ?? WebSocket;
  let socket: WebSocket | null = null;
  let closed = false;
  let handlers: Parameters<ChatTransport["subscribe"]>[0] | null = null;
  /** Lines typed before the socket opened; images travel with their line. */
  const queued: Array<{
    text: string;
    images?: Array<{ mimeType: string; data: string }>;
    clientId: string;
  }> = [];

  const start = () => {
    socket = new Impl(
      streamSocketUrl(`/api/stream/chats/${encodeURIComponent(chatId)}?since=${since}`),
    );
    socket.addEventListener("open", () => {
      for (const item of queued.splice(0)) {
        // Images ride WITH the line when the panel could read them; the board
        // validates the caps and hands them to the agent (never to the ring).
        socket?.send(
          JSON.stringify({
            t: "input",
            text: item.text,
            clientId: item.clientId,
            ...(item.images !== undefined && item.images.length > 0
              ? { images: item.images }
              : {}),
          }),
        );
      }
    });
    socket.addEventListener("message", (event: MessageEvent) => {
      let body: ServerFrames;
      try {
        body = JSON.parse(String(event.data)) as ServerFrames;
      } catch {
        return;
      }
      if (body.t === "frames") {
        const frames = Array.isArray(body.frames) ? body.frames.filter(isFrame) : [];
        const nextSeq = typeof body.nextSeq === "number" ? body.nextSeq : 0;
        handlers?.onFrames(frames, nextSeq, body.open !== false);
        return;
      }
      if (body.t === "close") {
        closed = true;
        handlers?.onClose(typeof body.reason === "string" ? body.reason : "closed");
      }
    });
    socket.addEventListener("close", () => {
      if (closed) return;
      closed = true;
      handlers?.onClose("closed");
    });
  };

  return {
    send(text: string, images?: ChatImage[]) {
      // Only previews that actually carry bytes reach the agent: a thumbnail
      // with no `data` is a panel-only artefact.
      const attachments = (images ?? []).filter(
        (image): image is ChatImage & { mimeType: string; data: string } =>
          typeof image.mimeType === "string" && typeof image.data === "string",
      );
      if (closed) return;
      const clientId = newClientId();
      if (socket === null || socket.readyState !== 1) {
        queued.push({
          text,
          clientId,
          ...(attachments.length > 0 ? { images: attachments } : {}),
        });
        return;
      }
      socket.send(
        JSON.stringify({
          t: "input",
          text,
          clientId,
          ...(attachments.length > 0 ? { images: attachments } : {}),
        }),
      );
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        socket?.send(JSON.stringify({ t: "close" }));
        socket?.close();
      } catch {
        /* already gone */
      }
    },
    subscribe(next) {
      handlers = next;
      start();
      return () => {
        handlers = null;
        if (!closed) {
          closed = true;
          try {
            socket?.close();
          } catch {
            /* already gone */
          }
        }
      };
    },
  };
}
