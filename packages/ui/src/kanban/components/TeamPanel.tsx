"use client";

/**
 * The Team panel (ADR-0008 item 6; ADR-0009; tickets plzvokfp, mdih5iqhx,
 * qns74pma, zbkc70peszl0dmts6ur0htwo) — ONE component for BOTH boards.
 *
 * It lives in the design system beside the header chip because a local board and
 * a hosted board show the same roster of the same wire rows over the same
 * endpoint (`/api/v0/agents`); a second copy is how the two quietly diverge. The
 * only thing a host decides differently is the footer slot
 * ({@link TeamPanelProps.adSlot}) — the local board advertises the online board
 * there, the hosted one passes nothing — and the endpoint its live sessions are
 * read from ({@link TeamPanelProps.sessions}).
 *
 * OWNER DECISION (2026-12-19, ticket zbkc70peszl0dmts6ur0htwo): the panel is
 * MINIMAL — agents as compact rows in a narrow panel, not cards. One single-line
 * row per agent carries only what the panel needs: presence, name, role (the
 * orchestrator is marked "front door"), presence label, and the four compact
 * icon actions (chat, notify, promote, remove). Harness/meta detail moved to
 * tooltips instead of a second verbose line; the long explanatory paragraph is
 * one short line. The actions themselves and every refusal stay exactly as the
 * board defines them.
 *
 * Presentational by design: it renders what `useAgents` read and calls back for
 * every act. The rules it must NOT enforce itself are the ones the board already
 * enforces — a duplicate name, a second orchestrator, a streaming agent — because
 * a UI that refuses first would hide the refusal a CLI or a second tab still
 * gets. So the panel OFFERS, the board REFUSES, and the refusal is shown verbatim.
 *
 * Things it makes visible instead of discovering them as errors:
 *  1. the NAME is the identifier — the hint says names are unique per board and
 *     a streaming name cannot be taken over by a second machine;
 *  2. promotion REPLACES the current front door (the action's tooltip names
 *     whose front door it replaces);
 *  3. a streaming agent is not removable — the row says "stop it first";
 *  4. a LIVE SESSION with no row is listed as such, with the same chat entry a
 *     row has — the one job the deleted Watching badge still had (ticket
 *     o7o4oj8sn3djgfr0j3wavbuq). It is shown, never written: a session is a
 *     socket, and presence stays computed (ADR-0008 item 2).
 */

import * as React from "react";
import {
  Bell,
  BellOff,
  Check,
  Copy,
  MessageSquare,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import type { TeamAgent, TeamNotificationFilter, TeamRefusal } from "./use-agents";
import type { LiveSession } from "./use-live-sessions";

export interface TeamPanelProps {
  agents: TeamAgent[];
  /** Name of the board's orchestrator, or null when it has none. */
  orchestrator: string | null;
  loading: boolean;
  refusal: TeamRefusal | null;
  onPromote: (agentId: string) => Promise<boolean>;
  onRemove: (agentId: string) => Promise<boolean>;
  onToggleNotify: (agentId: string, notify: boolean) => Promise<boolean>;
  /**
   * Set (or clear, with `null`) one agent's model override — the per-agent
   * harness `--model`. Optional so a host that never wired the field still
   * renders the minimal roster; both boards pass it, and the row then shows
   * the model spec or `default` and opens an inline editor on click.
   */
  onSetModel?: (agentId: string, model: string | null) => Promise<boolean>;
  /**
   * Set (or clear, with `null`) one agent's stored NOTIFICATION FILTER — the
   * board rung of the follower's precedence ladder (`settings.notify.filter`,
   * wire name `notificationFilter`). Optional for the same reason as
   * `onSetModel`: a host that never wired the field still renders the minimal
   * roster. Both boards pass it, and the row then shows the stored dimensions
   * and opens an inline editor on click.
   */
  onSetNotificationFilter?: (
    agentId: string,
    filter: TeamNotificationFilter | null,
  ) => Promise<boolean>;
  /** Open the 1-1 chat for a worker — the deliberate path, never a broadcast. */
  onOpenChat: (agentName: string) => void;
  /**
   * The board's LIVE SESSIONS: sockets, not rows (ticket o7o4oj8sn3djgfr0j3wavbuq).
   *
   * The host reads them from the same roster the header's Watching badge used
   * (`/api/notifications/subscribers` locally, its scoped `/api/v0` twin hosted)
   * — the endpoint stays the HOST's decision, because the two boards serve
   * different spellings of the same thing. `undefined` means "this board reads
   * no roster" and renders nothing; the panel never fetches and never polls.
   *
   * `useLiveSessions` is the shared reader, and this prop is plain data, so the
   * panel stays presentational: it compares the two lists and draws the result.
   */
  sessions?: readonly LiveSession[];
  onClearRefusal: () => void;
  onClose: () => void;
  /**
   * The footer's optional slot — a HOST decision, never this component's.
   *
   * The local board renders the online-version line here (its registry caps the
   * team at one orchestrator + one worker, so the full team is the online
   * board's job); the hosted board passes nothing and shows the identical panel
   * with no advertisement. The panel does not know the cap, does not enforce it
   * and does not name it: the board refuses, the panel renders the refusal.
   */
  adSlot?: React.ReactNode;
}

type AgentStatus = "working" | "available" | "unavailable";

/** Server status when present; older payloads fall back to live/offline. */
function agentStatus(agent: Pick<TeamAgent, "status" | "live">): AgentStatus {
  return agent.status ?? (agent.live ? "available" : "unavailable");
}

function dotColor(status: AgentStatus): string {
  if (status === "working") return "var(--t-agent)";
  if (status === "available") return "var(--t-success, #22c55e)";
  return "var(--t-text-faint)";
}

/** One copyable command, with a short done-state so a copy is visible. */
function CopyCommand({ command }: { command: string }): React.ReactElement {
  const [copied, setCopied] = React.useState(false);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        marginTop: 4,
        padding: "4px 6px",
        borderRadius: 5,
        background: "var(--t-bg-subtle, rgba(0,0,0,0.03))",
        border: "1px solid var(--t-border)",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 10.5,
        color: "var(--t-text-muted)",
        overflowX: "auto",
      }}
    >
      <span style={{ flex: 1, whiteSpace: "nowrap" }}>{command}</span>
      <button
        type="button"
        aria-label={`Copy: ${command}`}
        onClick={() => {
          void navigator.clipboard?.writeText(command);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          border: "none",
          background: "transparent",
          color: copied ? "var(--t-agent)" : "var(--t-text-faint)",
          cursor: "pointer",
          padding: 2,
        }}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

/**
 * A compact row, not a card (owner decision 2026-12-19, ticket
 * zbkc70peszl0dmts6ur0htwo): "agents as rows, take small space". Agents are
 * separated by a hairline instead of each carrying a bordered card, and the row
 * is a single line — the name keeps `min-width: 0` + ellipsis while the action
 * group never shrinks, so four tiny icons (~90px) cannot crush the identifier
 * the old card layout once collapsed to "A." (ticket plzvokfpxhgr5md8k260n3ef).
 */
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "5px 2px",
  borderBottom: "1px solid var(--t-border)",
  background: "transparent",
};

/** The identifier itself: ellipsised, never wrapped — it is what we are showing. */
const nameStyle: React.CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  fontWeight: 600,
  fontSize: 12,
  color: "var(--t-text)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** Role is carried as a tiny label, not a pill with an icon. */
const roleTagStyle: React.CSSProperties = {
  flexShrink: 0,
  fontSize: 10,
  color: "var(--t-agent)",
  whiteSpace: "nowrap",
};

/** Presence stays readable text (and the dot plays the same tune). */
const presenceTextStyle: React.CSSProperties = {
  flexShrink: 0,
  fontSize: 10,
  color: "var(--t-text-faint)",
  whiteSpace: "nowrap",
};

/** All row actions in ONE non-shrinking icon group. */
const actionsStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 2,
  marginLeft: "auto",
  flexShrink: 0,
};

/** A 22px icon button — small, quiet, and still a full-size hit target per row. */
const actionStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 22,
  height: 22,
  padding: 0,
  borderRadius: 5,
  border: "1px solid transparent",
  background: "transparent",
  color: "var(--t-text-muted)",
  fontSize: 11,
  cursor: "pointer",
};

/**
 * The model affordance: a tiny quiet chip that shows the override or `default`
 * and opens the inline editor. Kept narrow (the row is one line in a 320px
 * panel) — the full spec is in the tooltip and in the input when editing.
 */
const modelChipStyle: React.CSSProperties = {
  flexShrink: 0,
  maxWidth: 72,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  padding: "1px 4px",
  borderRadius: 4,
  border: "1px solid var(--t-border)",
  background: "transparent",
  color: "var(--t-text-muted)",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 9.5,
  lineHeight: 1.4,
  cursor: "pointer",
};

/** The inline model editor sits under its row (flex-basis: 100%). */
const modelInputStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  padding: "3px 6px",
  borderRadius: 5,
  border: "1px solid var(--t-border)",
  background: "var(--t-bg, transparent)",
  color: "var(--t-text)",
  fontSize: 10.5,
};

const modelButtonStyle: React.CSSProperties = {
  ...actionStyle,
  width: "auto",
  padding: "3px 7px",
  border: "1px solid var(--t-border)",
  fontSize: 10.5,
};

/**
 * The filter affordance — the model chip's quiet shape, a touch wider because
 * a dimension list is longer than a model spec. Ellipsised like the model: the
 * FULL value lives in the tooltip, in the editor's `stored:` line and in the
 * chip's aria-label.
 */
const filterChipStyle: React.CSSProperties = {
  ...modelChipStyle,
  maxWidth: 88,
};

/** The editor's own note lines — full width, never a second row of chrome. */
const editorNoteStyle: React.CSSProperties = {
  flexBasis: "100%",
  margin: 0,
  fontSize: 9.5,
  lineHeight: 1.4,
  color: "var(--t-text-faint)",
};

/** One dimension as the operator reads it — an OR-list joined by `|`. */
function describeFilterValue(value: string | string[]): string {
  return Array.isArray(value) ? value.join("|") : value;
}

/**
 * The row's STORED filter as one compact line, or `no filter`.
 *
 * This is `notificationFilter` exactly as the server answered it. The panel
 * NEVER resolves the effective filter (flags > filter files > this row >
 * shipped default) — that ladder belongs to the server, and a browser that
 * applied it would show a value the agent may not actually get.
 */
function describeNotificationFilter(
  filter: TeamNotificationFilter | null | undefined,
): string {
  if (filter === null || filter === undefined) return "no filter";
  const parts = Object.entries(filter).map(
    ([dimension, value]) => `${dimension}=${describeFilterValue(value)}`,
  );
  return parts.length > 0 ? parts.join(", ") : "no filter";
}

/**
 * Render a refusal as TEXT, whatever shape reached this component.
 *
 * `useAgents.readTeamRefusal` already narrows both fields to strings, so this
 * is the belt to that braces: a host that hands the panel an older/unvalidated
 * refusal (the object case that crashed the whole board with "Objects are not
 * valid as a React child (found: object with keys {code, message})" — ticket
 * lt8fmsxxhpgnitsvdavrxfme) is rendered as its sentence, never as an object.
 */
function refusalText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const inner = (value as { message?: unknown }).message;
    if (typeof inner === "string" && inner.trim() !== "") return inner;
  }
  return "The board refused that.";
}

/** The refusal's code, always a string (data, never a sentence). */
function refusalCode(value: unknown): string {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "object" && value !== null) {
    const inner = (value as { code?: unknown }).code;
    if (typeof inner === "string" && inner.trim() !== "") return inner;
  }
  return "REFUSED";
}

/** Tooltip for a live session: harness/pid live here, not in a second row line. */
function sessionTitle(session: LiveSession): string | undefined {
  const parts: string[] = [];
  if (session.harness !== undefined) parts.push(session.harness);
  if (session.pid !== undefined) parts.push(`pid ${session.pid}`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

export function TeamPanel(props: TeamPanelProps): React.ReactElement {
  const [busy, setBusy] = React.useState<string | null>(null);
  /** The row whose inline model editor is open (agent id), or null. */
  const [modelEditing, setModelEditing] = React.useState<string | null>(null);
  const [modelDraft, setModelDraft] = React.useState("");
  /** The row whose inline notification-filter editor is open, or null. */
  const [filterEditing, setFilterEditing] = React.useState<string | null>(null);
  const [filterDraft, setFilterDraft] = React.useState("");
  /** Why the last draft was not sent — a note INSIDE the editor, never a panel. */
  const [filterHint, setFilterHint] = React.useState<string | null>(null);
  const onSetModel = props.onSetModel;
  const onSetNotificationFilter = props.onSetNotificationFilter;
  const panelRef = React.useRef<HTMLDivElement>(null);

  // Outside-click close (owner ticket ejd4n3bochyz5blb0vzwp9aw, 2026-12-20):
  // mousedown, not click — the press must be handled before anything it
  // triggers re-reads state. The header Team toggle (#btn-team-panel, same id
  // on both boards) sits OUTSIDE the panel but toggles on `click`: closing on
  // its mousedown would let that click re-open the panel (bounce), so its
  // presses are ignored — impact: both boards dismiss on any press outside.
  React.useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (panelRef.current?.contains(target) === true) return;
      if (target.closest("#btn-team-panel") !== null) return;
      props.onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [props]);

  const run = async (key: string, act: () => Promise<boolean>): Promise<void> => {
    setBusy(key);
    try {
      // A refusal leaves the editor open with what was typed: the banner shows
      // the board's own words and the fix is usually one character away.
      await act();
    } finally {
      setBusy(null);
    }
  };

  /**
   * The board's LIVE SESSIONS minus the roster's rows — the set the deleted
   * Watching badge showed and the panel used to hide (ticket
   * o7o4oj8sn3djgfr0j3wavbuq).
   *
   * ONE NAME, ONE ENTRY: an agent that HAS a row renders ONCE, as a row. The
   * comparison is case-insensitive because a name is an identifier
   * case-insensitively on both boards (ADR-0008 item 3) — a socket presenting
   * "ada" while the row says "Ada" is that same agent, and a case difference
   * must not grow a second entry. Empty names are noise, never a session.
   */
  const rowNames = new Set(props.agents.map((agent) => agent.name.trim().toLowerCase()));
  const liveSessions = (props.sessions ?? []).filter((session) => {
    const key = session.name.trim().toLowerCase();
    return key !== "" && !rowNames.has(key);
  });

  return (
    // A `div`, not an `aside`: `role="dialog"` is not allowed on `aside`
    // (axe aria-allowed-role, caught when this panel moved into the shared UI
    // and came under the stories' a11y gate). The panel is a floating panel, not
    // a modal — the board behind it stays usable, so no `aria-modal`.
    <div
      ref={panelRef}
      id="team-panel"
      role="dialog"
      aria-label="Team"
      style={{
        position: "fixed",
        top: 60,
        right: 16,
        width: 320,
        maxHeight: "calc(100vh - 88px)",
        overflowY: "auto",
        zIndex: 60,
        padding: 10,
        borderRadius: 10,
        border: "1px solid var(--t-border-strong)",
        background: "var(--t-card)",
        boxShadow: "var(--t-shadow-lg)",
        color: "var(--t-text-body)",
        fontSize: 12,
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <strong style={{ fontSize: 12.5, color: "var(--t-text)" }}>Team</strong>
          <span style={{ color: "var(--t-text-faint)", fontSize: 10.5 }}>
            {props.agents.length} agent{props.agents.length === 1 ? "" : "s"}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close team panel"
          onClick={props.onClose}
          style={{ ...actionStyle, border: "none" }}
        >
          <X size={13} />
        </button>
      </header>

      {props.refusal && (
        <div
          role="alert"
          style={{
            marginBottom: 8,
            padding: "6px 8px",
            borderRadius: 6,
            border: "1px solid color-mix(in srgb, var(--t-danger, #c0392b) 35%, transparent)",
            background: "color-mix(in srgb, var(--t-danger, #c0392b) 8%, transparent)",
            color: "var(--t-text-body)",
            fontSize: 11,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>
              <code
                // The code is DATA: a chip a human can read and a test/host can
                // key on. The sentence beside it is the only thing that renders
                // as prose (ticket lt8fmsxxhpgnitsvdavrxfme).
                data-code={refusalCode(props.refusal.code)}
                style={{ fontSize: 10, color: "var(--t-text-faint)" }}
              >
                {refusalCode(props.refusal.code)}
              </code>
              <br />
              {refusalText(props.refusal.message)}
            </span>
            <button
              type="button"
              aria-label="Dismiss refusal"
              onClick={props.onClearRefusal}
              style={{ ...actionStyle, border: "none", alignSelf: "flex-start", flexShrink: 0 }}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {props.loading && props.agents.length === 0 ? (
        <p style={{ margin: 0, color: "var(--t-text-faint)", fontSize: 11 }}>Reading the board…</p>
      ) : props.agents.length === 0 ? (
        <div style={{ marginBottom: 6 }}>
          <p style={{ margin: "0 0 3px", color: "var(--t-text-muted)", fontSize: 11.5 }}>
            No agents yet.
          </p>
          <CopyCommand command="vibeflow agents add --name <name>" />
        </div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {props.agents.map((agent) => {
            const isOrchestrator = agent.role === "orchestrator";
            const status = agentStatus(agent);
            const model = agent.model ?? null;
            const editingModel = modelEditing === agent.id;
            const filter = agent.notificationFilter ?? null;
            const editingFilter = filterEditing === agent.id;
            return (
              <li
                key={agent.id}
                data-agent-row={agent.name}
                title={
                  agent.harness !== undefined
                    ? `${agent.harness}${agent.harnessVersion ? ` ${agent.harnessVersion}` : ""} · model ${
                        model ?? "default"
                      } · ${agent.notify ? "wakes on work" : "not woken"}`
                    : undefined
                }
                style={
                  editingModel || editingFilter ? { ...rowStyle, flexWrap: "wrap" } : rowStyle
                }
              >
                <span
                  aria-hidden="true"
                  data-agent-status={status}
                  title={
                    status === "working"
                      ? "Working — an active turn or running tool"
                      : status === "available"
                        ? "Available — attached and answering pings"
                        : "Unavailable — no pong or disconnected"
                  }
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 99,
                    background: dotColor(status),
                    flexShrink: 0,
                  }}
                />
                <span style={nameStyle}>{agent.name}</span>
                {isOrchestrator && (
                  <span
                    title="This agent owns the board's front door"
                    style={roleTagStyle}
                  >
                    front door
                  </span>
                )}
                <span data-agent-status-label={status} style={presenceTextStyle}>
                  {status}
                </span>

                {onSetModel && (
                  <button
                    type="button"
                    data-agent-model={model ?? "default"}
                    aria-label={`Model for ${agent.name}: ${model ?? "default"}`}
                    aria-expanded={editingModel}
                    title={
                      model
                        ? `Model: ${model} — click to edit or clear (cleared = harness default)`
                        : "Model: default (the harness default) — click to set one"
                    }
                    disabled={busy !== null}
                    onClick={() => {
                      if (editingModel) {
                        setModelEditing(null);
                        return;
                      }
                      setModelDraft(model ?? "");
                      setModelEditing(agent.id);
                    }}
                    style={modelChipStyle}
                  >
                    {model ?? "default"}
                  </button>
                )}

                {onSetNotificationFilter && (
                  <button
                    type="button"
                    data-agent-filter={describeNotificationFilter(filter)}
                    aria-label={`Notification filter for ${agent.name}: ${describeNotificationFilter(filter)}`}
                    aria-expanded={editingFilter}
                    title={`Stored board filter: ${describeNotificationFilter(filter)} — click to set or clear one dimension. CLI flags / filter files override this row.`}
                    disabled={busy !== null}
                    onClick={() => {
                      if (editingFilter) {
                        setFilterEditing(null);
                        return;
                      }
                      setFilterDraft("");
                      setFilterHint(null);
                      setFilterEditing(agent.id);
                    }}
                    style={filterChipStyle}
                  >
                    {describeNotificationFilter(filter)}
                  </button>
                )}

                <div style={actionsStyle}>
                  <button
                    type="button"
                    title={`Open the chat with ${agent.name}`}
                    aria-label={`Chat with ${agent.name}`}
                    onClick={() => props.onOpenChat(agent.name)}
                    style={actionStyle}
                  >
                    <MessageSquare size={12} />
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={agent.notify}
                    aria-label={`Wake ${agent.name} with notifications`}
                    title={
                      agent.notify
                        ? "The board wakes this agent when work arrives — turn off to leave it claim-only"
                        : "This agent is not woken — it finds work by claiming"
                    }
                    disabled={busy !== null}
                    onClick={() =>
                      void run(`notify:${agent.id}`, () =>
                        props.onToggleNotify(agent.id, !agent.notify),
                      )
                    }
                    style={{
                      ...actionStyle,
                      color: agent.notify ? "var(--t-agent)" : "var(--t-text-faint)",
                    }}
                  >
                    {agent.notify ? <Bell size={12} /> : <BellOff size={12} />}
                  </button>

                  {!isOrchestrator && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      title={
                        props.orchestrator
                          ? `Promote ${agent.name} to the front door — ${props.orchestrator} becomes a worker`
                          : `Promote ${agent.name} to the front door`
                      }
                      aria-label={
                        props.orchestrator
                          ? `Promote ${agent.name} (replaces ${props.orchestrator})`
                          : `Promote ${agent.name}`
                      }
                      onClick={() =>
                        void run(`promote:${agent.id}`, () => props.onPromote(agent.id))
                      }
                      style={actionStyle}
                    >
                      <Shield size={12} />
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busy !== null || agent.live}
                    title={
                      agent.live
                        ? `${agent.name} is streaming — stop it first, then remove it`
                        : `Remove ${agent.name}; its tickets return to the pool`
                    }
                    aria-label={
                      agent.live
                        ? `${agent.name} is streaming — stop it first`
                        : `Remove ${agent.name}`
                    }
                    onClick={() =>
                      void run(`remove:${agent.id}`, () => props.onRemove(agent.id))
                    }
                    style={{
                      ...actionStyle,
                      color: agent.live ? "var(--t-text-faint)" : "var(--t-text-muted)",
                      cursor: agent.live ? "not-allowed" : "pointer",
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                {editingModel && onSetModel && (
                  <form
                    data-model-editor={agent.name}
                    aria-label={`Model editor for ${agent.name}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const draft = modelDraft.trim();
                      const next = draft === "" ? null : draft;
                      void run(`model:${agent.id}`, async () => {
                        const ok = await onSetModel(agent.id, next);
                        // A refusal keeps the editor open with what was typed:
                        // the refusal banner shows the board's own words.
                        if (ok) setModelEditing(null);
                        return ok;
                      });
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      flexBasis: "100%",
                      marginTop: 2,
                      paddingTop: 2,
                    }}
                  >
                    <input
                      value={modelDraft}
                      onChange={(event) => setModelDraft(event.target.value)}
                      placeholder="provider/model — empty = default"
                      aria-label={`Model for ${agent.name}`}
                      maxLength={120}
                      style={modelInputStyle}
                    />
                    <button
                      type="submit"
                      disabled={busy !== null}
                      aria-label={`Set model for ${agent.name}`}
                      style={modelButtonStyle}
                    >
                      Set
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      aria-label={`Clear model for ${agent.name}`}
                      onClick={() =>
                        void run(`model:${agent.id}`, async () => {
                          const ok = await onSetModel(agent.id, null);
                          if (ok) setModelEditing(null);
                          return ok;
                        })
                      }
                      style={modelButtonStyle}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      aria-label={`Cancel model edit for ${agent.name}`}
                      onClick={() => setModelEditing(null)}
                      style={modelButtonStyle}
                    >
                      Cancel
                    </button>
                  </form>
                )}

                {editingFilter && onSetNotificationFilter && (
                  <form
                    data-filter-editor={agent.name}
                    aria-label={`Notification filter editor for ${agent.name}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const draft = filterDraft.trim();
                      const equals = draft.indexOf("=");
                      if (equals <= 0) {
                        setFilterHint(
                          "Use dim=value[,value] — or dim= to clear that one dimension.",
                        );
                        return;
                      }
                      const dimension = draft.slice(0, equals).trim();
                      if (dimension === "") {
                        setFilterHint("Name the dimension first — e.g. type=task.comment");
                        return;
                      }
                      const values = draft
                        .slice(equals + 1)
                        .trim()
                        .split(",")
                        .map((value) => value.trim())
                        .filter((value) => value !== "");
                      // ONE dimension at a time, applied to the row's OWN stored
                      // filter as the server last reported it — never to the
                      // effective filter, which the panel does not compute.
                      const next: TeamNotificationFilter = { ...(filter ?? {}) };
                      if (values.length === 0) delete next[dimension];
                      else next[dimension] = values;
                      // Clearing the last dimension clears the whole row filter,
                      // so the wire answers `null` instead of an empty object.
                      const payload =
                        Object.keys(next).length === 0 ? null : next;
                      setFilterHint(null);
                      void run(`filter:${agent.id}`, async () => {
                        const ok = await onSetNotificationFilter(agent.id, payload);
                        // A refusal keeps the editor open with what was typed —
                        // the banner shows the board's own words (an unknown
                        // dimension is refused BY NAME). A write keeps it open
                        // too: the `stored:` line below is the server's own
                        // read-back, refreshed by the same re-read every act
                        // ends with, which is the whole point of this editor.
                        if (ok) setFilterDraft("");
                        return ok;
                      });
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      flexWrap: "wrap",
                      flexBasis: "100%",
                      marginTop: 2,
                      paddingTop: 2,
                    }}
                  >
                    <span
                      data-filter-stored={describeNotificationFilter(filter)}
                      title="The row's stored filter, read back from the server"
                      style={{
                        flexBasis: "100%",
                        fontSize: 10,
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        color: "var(--t-text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      stored: {describeNotificationFilter(filter)}
                    </span>
                    <input
                      value={filterDraft}
                      onChange={(event) => setFilterDraft(event.target.value)}
                      placeholder="dim=value[,value] — dim= clears"
                      aria-label={`Set one notification filter dimension for ${agent.name}`}
                      maxLength={300}
                      style={modelInputStyle}
                    />
                    <button
                      type="submit"
                      disabled={busy !== null}
                      aria-label={`Set notification filter dimension for ${agent.name}`}
                      style={modelButtonStyle}
                    >
                      Set
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      aria-label={`Cancel notification filter edit for ${agent.name}`}
                      onClick={() => {
                        setFilterEditing(null);
                        setFilterHint(null);
                      }}
                      style={modelButtonStyle}
                    >
                      Cancel
                    </button>
                    {filterHint !== null && (
                      <p
                        role="alert"
                        style={{ ...editorNoteStyle, color: "var(--t-danger, #c0392b)" }}
                      >
                        {filterHint}
                      </p>
                    )}
                    <p style={editorNoteStyle}>
                      CLI flags / filter files override this row.
                    </p>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/*
        THE LIVE SESSIONS (ticket o7o4oj8sn3djgfr0j3wavbuq) — a socket with no
        row is still an agent a human can chat to, and the panel is the only
        roster left (ADR-0008 item 5: the Watching badge that used to show these
        is deleted). Rendered AFTER the rows, never instead of them, and HIDDEN
        whenever every live socket already has a row: a board with no stray
        session looks exactly as it did before this section existed.

        NOTHING IS WRITTEN: there is no add, no promote, no remove and no wake
        switch here — a session is not a row and cannot become one from the UI
        (presence stays computed, ADR-0008 item 2). The one act it offers is the
        SAME chat entry a row has, because that is the whole point of being
        visible.
      */}
      {liveSessions.length > 0 && (
        <div
          role="group"
          aria-label="Live sessions"
          data-section="live-sessions"
          style={{ marginTop: 8 }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
            <span style={{ fontWeight: 600, fontSize: 11.5, color: "var(--t-text)" }}>
              Live sessions
            </span>
            <span style={{ color: "var(--t-text-faint)", fontSize: 10.5 }}>
              {liveSessions.length} unregistered
            </span>
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {liveSessions.map((session) => (
              <li
                key={session.name}
                data-live-session={session.name}
                title={sessionTitle(session)}
                style={rowStyle}
              >
                <span
                  aria-hidden="true"
                  title="online"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 99,
                    background: dotColor("available"),
                    flexShrink: 0,
                  }}
                />
                <span style={nameStyle}>{session.name}</span>
                <span
                  title="A live socket with no row on this board — it registers nothing by design"
                  style={{ ...presenceTextStyle, color: "var(--t-text-muted)" }}
                >
                  unregistered session
                </span>
                <div style={actionsStyle}>
                  <button
                    type="button"
                    title={`Open the chat with ${session.name}`}
                    aria-label={`Chat with ${session.name}`}
                    onClick={() => props.onOpenChat(session.name)}
                    style={actionStyle}
                  >
                    <MessageSquare size={12} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/*
        NO ADD FORM (ticket odt4voc9wd858a0gx4g1fa2f): agents are created with
        `vibeflow agents add --name <name>` — the MCP surface has no add-agent
        tool, so the panel's name input duplicated the CLI write path. The
        copyable command below (and in the empty state) is the ONLY discovery
        path left, and it stays.
      */}
      <p
        style={{
          margin: "6px 0 0",
          fontSize: 10,
          lineHeight: 1.45,
          color: "var(--t-text-faint)",
        }}
      >
        Names are unique per board (case-insensitively) and cannot be taken over
        while streaming.
      </p>
      <CopyCommand command="vibeflow agents list" />
      {props.adSlot}
    </div>
  );
}
