"use client";

/**
 * The board's LIVE SESSIONS — the sockets the roster has no row for
 * (ADR-0008 items 2 and 5; ticket o7o4oj8sn3djgfr0j3wavbuq).
 *
 * WHY THIS EXISTS: the header's Watching badge did TWO jobs, and the Team panel
 * only took one of them. The badge listed **live sockets** — including a session
 * that never registered a row; the panel lists **registry rows**. Those are
 * different sets by design: a pi attach that presents an ALIAS (`pi-1479`)
 * registers NOTHING (`register-attach.ts`: an alias names THIS PROCESS, a name
 * names an agent), so deleting the badge (`c4adb012`) made a bare attach
 * INVISIBLE in the UI — no roster entry, no chat entry. The panel is the
 * roster, so it has to show what the board can see.
 *
 * WHAT IT READS: the exact roster the badge read — `GET …/notifications/subscribers`
 * (the local board serves it locally, the hosted board under `/api/v0`), because
 * that route is what the extension's watcher registers into, and its `agent`
 * is the name the SOCKET presented (the watcher mirrors it deliberately, so the
 * two line up). The endpoint stays the HOST's decision: this hook takes it, so
 * no second spelling of "which board" is invented here.
 *
 * WHAT IT DOES NOT DO:
 *  - **It writes NOTHING.** Presence stays computed at read time (ADR-0008
 *    item 2): no row is invented for a session, and the roster file is never
 *    touched. A session is a fact about a socket, not a row.
 *  - **It does not poll.** Read on mount and on focus, never on a timer — the
 *    board's "no requests while nothing is happening" property survives, and the
 *    host passes `enabled: false` while the panel is closed so a closed panel
 *    makes no request at all.
 *  - **It does not dedupe against the registry rows.** That comparison belongs
 *    to the panel, which is the surface that has both lists — see `TeamPanel`'s
 *    `sessions` prop and its "an agent with a row appears ONCE" rule.
 */
import * as React from "react";
import { parseSubscriberRows } from "./chat-client";

/** One live session the board can see: a socket, not a row. */
export interface LiveSession {
  /** The name the socket presented — the id a chat resolves by. */
  name: string;
  /** The harness the board reports for the socket; absent when it reports none. */
  harness?: string;
  /** The OS process the socket came from; absent when the board reports none. */
  pid?: number;
}

export interface UseLiveSessionsOptions {
  /**
   * The subscribers roster the badge read: `/api/notifications/subscribers` on
   * the local board, the scoped `/api/v0/notifications/subscribers` hosted.
   */
  endpoint: string;
  /** Hosted board: `X-Vibeflow-Scope` (and its bearer); local board: none. */
  headers?: Record<string, string>;
  /**
   * `false` while the panel is closed — a closed roster reads nothing. Defaults
   * to `true`, so a host that does not care keeps the old behaviour.
   */
  enabled?: boolean;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface UseLiveSessionsResult {
  sessions: LiveSession[];
  /** True until the first read answers (or fails — a failure is silence). */
  loading: boolean;
}

/**
 * The rows that are SESSIONS a human can click.
 *
 * `streaming === false` is a registration whose socket is gone: the board says
 * a chat cannot open for it, so it is not a live session and the panel must not
 * offer a click that 409s (`STREAM_AGENT_OFFLINE`). ABSENT is not `false` — a
 * board that does not report the flag is "unknown", never "no".
 */
function sessionFrom(raw: unknown): LiveSession[] {
  return parseSubscriberRows(raw)
    .filter((row) => row.streaming !== false && row.agent.trim() !== "")
    .map((row) => ({
      name: row.agent,
      ...(row.harness !== undefined ? { harness: row.harness } : {}),
      ...(row.pid !== undefined ? { pid: row.pid } : {}),
    }));
}

export function useLiveSessions({
  endpoint,
  headers,
  enabled = true,
  fetchImpl,
}: UseLiveSessionsOptions): UseLiveSessionsResult {
  const [sessions, setSessions] = React.useState<LiveSession[]>([]);
  const [loading, setLoading] = React.useState(enabled);
  // Compared by VALUE: a host that rebuilds the header object every render would
  // otherwise refetch on every keystroke in the panel's add form.
  const headerKey = JSON.stringify(headers ?? {});

  React.useEffect(() => {
    if (!enabled) {
      setSessions([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const doFetch: typeof fetch = fetchImpl ?? ((...args) => fetch(...args));
    const load = async (): Promise<void> => {
      try {
        const res = await doFetch(endpoint, {
          headers: JSON.parse(headerKey) as Record<string, string>,
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { subscribers?: unknown };
        if (!cancelled) setSessions(sessionFrom(body.subscribers));
      } catch {
        /* no roster on this board (older server, offline): no sessions, no error */
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    setLoading(true);
    void load();
    const onFocus = (): void => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [endpoint, headerKey, enabled, fetchImpl]);

  return { sessions, loading };
}
