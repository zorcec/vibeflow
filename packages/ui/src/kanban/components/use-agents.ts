"use client";

/**
 * The board's agent list, with the acts the Team panel offers
 * (ADR-0009; tickets plzvokfp, mdih5iqhx). Shared with the panel (ADR-0008
 * item 6; ticket qns74pma): the local board and the hosted board read the SAME
 * endpoint and therefore use the same hook.
 *
 * ONE hook, because every mutation must end in the SAME act: re-read the list.
 * A panel that patched its own copy would drift from the board the moment a
 * second tab (or a CLI) changed something, and the drift would be invisible
 * until a click answered with a refusal about an agent that no longer exists.
 *
 * The endpoint is the same on both surfaces (`/api/v0/agents`), so this hook
 * works against a hosted board and a local one with only `headers` differing.
 * Errors are kept as the NAMED refusal the server returned — the panel shows
 * `AGENT_STREAMING` / `AGENT_NAME_TAKEN` verbatim, because "Failed to remove"
 * tells a human nothing about the agent that is still streaming.
 */
import * as React from "react";

export interface TeamAgent {
  id: string;
  name: string;
  role: "orchestrator" | "worker";
  harness: "pi" | "hosted" | "custom";
  harnessVersion: string | null;
  /**
   * The per-agent harness model override, derived from `settings.model` by the
   * board on every read. `null` means "the harness default" — never absent and
   * never a substituted default (the panel renders it as `default`).
   */
  model: string | null;
  /**
   * The stored BOARD filter (`settings.notify.filter`), derived by the server
   * on every read — `null` when the row stores none, never a substituted
   * default (P3-2). The panel renders THIS and nothing else: the effective
   * filter is the server's own ladder (`--filter-*` flags > filter files >
   * this row > shipped default) and is never resolved in the browser.
   *
   * Optional like `status`: a board that predates the field answers without it
   * and the panel reads that as "no filter stored".
   */
  notificationFilter?: TeamNotificationFilter | null;
  notify: boolean;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Computed by the server at read time; never stored. */
  live: boolean;
  /**
   * Server-derived liveness (ticket xfa97qigae8um1hkqrmsz9b5):
   * `working` / `available` / `unavailable`. Optional for older payloads.
   */
  status?: "working" | "available" | "unavailable";
}

export interface TeamRefusal {
  code: string;
  message: string;
}

/**
 * One agent's stored notification filter as the wire carries it: dimension →
 * token or OR-list of tokens. `null` means "the board said nothing" — never a
 * substituted default, because the follower needs to tell those apart.
 */
export type TeamNotificationFilter = Record<string, string | string[]>;

/**
 * Read the board's refusal into `{ code, message }` — STRINGS, always.
 *
 * The board answers this envelope in TWO shapes and both are legal: the v0
 * agents routes answer flat (`{ error: "<sentence>", code }`) and other board
 * routes NEST it (`{ error: { code, message } }` — the same nesting
 * `chat-client.ts` had to be taught). Reading `body.error` as the sentence and
 * storing it verbatim put an OBJECT in `refusal.message`, which the Team panel
 * then painted as a React child and took the whole `kanban-app` boundary down
 * with it (ticket lt8fmsxxhpgnitsvdavrxfme). Every field is narrowed to a
 * string here, so no caller can receive a shape it cannot render, and the code
 * falls back to the transport status rather than to `undefined`.
 */
export function readTeamRefusal(body: unknown, status: number): TeamRefusal {
  const asRecord = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const envelope = asRecord(body);
  const nested = asRecord(envelope.error);
  return {
    code: text(nested.code) || text(envelope.code) || `HTTP_${status}`,
    message:
      text(nested.message) ||
      text(envelope.error) ||
      text(envelope.message) ||
      "The board refused that.",
  };
}

export interface UseAgentsOptions {
  endpoint: string;
  headers?: Record<string, string>;
  /**
   * `false` while the Team panel is closed — a closed panel reads NOTHING.
   * Defaults to `true`, so a host that does not care keeps the old behaviour.
   *
   * The board deliberately runs no always-on poll: the stage idle spec pins an
   * untouched board to zero requests, and the accepted design says the
   * heartbeat only runs while an agent is attached. A roster read (and the
   * gentle refresh while the panel is open) is therefore gated on the panel
   * being open, mirroring `useLiveSessions({ enabled: teamOpen })`.
   */
  enabled?: boolean;
}

export interface UseAgentsResult {
  agents: TeamAgent[];
  orchestrator: string | null;
  loading: boolean;
  /** Last refusal, already shaped for display. Cleared by any successful act. */
  refusal: TeamRefusal | null;
  clearRefusal: () => void;
  refresh: () => Promise<void>;
  promote: (agentId: string) => Promise<boolean>;
  remove: (agentId: string) => Promise<boolean>;
  setNotify: (agentId: string, notify: boolean) => Promise<boolean>;
  /** Set (`string`) or clear (`null` → harness default) one agent's model. */
  setModel: (agentId: string, model: string | null) => Promise<boolean>;
  /**
   * Write (or, with `null`, clear) one agent's stored board filter. The
   * answer is the server's own read-back, never a client-side resolution of
   * the effective filter.
   */
  setNotificationFilter: (
    agentId: string,
    filter: TeamNotificationFilter | null,
  ) => Promise<boolean>;
}

export function useAgents({
  endpoint,
  headers,
  enabled = true,
}: UseAgentsOptions): UseAgentsResult {
  const [agents, setAgents] = React.useState<TeamAgent[]>([]);
  const [orchestrator, setOrchestrator] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refusal, setRefusal] = React.useState<TeamRefusal | null>(null);
  const headerKey = JSON.stringify(headers ?? {});

  /**
   * Headers arrive as a parsed object (the host builds them), so a malformed
   * value is impossible here — but parsing without a guard would throw inside a
   * render-phase callback and take the panel down with it.
   */
  const parsedHeaders = React.useMemo((): Record<string, string> => {
    try {
      const parsed: unknown = JSON.parse(headerKey);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        );
      }
    } catch {
      /* fall through to no headers */
    }
    return {};
  }, [headerKey]);

  const request = React.useCallback(
    async (path: string, init?: RequestInit): Promise<Response> =>
      fetch(`${endpoint}${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...parsedHeaders,
          ...((init?.headers as Record<string, string>) ?? {}),
        },
        cache: "no-store",
      }),
    [endpoint, parsedHeaders],
  );

  const refresh = React.useCallback(async (): Promise<void> => {
    try {
      const res = await request("");
      if (!res.ok) throw new Error(`${res.status}`);
      const body = (await res.json()) as {
        agents?: TeamAgent[];
        orchestrator?: string | null;
      };
      const nextAgents = body.agents ?? [];
      // Update on state CHANGE only (ticket xfa97qigae8um1hkqrmsz9b5): a poll
      // that returns the identical roster must not re-render the panel.
      setAgents((previous) =>
        JSON.stringify(previous) === JSON.stringify(nextAgents) ? previous : nextAgents,
      );
      setOrchestrator(body.orchestrator ?? null);
    } catch {
      // An unreadable registry is a state the panel shows as "no agents" rather
      // than an error banner: there is nothing the human can do about a 500 here.
      setAgents([]);
      setOrchestrator(null);
    } finally {
      setLoading(false);
    }
  }, [request]);

  const hydratedRef = React.useRef(false);

  React.useEffect(() => {
    // READ ONCE ON MOUNT EVEN WHEN THE PANEL IS CLOSED (ticket
    // k7d4lf89fn9qaskd7b7cz4mv): the header's "Team N" count is this roster, and
    // it read 0 until the panel was opened because `enabled: false` returned
    // before any read. The idle invariant is about POLLING — no timer runs while
    // the panel is closed (the stage idle spec pins zero requests in a 30 s
    // window after the board settles, and this one read lands with the
    // board's own first paint).
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      void refresh();
    } else if (enabled) {
      // Opening the panel reads immediately; closing it never triggers a read.
      void refresh();
    }
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    // Presence flips while the panel is open (a killed harness turns
    // unavailable). Refresh the same roster gently ONLY while the panel is
    // open; state is replaced only when the answer differs, so no per-heartbeat
    // re-renders.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh, enabled]);

  /**
   * Run one mutation and re-read. Returns whether it succeeded so the panel can
   * keep its editor open on a refusal (a model that is invalid must not clear
   * the box).
   */
  const act = React.useCallback(
    async (path: string, init: RequestInit): Promise<boolean> => {
      try {
        const res = await request(path, init);
        if (!res.ok) {
          const body: unknown = await res.json().catch(() => null);
          // Never store the envelope itself — see `readTeamRefusal` (ticket
          // lt8fmsxxhpgnitsvdavrxfme: an object in `message` crashed the board).
          setRefusal(readTeamRefusal(body, res.status));
          await refresh();
          return false;
        }
        setRefusal(null);
        await refresh();
        return true;
      } catch (err) {
        setRefusal({
          code: "NETWORK",
          message: err instanceof Error ? err.message : "The board could not be reached.",
        });
        return false;
      }
    },
    [request, refresh],
  );

  const promote = React.useCallback(
    (agentId: string): Promise<boolean> =>
      act(`/${encodeURIComponent(agentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ role: "orchestrator" }),
      }),
    [act],
  );

  const remove = React.useCallback(
    (agentId: string): Promise<boolean> =>
      act(`/${encodeURIComponent(agentId)}`, { method: "DELETE" }),
    [act],
  );

  const setNotify = React.useCallback(
    (agentId: string, notify: boolean): Promise<boolean> =>
      act(`/${encodeURIComponent(agentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ notify }),
      }),
    [act],
  );

  const setModel = React.useCallback(
    (agentId: string, model: string | null): Promise<boolean> =>
      act(`/${encodeURIComponent(agentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ model }),
      }),
    [act],
  );

  /**
   * Write (or, with `null`, clear) the row's board filter — ONE wire field on
   * BOTH boards. The local PATCH learned `notificationFilter` for this
   * (ticket d7hb4f5i) precisely because `settings: { notify: { filter } }`
   * replaces the whole settings blob on both surfaces and would erase
   * `settings.model`; this field is the only spelling that deep-merges.
   * The answer is the server's own read-back (`refresh` below), never a
   * client-side tally.
   */
  const setNotificationFilter = React.useCallback(
    (agentId: string, filter: TeamNotificationFilter | null): Promise<boolean> =>
      act(`/${encodeURIComponent(agentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ notificationFilter: filter }),
      }),
    [act],
  );

  return {
    agents,
    orchestrator,
    loading,
    refusal,
    clearRefusal: React.useCallback(() => setRefusal(null), []),
    refresh,
    promote,
    remove,
    setNotify,
    setModel,
    setNotificationFilter,
  };
}
