import React from "react";

/**
 * Task-scoped chat drawer on the detail panel (mock #3, ticket
 * bu7y0yk3zrxwue7od8jcgtrz).
 *
 * Transport-agnostic like the Watching badge and the activity log: the HOST
 * passes the endpoints, never a guessed route. Everything the drawer reads is
 * the ordinary `task.comment` feed — history with `?taskId=&type=task.comment`,
 * then ONE long-poll stream (`&since=&wait=`) while the drawer is open. When
 * an older board answers without a `wait` object, the same request is simply
 * re-asked every {@link CHAT_POLL_INTERVAL_MS} — a poll, not a new mechanism.
 * No `chat.*` event type, no second store, no optimistic bubble: a line only
 * exists once the server stored (and therefore echoed) the comment.
 *
 * Server authority: the 1..500 / 5 s limits are enforced by
 * `POST {endpoint}/message` (local + hosted twin); the composer guard here is
 * convenience, and every refusal (NO_LIVE_AGENT / RATE_LIMITED /
 * INVALID_MESSAGE) is rendered as an INLINE SYSTEM LINE — never a silent
 * no-op. On 409 the roster from the refusal replaces the local roster, so a
 * dead agent flips the composer to its honest "no live agent" state.
 *
 * Dedupe: a message's key is its COMMENT id when the event names one, else
 * the event id — one bubble per id across the inclusive `since` boundary,
 * the history/stream overlap, and any socket `task.comment.add` echo a host
 * may surface alongside the feed (the plan's "dedupe socket echoes by comment
 * id" rule).
 *
 * Styling: inline styles + `--t-*` tokens only — no CSS-class blocks (the
 * cross-cutting rule for this lane).
 */

/** Longest message the composer accepts — mirrors the server's CHAT_MESSAGE_MAX_LENGTH. */
export const CHAT_MESSAGE_MAX_LENGTH = 500;

/** Client send cooldown — mirrors the server's CHAT_RATE_LIMIT_MS. */
export const CHAT_COOLDOWN_MS = 5_000;

/** How often the drawer re-asks when the feed answers without a `wait` object. */
export const CHAT_POLL_INTERVAL_MS = 10_000;

/** Long-poll bound asked of the feed; the server clamps it to its own ceiling. */
export const CHAT_WAIT_BOUND_MS = 25_000;

/** History page size — the newest N, rendered oldest → newest. */
export const CHAT_HISTORY_LIMIT = 50;

/** One live follower row, as the subscribers route answers it. */
export interface AgentChatSubscriber {
  subscriberId: string;
  agent: string;
  user?: string;
  lastSeenAt?: number;
}

/** One rendered line: a stored comment (side = me/agent) or a refusal (system). */
export interface AgentChatMessage {
  /** COMMENT id when the event names one, else the event id — one bubble per id. */
  key: string;
  kind: "message" | "system";
  /** Reader-facing side; "system" only for inline refusal lines. */
  side: "me" | "agent" | "system";
  /** ISO-8601 with ms; "" for a socket echo that carries no timestamp. */
  ts: string;
  text: string;
  commentId?: string;
  eventId?: string;
  /** Refusal code for a system line (NO_LIVE_AGENT / RATE_LIMITED / INVALID_MESSAGE). */
  code?: string;
}

/**
 * Which side a stored comment is on. A feed event that names an `agent`
 * identity, an unattributed "agent" actor, or an actor the live roster knows
 * as an agent label ⇒ the agent's side; everything else (the board's own
 * writes) is "me". This is the plan's rule: me vs agent by actor/agent —
 * never a guess from the message text.
 */
export function chatSideOf(
  event: { actor: string; agent?: string },
  agentLabels: ReadonlySet<string>,
): "me" | "agent" {
  return event.agent !== undefined ||
    event.actor === "agent" ||
    agentLabels.has(event.actor)
    ? "agent"
    : "me";
}

/**
 * Parse ONE raw event into a message, or null when it is not a chat line:
 * only `task.comment` feed events (and `task.comment.add` socket echoes —
 * the same comment, another transport) count, and an event with neither a
 * comment id nor an event id has no key to dedupe on and is dropped rather
 * than double-rendered.
 */
export function chatMessageFrom(
  raw: unknown,
  agentLabels: ReadonlySet<string>,
): AgentChatMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (e.type !== "task.comment" && e.type !== "task.comment.add") return null;
  const to =
    typeof e.to === "object" && e.to !== null
      ? (e.to as Record<string, unknown>)
      : undefined;
  const commentId =
    typeof to?.["commentId"] === "string"
      ? (to["commentId"] as string)
      : typeof e.commentId === "string"
        ? e.commentId
        : undefined;
  const eventId = typeof e.id === "string" && e.id !== "" ? e.id : undefined;
  const key = commentId ?? eventId;
  if (key === undefined) return null;
  const text =
    typeof to?.["text"] === "string"
      ? (to["text"] as string)
      : typeof e.text === "string"
        ? e.text
        : "";
  const actor =
    typeof e.actor === "string"
      ? e.actor
      : typeof e.actorId === "string"
        ? e.actorId
        : "";
  const agent = typeof e.agent === "string" && e.agent !== "" ? e.agent : undefined;
  return {
    key,
    kind: "message",
    side:
      agent !== undefined
        ? "agent"
        : chatSideOf({ actor, ...(agent !== undefined ? { agent } : {}) }, agentLabels),
    ts: typeof e.ts === "string" ? e.ts : "",
    text,
    ...(commentId !== undefined ? { commentId } : {}),
    ...(eventId !== undefined ? { eventId } : {}),
  };
}

/**
 * Append `raws` to `existing`, keeping ONE message per key (comment id, else
 * event id) and the first side parsed for that key. The same function is the
 * component's ingest path, so a repeated feed id, a history/stream overlap
 * and a socket echo of a comment already rendered all land on one bubble.
 * Returns `existing` unchanged when nothing new arrives (no re-render churn).
 */
export function ingestChatEvents(
  existing: AgentChatMessage[],
  raws: readonly unknown[],
  agentLabels: ReadonlySet<string>,
): AgentChatMessage[] {
  const seen = new Set(existing.map((m) => m.key));
  const added: AgentChatMessage[] = [];
  for (const raw of raws) {
    const message = chatMessageFrom(raw, agentLabels);
    if (message === null || seen.has(message.key)) continue;
    seen.add(message.key);
    added.push(message);
  }
  return added.length === 0 ? existing : [...existing, ...added];
}

interface Props {
  /**
   * The board's notification feed route (local `/api/notifications`, hosted
   * `/api/v0/notifications`). History and the stream read HERE; the message
   * POST is `{endpoint}/message` — both hosts serve the chat route at that
   * exact path (ticket owcp3ed9kvqngsg2ggzsvuax).
   */
  endpoint: string;
  /** Live follower roster (GET) — the drawer targets the most recently active row. */
  subscribersEndpoint: string;
  taskId: string;
  /** Extra request headers (the hosted board's `X-Vibeflow-Scope`). */
  headers?: Record<string, string>;
  /** Test seam; production uses {@link CHAT_POLL_INTERVAL_MS}. */
  pollIntervalMs?: number;
}

/** The inline refusal lines this drawer can render, by code. */
const REFUSAL_LABELS: Record<string, string> = {
  NO_LIVE_AGENT: "no live agent — the addressed follower stopped following",
  RATE_LIMITED: "rate limited — one message per 5 seconds",
  INVALID_MESSAGE: "message must be 1–500 characters",
};

function refusalLine(code: string, serverMessage: string): string {
  const label = REFUSAL_LABELS[code];
  if (label === undefined) return serverMessage || code;
  return serverMessage !== "" ? `${label}: ${serverMessage}` : label;
}

const LINE_STYLE: React.CSSProperties = {
  display: "flex",
  gap: 6,
  fontSize: 11,
  padding: "3px 0",
};

export function AgentChatDrawer({
  endpoint,
  subscribersEndpoint,
  taskId,
  headers,
  pollIntervalMs = CHAT_POLL_INTERVAL_MS,
}: Props) {
  /** null = roster not read yet (loading or failed — never "no agent" by guess). */
  const [subscribers, setSubscribers] = React.useState<
    AgentChatSubscriber[] | null
  >(null);
  const [rosterFailed, setRosterFailed] = React.useState(false);
  const [messages, setMessages] = React.useState<AgentChatMessage[]>([]);
  const [draft, setDraft] = React.useState("");
  /** Epoch ms until which sending is cooled down (the visible 5 s guard). */
  const [cooldownUntil, setCooldownUntil] = React.useState(0);
  const [now, setNow] = React.useState(() => Date.now());

  const headersKey = JSON.stringify(headers ?? {});
  const headersRef = React.useRef(headers);
  headersRef.current = headers;

  // The roster the parse sees: updated on every roster read, read by the
  // ingest through a ref so the stream loop never restarts over a roster
  // refresh (the 409 roster replacement must not tear down the stream).
  const agentLabelsRef = React.useRef<ReadonlySet<string>>(new Set());
  agentLabelsRef.current = new Set(
    (subscribers ?? []).map((s) => s.agent),
  );

  // Set by the stream effect, called by a SUCCESSFUL send (supervisor
  // decision on this run): an empty chat's feed echo arrives only through the
  // next stream read, and the storm rule (a `ready` answer ⇒ the 10 s poll)
  // must not be weakened to get it — so the send pokes the loop instead.
  // Exactly one extra read per send: a poke during an in-flight request is
  // FLAGGED, never a second concurrent ask.
  const streamPokeRef = React.useRef<(() => void) | null>(null);

  // ── Roster: one read per open drawer (no background poll — the server is
  //    the liveness authority and a 409 carries the fresh roster back).
  React.useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const load = async (): Promise<void> => {
      try {
        const res = await fetch(subscribersEndpoint, {
          headers: headersRef.current,
          cache: "no-store",
          signal: controller.signal,
        });
        if (cancelled || !res.ok) {
          if (!cancelled) setRosterFailed(true);
          return;
        }
        const body = (await res.json()) as { subscribers?: unknown };
        if (cancelled) return;
        const rows = Array.isArray(body.subscribers) ? body.subscribers : [];
        const parsed: AgentChatSubscriber[] = [];
        for (const row of rows) {
          if (typeof row !== "object" || row === null) continue;
          const r = row as Record<string, unknown>;
          if (typeof r.subscriberId !== "string" || r.subscriberId === "") {
            continue;
          }
          parsed.push({
            subscriberId: r.subscriberId,
            agent:
              typeof r.agent === "string" && r.agent !== ""
                ? r.agent
                : "agent",
            ...(typeof r.user === "string" ? { user: r.user } : {}),
            ...(typeof r.lastSeenAt === "number"
              ? { lastSeenAt: r.lastSeenAt }
              : {}),
          });
        }
        setSubscribers(parsed);
        setRosterFailed(false);
      } catch {
        if (!cancelled) setRosterFailed(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [subscribersEndpoint, headersKey]);

  // ── History + ONE wait-long-poll stream while open. Close/unmount cancels
  //    the loop entirely: the in-flight request aborts and no timer survives.
  React.useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let cursor: string | null = null;
    /** A stream request is awaiting its answer — a poke waits for it. */
    let inFlight = false;
    /** A send poked while a request was in flight: re-ask the moment it lands. */
    let pokePending = false;

    const chain = (delayMs: number, next: () => void): void => {
      if (cancelled) return;
      if (delayMs <= 0) {
        next();
        return;
      }
      timer = window.setTimeout(next, delayMs);
    };

    // Land one answer → schedule the next read, honoring a poke that arrived
    // while it was in flight (one extra read, never two concurrent ones).
    const schedule = (first: boolean, delayMs: number): void => {
      inFlight = false;
      if (cancelled) return;
      if (pokePending) {
        pokePending = false;
        chain(0, () => void ask(false));
        return;
      }
      chain(delayMs, () => void ask(first));
    };

    const ask = async (first: boolean): Promise<void> => {
      if (cancelled) return;
      inFlight = true;
      controller = new AbortController();
      const base = `${endpoint}?taskId=${encodeURIComponent(taskId)}&type=task.comment&limit=${CHAT_HISTORY_LIMIT}`;
      const url = first
        ? base
        : `${base}${cursor !== null ? `&since=${encodeURIComponent(cursor)}` : ""}&wait=${CHAT_WAIT_BOUND_MS}`;
      let delay = pollIntervalMs;
      try {
        const res = await fetch(url, {
          headers: headersRef.current,
          cache: "no-store",
          signal: controller.signal,
        });
        if (cancelled || !res.ok) {
          if (!cancelled) schedule(first, pollIntervalMs);
          return;
        }
        const body = (await res.json()) as Record<string, unknown>;
        if (cancelled) return;
        const events = Array.isArray(body.notifications)
          ? body.notifications
          : null;
        if (events !== null) {
          // An unreadable answer is a failed read, never an empty history.
          const nextTs = typeof body.nextTs === "string" ? body.nextTs : null;
          if (nextTs !== null) cursor = nextTs;
          // The HISTORY page renders oldest → newest (the plan's rule),
          // regardless of the order the feed happens to answer in; stream
          // appends keep arrival order (already chronological).
          const ingestible = first ? [...events].sort(byTsAscending) : events;
          setMessages((prev) =>
            ingestChatEvents(prev, ingestible, agentLabelsRef.current),
          );
        }
        // The history read is not a wait answer: the STREAM ask follows it
        // immediately (that request is the one that holds). From then on the
        // answer's OWN `wait` object is the capability signal — present ⇒
        // the board long-polls and an immediate re-ask is one held request
        // at a time; absent ⇒ an older board — fall back to the 10 s poll.
        // `released:"ready"` is NOT a hold: it means the board answered at
        // once (fresh cursor, backlog, or a filtered read whose `nextTs` sits
        // behind a DROPPED event — that answer would otherwise re-ask at full
        // speed forever). Same rule the CLI follower already applies
        // (`held = longPoll && released !== "ready"`, packages/cli src/index.ts).
        const released = (
          body.wait as { released?: unknown } | undefined
        )?.released;
        delay =
          first ||
          (events !== null && isWaitAnswer(body) && released !== "ready")
            ? 0
            : pollIntervalMs;
      } catch {
        if (cancelled) return;
        delay = pollIntervalMs;
      }
      schedule(false, delay);
    };

    streamPokeRef.current = (): void => {
      if (cancelled) return;
      if (inFlight) {
        // Whatever this request is holding will carry the echo this very send
        // stored (the append releases the hold); if it cannot, the pending
        // flag re-asks the instant it lands.
        pokePending = true;
        return;
      }
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      void ask(false);
    };

    setMessages([]);
    cursor = null;
    void ask(true);
    return () => {
      cancelled = true;
      streamPokeRef.current = null;
      if (timer !== undefined) window.clearTimeout(timer);
      controller?.abort();
    };
  }, [endpoint, taskId, pollIntervalMs, headersKey]);

  // Visible cooldown: a 1 s tick while cooled so the countdown is honest.
  React.useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [cooldownUntil]);

  const target = subscribers?.[0];
  const trimmed = draft.trim();
  const cooling = cooldownUntil > now;
  const remainingSeconds = Math.max(
    0,
    Math.ceil((cooldownUntil - now) / 1_000),
  );
  const composerBlocked =
    subscribers === null ||
    target === undefined ||
    rosterFailed ||
    cooling ||
    trimmed.length === 0 ||
    trimmed.length > CHAT_MESSAGE_MAX_LENGTH;

  const send = async (): Promise<void> => {
    if (composerBlocked || target === undefined) return;
    const message = trimmed;
    try {
      const res = await fetch(`${endpoint}/message`, {
        method: "POST",
        headers: {
          ...(headersRef.current ?? {}),
          "content-type": "application/json",
        },
        body: JSON.stringify({ taskId, subscriberId: target.subscriberId, text: message }),
      });
      if (res.ok) {
        // The server stored it; the feed echo renders it (no optimistic
        // bubble the server never stored). Clear + cooldown, nothing appended.
        setDraft("");
        setCooldownUntil(Date.now() + CHAT_COOLDOWN_MS);
        setNow(Date.now());
        // Supervisor decision on this run: poke the stream ONCE so the feed
        // echo renders now — an empty chat would otherwise wait out the
        // storm rule's 10 s poll. The rule above is never relaxed for it.
        streamPokeRef.current?.();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        code?: unknown;
        error?: unknown;
        retryAfterMs?: unknown;
        roster?: unknown;
        details?: { roster?: unknown; retryAfterMs?: unknown };
      };
      const code = typeof body.code === "string" ? body.code : "";
      const serverMessage = typeof body.error === "string" ? body.error : "";
      if (code === "NO_LIVE_AGENT") {
        // The refusal carries the CURRENT roster — adopt it so a dead
        // agent flips the composer to its honest state.
        const roster = body.roster ?? body.details?.roster;
        if (Array.isArray(roster)) {
          const rows: AgentChatSubscriber[] = [];
          for (const row of roster) {
            if (typeof row !== "object" || row === null) continue;
            const r = row as Record<string, unknown>;
            if (typeof r.subscriberId !== "string") continue;
            rows.push({
              subscriberId: r.subscriberId,
              agent:
                typeof r.agent === "string" && r.agent !== "" ? r.agent : "agent",
            });
          }
          setSubscribers(rows);
        }
      }
      const retry =
        code === "RATE_LIMITED"
          ? typeof body.retryAfterMs === "number"
            ? body.retryAfterMs
            : typeof body.details?.retryAfterMs === "number"
              ? body.details.retryAfterMs
              : CHAT_COOLDOWN_MS
          : 0;
      if (retry > 0) {
        setCooldownUntil(Date.now() + retry);
        setNow(Date.now());
      }
      // Refusal ⇒ the DRAFT STAYS (nothing typed is thrown away) and the
      // refusal becomes an inline system line.
      setMessages((prev) => [
        ...prev,
        {
          key: `system-${Date.now()}-${prev.length}`,
          kind: "system",
          side: "system",
          ts: "",
          text: refusalLine(code, serverMessage),
          ...(code !== "" ? { code } : {}),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          key: `system-${Date.now()}-${prev.length}`,
          kind: "system",
          side: "system",
          ts: "",
          text: "couldn't send — the message route did not answer",
        },
      ]);
    }
  };

  const rosterKnown = subscribers !== null;
  const composerHint = rosterFailed
    ? "couldn't read the follower roster"
    : subscribers === null
      ? "reading agents…"
      : subscribers.length === 0
        ? "no live agent — start `vibeflow notifications --follow`"
        : `to ${target?.agent ?? "agent"}`;

  return (
    <section
      id="dp-chat-drawer"
      aria-label="Agent chat"
      style={{
        borderTop: "1px solid var(--t-border)",
        marginTop: 12,
        paddingTop: 10,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 8,
        }}
      >
        <span
          id="dp-chat-label"
          style={{
            fontSize: 10,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: "var(--t-text-body)",
            flex: 1,
          }}
        >
          Agent chat
        </span>
        <span
          id="dp-chat-target"
          style={{ fontSize: 10, color: "var(--t-text-faint)" }}
        >
          {rosterKnown && subscribers.length === 0 ? "no live agent" : composerHint}
        </span>
      </div>

      <ul
        id="dp-chat-lines"
        style={{
          listStyle: "none",
          margin: "6px 0 0",
          padding: 0,
          display: "flex",
          flexDirection: "column",
          gap: 2,
          maxHeight: 180,
          overflowY: "auto",
        }}
      >
        {messages.length === 0 ? (
          <li
            id="dp-chat-empty"
            style={{ fontSize: 11, color: "var(--t-text-faint)", padding: "3px 0" }}
          >
            No messages on this task yet.
          </li>
        ) : (
          messages.map((m) => (
            <li
              key={m.key}
              data-testid={
                m.kind === "system" ? "chat-system-line" : "chat-line"
              }
              data-side={m.side}
              {...(m.code !== undefined ? { "data-code": m.code } : {})}
              title={m.ts !== "" ? m.ts : undefined}
              style={{
                ...LINE_STYLE,
                color:
                  m.kind === "system"
                    ? "var(--t-danger)"
                    : m.side === "me"
                      ? "var(--t-text-body)"
                      : "var(--t-text-muted)",
              }}
            >
              {m.kind === "system" ? (
                <span style={{ fontStyle: "italic" }}>{m.text}</span>
              ) : (
                <>
                  <span style={{ flexShrink: 0, fontWeight: 600 }}>
                    {m.side === "me" ? "you" : "agent"}
                  </span>
                  <span style={{ flex: 1, overflowWrap: "anywhere" }}>
                    {m.text !== "" ? m.text : "commented"}
                  </span>
                </>
              )}
            </li>
          ))
        )}
      </ul>

      <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "flex-start" }}>
        <textarea
          aria-label="Message the agent"
          rows={2}
          value={draft}
          disabled={!rosterKnown || subscribers?.length === 0 || rosterFailed}
          placeholder={
            subscribers !== null && subscribers.length === 0
              ? "no live agent"
              : "Message the agent…"
          }
          onChange={(e) => setDraft(e.target.value)}
          style={{
            flex: 1,
            resize: "vertical",
            fontSize: 11,
            padding: "4px 6px",
            borderRadius: 6,
            border: "1px solid var(--t-border)",
            background: "var(--t-bg)",
            color: "var(--t-text-body)",
          }}
        />
        <button
          id="dp-chat-send"
          type="button"
          disabled={composerBlocked}
          onClick={() => void send()}
          style={{
            padding: "4px 10px",
            borderRadius: 6,
            border: "1px solid var(--t-border)",
            background:
              trimmed.length > CHAT_MESSAGE_MAX_LENGTH
                ? "var(--t-danger)"
                : "var(--t-accent, #3b6cf6)",
            color: "#fff",
            fontSize: 11,
            cursor: composerBlocked ? "not-allowed" : "pointer",
            opacity: composerBlocked ? 0.6 : 1,
          }}
        >
          {cooling ? `${remainingSeconds} s` : "Send"}
        </button>
      </div>
      {trimmed.length > CHAT_MESSAGE_MAX_LENGTH && (
        <div
          id="dp-chat-too-long"
          data-testid="dp-chat-too-long"
          style={{ fontSize: 10, color: "var(--t-danger)", marginTop: 2 }}
        >
          {CHAT_MESSAGE_MAX_LENGTH} characters max
        </div>
      )}
    </section>
  );
}

/** ISO-8601 `ts` ascending — the history page's render order. */
function byTsAscending(a: unknown, b: unknown): number {
  const tsOf = (raw: unknown): string =>
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as { ts?: unknown }).ts === "string"
      ? (raw as { ts: string }).ts
      : "";
  const ta = tsOf(a);
  const tb = tsOf(b);
  return ta < tb ? -1 : ta > tb ? 1 : 0;
}

/** The answer's `wait` capability signal — absent on an older board. */
function isWaitAnswer(body: Record<string, unknown>): boolean {
  return (
    typeof body.wait === "object" &&
    body.wait !== null &&
    !Array.isArray(body.wait)
  );
}
