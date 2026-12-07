import React from "react";
import ReactDOM from "react-dom";
import { Send } from "lucide-react";
import { CHAT_MESSAGE_MAX_LENGTH } from "./AgentChatDrawer";
import {
  parseSubscriberRows,
  postChatMessage,
  refusalLine,
} from "./chat-client";
import { feedGet, useHeadersRef } from "../feed-request";

/**
 * Send → agent affordance (mock #5b, ticket vk4k14rtd255cb3t4l5nixp7): a
 * roster picker docked in the card's actions cluster AND the detail-panel
 * header, shared by both surfaces.
 *
 * Contract:
 * - The trigger is ALWAYS in flow (own fixed box): the card rect can never
 *   shift with the roster, on hover, or on focus — reveal is opacity-only,
 *   never `display`/`visibility`, so the button keeps its tab order either
 *   way. Box and colour stay inline styles + `--t-*` tokens; `className` is
 *   the one hook a host may pass to select a reveal rule in ITS stylesheet:
 *   the card cluster passes `task-card-send-to-agent` (hover/focus reveal
 *   beside the other card actions, ticket xgpuimiardj70o65x430u9sk — see
 *   kanban.css), the detail-panel header twin passes none and stays always
 *   visible.
 * - The roster is read from the subscribers route ON OPEN ONLY — no
 *   background poll. The server is the liveness authority, and a 409 carries
 *   the fresh roster back.
 * - Selecting a row POSTs `POST {endpoint}/message` with an ordinary
 *   addressed task.comment (`@<agent> <title> — <board url>`) — the shipped
 *   chat route (ticket owcp3ed9), no new event vocabulary, no per-agent API.
 *   NEVER on hover, NEVER on render: a click on a roster row is the only send.
 * - Refusals render INLINE in the popover (409 NO_LIVE_AGENT adopts the
 *   roster it carries, so a dead agent flips the trigger to its disabled
 *   "no live agent" state instead of pointing at a ghost).
 * - Empty roster ⇒ disabled trigger with a tooltip. While the popover is open
 *   the empty answer is shown INSIDE it (the reader sees why), and the
 *   disabled trigger applies once it closes.
 */

/** One row of the live roster, as the subscribers route answers it. */
export interface SendToAgentSubscriber {
  subscriberId: string;
  agent: string;
  /** Who owns this follower — the rule that keeps sends to YOUR agents only. */
  user?: string;
  /** Optional follower status (ticket c9ei8dck7) — absent stays absent. */
  status?: { text: string; at: number };
}

/** The disabled trigger's tooltip — the drawer's "no live agent" vocabulary. */
export const SEND_TO_AGENT_DISABLED_TIP =
  "no live agent — start `vibeflow notifications --follow`";

/**
 * The default addressed text: `@<agent> <title> — <board url>`.
 *
 * Over the server's 500-char ceiling the board URL drops first (the
 * addressing must survive; a half-cut URL is worse than none), then the
 * text is cut — the `@agent` head is always intact.
 */
export function addressedMessage(
  agent: string,
  title: string,
  boardUrl: string,
): string {
  const head = `@${agent} ${title}`.trim();
  const full = boardUrl === "" ? head : `${head} — ${boardUrl}`;
  if (full.length <= CHAT_MESSAGE_MAX_LENGTH) return full;
  if (head.length <= CHAT_MESSAGE_MAX_LENGTH) return head;
  return head.slice(0, CHAT_MESSAGE_MAX_LENGTH);
}

/** Current board URL — the tail of the addressed text, read at send time. */
function boardUrl(): string {
  return typeof window === "undefined" ? "" : window.location.href;
}

interface Props {
  /** Notifications feed route — the send is `POST {endpoint}/message`. */
  endpoint: string;
  /** Live roster route (GET), read on open only. */
  subscribersEndpoint: string;
  /** Extra request headers (the hosted board's `X-Vibeflow-Scope`). */
  headers?: Record<string, string>;
  taskId: string;
  /** The task's current title — half of the default addressed text. */
  title: string;
  /**
   * The board's viewer. Owner decision (2026-12-07): a send goes to the
   * viewer's OWN agents — one click straight to it when there is exactly one,
   * the picker only when several of this user's agents watch. Absent = the old
   * "pick from anyone" behaviour, so a host that has no identity yet is not
   * silently broken.
   */
  currentUser?: string;
  /** Trigger box, px: 22 in the card cluster, 26 among the panel's header buttons. */
  size?: number;
  /**
   * Reveal class for the host's stylesheet — the card cluster passes
   * `task-card-send-to-agent` so the trigger reveals on card hover/own
   * focus like its cluster siblings. Omitted (the panel header) ⇒ no
   * class ⇒ no reveal rule can match it: always visible.
   */
  className?: string;
}

export function SendToAgentButton({
  endpoint,
  subscribersEndpoint,
  headers,
  taskId,
  title,
  currentUser,
  size = 22,
  className,
}: Props) {
  const [open, setOpen] = React.useState(false);
  /** null = not read yet — never "no agent" by guess. */
  const [roster, setRoster] = React.useState<SendToAgentSubscriber[] | null>(
    null,
  );
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  const [headersRef, headersKey] = useHeadersRef(headers);

  // ── A ONE-SHOT read on mount, only to know whether this user has an agent at
  // all: the hidden state has to be decided before any click (owner: "if there
  // are no user agents watching, hide the action"). One read, never a poll. ──
  React.useEffect(() => {
    if (currentUser === undefined) return;
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await feedGet(
          subscribersEndpoint,
          headersRef.current,
          controller.signal,
        );
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as { subscribers?: unknown };
        if (cancelled || !Array.isArray(body.subscribers)) return;
        setRoster(parseSubscriberRows(body.subscribers) as unknown as SendToAgentSubscriber[]);
      } catch {
        /* no roster read: the action stays as it was */
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [currentUser, subscribersEndpoint, headersRef]);

  // ── Roster: fetched when the popover OPENS, never on a timer. ──
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    const load = async (): Promise<void> => {
      try {
        const res = await feedGet(
          subscribersEndpoint,
          headersRef.current,
          controller.signal,
        );
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as { subscribers?: unknown };
        if (cancelled || !Array.isArray(body.subscribers)) return;
        setRoster(parseSubscriberRows(body.subscribers));
      } catch {
        // A failed read keeps whatever roster is known — never empties it.
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, subscribersEndpoint, headersKey]);

  const close = React.useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  // ── Escape + outside click close; scroll/resize close so the portalled
  //    popover can never dangle away from its trigger (ChildPopover rule). ──
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target === null) return;
      if (popoverRef.current?.contains(target) === true) return;
      if (triggerRef.current?.contains(target) === true) return;
      close();
    };
    const onScroll = () => close();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, { capture: true });
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
    };
  }, [open, close]);

  // YOUR agents only: a send can never reach someone else's follower.
  const mine = React.useMemo(() => {
    if (roster === null) return null;
    if (currentUser === undefined) return roster;
    const me = currentUser.toLowerCase();
    return roster.filter((row) => (row.user ?? "").toLowerCase() === me);
  }, [roster, currentUser]);
  // The scoped rules apply only when the host KNOWS who is viewing: a host with
  // no identity yet keeps the pre-existing picker (never a silent regression).
  const scoped = currentUser !== undefined;
  // Nobody of mine is watching ⇒ the action does not exist, and it takes no
  // space (owner: "it also should not take the space in the UI").
  if (scoped && mine !== null && mine.length === 0) return null;
  const knownEmpty = roster !== null && roster.length === 0;
  // Disabled only once the roster is KNOWN empty (and not while its own
  // popover is open, so the answer can be shown and dismissed).
  const disabled = knownEmpty && !open;

  const send = async (target: SendToAgentSubscriber): Promise<void> => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await postChatMessage(endpoint, headersRef.current, {
        taskId,
        subscriberId: target.subscriberId,
        text: addressedMessage(target.agent, title, boardUrl()),
      });
      if (result.ok) {
        // The server stored it — the feed echo carries it to the board.
        close();
        return;
      }
      // The refusal carries the CURRENT roster — adopt it so the trigger
      // flips to its honest disabled state instead of pointing at a ghost.
      if (result.code === "NO_LIVE_AGENT" && result.roster !== null) {
        setRoster(result.roster);
      }
      setError(refusalLine(result.code, result.message));
    } finally {
      setSending(false);
    }
  };

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      data-role="send-to-agent"
      className={className}
      draggable={false}
      aria-label="Send to agent"
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      title={disabled ? SEND_TO_AGENT_DISABLED_TIP : "Send to agent"}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        if (open) {
          close();
          return;
        }
        // Exactly one of my agents: send without a picker (owner's rule). The
        // picker exists only to disambiguate several of MINE.
        if (scoped && mine !== null && mine.length === 1) {
          void send(mine[0]);
          return;
        }
        const rect = triggerRef.current?.getBoundingClientRect();
        if (rect !== undefined) setAnchor(rect);
        setError(null);
        setOpen(true);
      }}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
        border: "none",
        borderRadius: 6,
        background: "transparent",
        color: disabled ? "var(--t-text-faint)" : "var(--t-text-muted)",
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      <Send style={{ width: Math.max(9, size - 9), height: Math.max(9, size - 9) }} />
    </button>
  );

  if (!open || anchor === null) return trigger;

  // Portalled to <body> with fixed coordinates: the column scroll container
  // would clip an in-card popover (ChildPopover learned the same lesson).
  // The clamp budgets the popover's own `maxHeight: 260` (+8): a trigger on
  // the last 268 px of the viewport flips the popover UP into view instead
  // of letting its bottom run off-screen (deep review #2, B3).
  const top = Math.min(anchor.bottom + 6, Math.max(8, window.innerHeight - 268));
  const right = Math.max(8, window.innerWidth - anchor.right);
  const defaultTarget = roster?.[0];

  const popover = ReactDOM.createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Send to agent"
      data-role="send-to-agent-popover"
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        top,
        right,
        width: 236,
        maxHeight: 260,
        overflowY: "auto",
        boxSizing: "border-box",
        padding: 6,
        background: "var(--t-card)",
        border: "1px solid var(--t-border)",
        borderRadius: 8,
        boxShadow: "var(--t-shadow-popover)",
        color: "var(--t-text-body)",
        fontSize: 11,
        zIndex: 10000,
      }}
    >
      <div
        style={{
          fontSize: 9.5,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          color: "var(--t-text-faint)",
          padding: "2px 4px 4px",
        }}
      >
        Send to agent
      </div>
      {roster === null ? (
        <div
          data-role="send-to-agent-reading"
          style={{ color: "var(--t-text-faint)", padding: "4px" }}
        >
          Reading agents…
        </div>
      ) : (mine ?? roster).length === 0 ? (
        <div
          data-role="send-to-agent-empty"
          style={{ color: "var(--t-text-muted)", padding: "4px" }}
        >
          {SEND_TO_AGENT_DISABLED_TIP}
        </div>
      ) : (
        (mine ?? roster).map((row) => (
          <button
            key={row.subscriberId}
            type="button"
            data-role="send-to-agent-target"
            data-subscriber-id={row.subscriberId}
            data-default={row === defaultTarget ? "true" : undefined}
            disabled={sending}
            title={addressedMessage(row.agent, title, boardUrl())}
            onClick={(e) => {
              e.stopPropagation();
              void send(row);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              width: "100%",
              boxSizing: "border-box",
              padding: "4px 6px",
              border: "none",
              borderRadius: 6,
              background: "transparent",
              color: "var(--t-text-body)",
              fontSize: 11,
              textAlign: "left",
              cursor: sending ? "wait" : "pointer",
            }}
          >
            <span
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontWeight: 600,
              }}
            >
              {row.agent}
            </span>
            {row.status !== undefined && (
              <span
                data-role="send-to-agent-status"
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "var(--t-text-faint)",
                  fontSize: 9.5,
                  maxWidth: 84,
                }}
              >
                {row.status.text}
              </span>
            )}
            <span
              style={{
                flexShrink: 0,
                fontSize: 8.5,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                color: "var(--t-accent)",
              }}
            >
              live
            </span>
          </button>
        ))
      )}
      {error !== null && (
        <div
          role="status"
          data-role="send-to-agent-error"
          style={{
            color: "var(--t-danger)",
            fontSize: 10,
            padding: "4px 4px 2px",
            overflowWrap: "anywhere",
          }}
        >
          {error}
        </div>
      )}
    </div>,
    document.body,
  );

  return (
    <>
      {trigger}
      {popover}
    </>
  );
}
