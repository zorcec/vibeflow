import React from "react";
import {
  agoLabel,
  eventDetail,
  eventVerb,
  type TaskActivityEvent,
} from "./TaskActivityLog";

/**
 * One-line delivery activity on the task card (mock #5a, ticket
 * c5n5rgg4j8dhodyllzxv1dsy).
 *
 * The line is a DELIVERY fact, not a claim: it renders the last event the
 * board's feed actually delivered for this task (`agent · what · age`), never
 * a "working on" claim (that lives in TaskActivityLog) and never a
 * placeholder — absent delivery means NO line. Past
 * {@link CARD_ACTIVITY_IDLE_AFTER_MS} the line reads `idle, watching`, the
 * same vocabulary the Watching badge and the activity log use, because a
 * frozen "commented 12 s ago" from an hour ago is a lie.
 *
 * The data comes from ONE board-scoped read per refresh (the hook below),
 * reduced client-side to `Map<taskId, entry>` and passed down — 30 cards
 * never become 30 `?taskId=` polls (the stage-board-idle regression).
 * Wording is reused verbatim from TaskActivityLog (`eventVerb` /
 * `eventDetail`), so the card and the panel can never drift.
 *
 * Styling: inline styles + `--t-*` tokens only, single fixed-height
 * ellipsised line — no CSS-class block.
 */

/** How long a delivery stays fresh enough to name. Past it: `idle, watching`. */
export const CARD_ACTIVITY_IDLE_AFTER_MS = 5 * 60_000;

/** Board-scoped read cadence. Deliberately > the stage idle gate's 30 s window. */
export const CARD_ACTIVITY_POLL_MS = 60_000;

/** Page size of the ONE board-scoped read — the whole board, never per card. */
export const CARD_ACTIVITY_LIMIT = 200;

/** One task's last delivered event, reduced board-side and passed to the card. */
export interface CardActivityEntry {
  /** The agent that caused the work, not the reader that reported it. */
  agent: string;
  /** `eventVerb` wording (+ `eventDetail` when the event carries changes). */
  text: string;
  /** When the feed delivered it (epoch ms). */
  at: number;
}

/**
 * Reduce the board-scoped feed answer to one entry per task: the LAST
 * delivered event wins (greatest `ts` — order-independent, so a newest-first
 * or oldest-first answer reduces identically). Events without a parseable
 * `taskId`/`ts` are dropped: no timestamp means no honest age.
 */
export function cardActivityReduce(
  raws: readonly unknown[],
): Map<string, CardActivityEntry> {
  const out = new Map<string, CardActivityEntry>();
  for (const raw of raws) {
    if (typeof raw !== "object" || raw === null) continue;
    const e = raw as Record<string, unknown>;
    const taskId = typeof e.taskId === "string" ? e.taskId : "";
    const ts = typeof e.ts === "string" ? e.ts : "";
    const type = typeof e.type === "string" ? e.type : "";
    const actor = typeof e.actor === "string" ? e.actor : "";
    if (taskId === "" || ts === "" || type === "" || actor === "") continue;
    const at = Date.parse(ts);
    if (Number.isNaN(at)) continue;
    const changed = Array.isArray(e.changed)
      ? e.changed.filter((f): f is string => typeof f === "string")
      : undefined;
    const to =
      typeof e.to === "object" && e.to !== null
        ? (e.to as Record<string, unknown>)
        : undefined;
    const event: TaskActivityEvent = {
      id: typeof e.id === "string" ? e.id : "",
      ts,
      type,
      taskId,
      actor,
      ...(typeof e.agent === "string" && e.agent !== "" ? { agent: e.agent } : {}),
      ...(changed !== undefined ? { changed } : {}),
      ...(to !== undefined ? { to } : {}),
    };
    const detail = eventDetail(event);
    const verb = eventVerb(type);
    const entry: CardActivityEntry = {
      agent: event.agent ?? event.actor,
      text: detail !== "" ? `${verb} ${detail}` : verb,
      at,
    };
    const prev = out.get(taskId);
    if (prev === undefined || entry.at >= prev.at) out.set(taskId, entry);
  }
  return out;
}

const LINE_STYLE: React.CSSProperties = {
  // Dashed top border separates the line from the badge cluster without
  // adding a CSS-class block (cross-cutting rule for this lane).
  borderTop: "1px dashed var(--t-border)",
  paddingTop: 4,
  // Fixed height ⇒ the line can never change the card's height, however
  // long the detail is — the text ellipsises inside it instead.
  height: 16,
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  gap: 4,
  fontSize: 10,
  minWidth: 0,
};

const ELLIPSIS: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/**
 * The card's single activity line. Absent entry ⇒ renders NOTHING (no
 * placeholder node). Past the idle threshold it reads `idle, watching`,
 * muted — never a frozen age. `now` is a test seam; production reads the
 * clock at render (the board re-renders every refresh tick).
 */
export function CardActivityLine({
  entry,
  now,
}: {
  entry: CardActivityEntry;
  now?: number;
}) {
  const clock = now ?? Date.now();
  const idle = clock - entry.at >= CARD_ACTIVITY_IDLE_AFTER_MS;
  if (idle) {
    return (
      <div
        data-role="card-activity"
        data-state="idle"
        title="idle, watching"
        style={{ ...LINE_STYLE, color: "var(--t-text-faint)" }}
      >
        <span style={{ ...ELLIPSIS, flex: 1, minWidth: 0 }}>idle, watching</span>
      </div>
    );
  }
  const age = agoLabel(Math.max(0, clock - entry.at));
  return (
    <div
      data-role="card-activity"
      data-state="fresh"
      title={`${entry.agent} ${entry.text} · ${age}`}
      style={LINE_STYLE}
    >
      <span
        style={{
          ...ELLIPSIS,
          flexShrink: 0,
          maxWidth: "40%",
          color: "var(--t-text)",
        }}
      >
        {entry.agent}
      </span>
      <span
        style={{
          ...ELLIPSIS,
          flex: 1,
          minWidth: 0,
          color: "var(--t-text-muted)",
        }}
      >
        {entry.text}
      </span>
      <span
        style={{
          flexShrink: 0,
          whiteSpace: "nowrap",
          color: "var(--t-text-faint)",
        }}
      >
        {age}
      </span>
    </div>
  );
}

/** The board-scoped snapshot the cards consume. */
export interface BoardCardActivity {
  entries: Map<string, CardActivityEntry>;
  /** When the last successful read settled — re-renders refresh the ages. */
  now: number;
}

/**
 * ONE board-scoped `GET {endpoint}?limit=200` per refresh, reduced to
 * `Map<taskId, entry>` — the single read behind every card (30 cards ⇒ 1
 * request, never 30 per-card `?taskId=` polls). A hidden tab performs NO
 * read (the interval ticks are skipped, the visibilitychange handler skips
 * too) and re-reads when the tab becomes visible again.
 *
 * A failed read keeps the previous map — the 5-minute idle fade is what
 * ages it out honestly, never an emptied board.
 *
 * `endpoint === undefined` (unwired host) ⇒ no read at all, never a guessed
 * route.
 */
export function useBoardCardActivity(
  endpoint: string | undefined,
  headers?: Record<string, string>,
  pollIntervalMs: number = CARD_ACTIVITY_POLL_MS,
): BoardCardActivity | null {
  const [state, setState] = React.useState<BoardCardActivity | null>(null);
  const headersKey = JSON.stringify(headers ?? {});
  const headersRef = React.useRef(headers);
  headersRef.current = headers;

  React.useEffect(() => {
    if (endpoint === undefined || endpoint === "") return;
    let cancelled = false;
    let controller: AbortController | null = null;

    const load = async (): Promise<void> => {
      // Hidden tab: no request leaves the building.
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch(
          `${endpoint}?limit=${CARD_ACTIVITY_LIMIT}`,
          {
            headers: headersRef.current,
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (cancelled || !res.ok) return;
        const body: unknown = await res.json();
        if (cancelled) return;
        if (typeof body !== "object" || body === null) return;
        const notifications = (body as Record<string, unknown>).notifications;
        if (!Array.isArray(notifications)) return;
        setState({
          entries: cardActivityReduce(notifications),
          now: Date.now(),
        });
      } catch {
        // Aborted or unreachable: keep the previous snapshot.
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), pollIntervalMs);
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      controller?.abort();
    };
  }, [endpoint, headersKey, pollIntervalMs]);

  return state;
}
