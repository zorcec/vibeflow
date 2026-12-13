"use client";

/**
 * The Team panel (ADR-0009; tickets plzvokfp, mdih5iqhx) — ONE component for
 * BOTH boards (ADR-0008 item 6; ticket qns74pma).
 *
 * It lives in the design system, beside the header chip, because a local board
 * and a hosted board show the same roster of the same wire rows over the same
 * endpoint (`/api/v0/agents`); a second copy is how the two quietly diverge. The
 * only thing a host decides differently is the footer slot
 * ({@link TeamPanelProps.adSlot}) — the local board advertises the online board
 * there, the hosted one passes nothing — and the endpoint its live sessions are
 * read from ({@link TeamPanelProps.sessions}).
 *
 * Presentational by design: it renders what `useAgents` read and calls back for
 * every act. The rules it must NOT enforce itself are the ones the board already
 * enforces — a duplicate name, a second orchestrator, a streaming agent — because
 * a UI that refuses first would hide the refusal a CLI or a second tab still
 * gets. So the panel OFFERS, the board REFUSES, and the refusal is shown verbatim.
 *
 * Five things it makes visible instead of discovering them as errors:
 *  1. the NAME is the identifier — the add form says so before you type, and the
 *     footer says a name that is already STREAMING cannot be taken over by a
 *     second machine (the socket refuses the newcomer, `AGENT_ALREADY_LIVE`);
 *  2. promotion REPLACES the current front door, and the button names whose it
 *     is ("Promote · replaces Ada");
 *  3. a streaming agent is not removable — the row says "stop it first";
 *  4. every act has ONE copyable CLI command, because the panel is a convenience
 *     and the command is the durable path (a hosted board and a laptop board
 *     accept the same operation; only the endpoint differs);
 *  5. a LIVE SESSION with no row is listed as such, with the same chat entry a
 *     row has — the one job the deleted Watching badge still had (ticket
 *     o7o4oj8sn3djgfr0j3wavbuq). It is shown, never written: a session is a
 *     socket, and presence stays computed (ADR-0008 item 2).
 */

import * as React from "react";
import {
  Bot,
  Check,
  Copy,
  MessageSquare,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import type { TeamAgent, TeamRefusal } from "./use-agents";
import type { LiveSession } from "./use-live-sessions";

export interface TeamPanelProps {
  agents: TeamAgent[];
  /** Name of the board's orchestrator, or null when it has none. */
  orchestrator: string | null;
  loading: boolean;
  refusal: TeamRefusal | null;
  onAdd: (name: string) => Promise<boolean>;
  onPromote: (agentId: string) => Promise<boolean>;
  onRemove: (agentId: string) => Promise<boolean>;
  onToggleNotify: (agentId: string, notify: boolean) => Promise<boolean>;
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

function dotColor(live: boolean): string {
  return live ? "var(--t-agent)" : "var(--t-text-faint)";
}

/** One copyable command, with a short done-state so a copy is visible. */
function CopyCommand({ command }: { command: string }): React.ReactElement {
  const [copied, setCopied] = React.useState(false);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        marginTop: 6,
        padding: "5px 8px",
        borderRadius: 6,
        background: "var(--t-bg-subtle, rgba(0,0,0,0.03))",
        border: "1px solid var(--t-border)",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 11,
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
 * The row wraps instead of squeezing its identity block.
 *
 * WHY (browser measurement, ticket plzvokfpxhgr5md8k260n3ef): the four actions
 * (chat, notify, promote, remove) are ~262px wide, and promotion's own label
 * ("Promote · replaces <name>") pushes that past the panel. With `flex-wrap:
 * nowrap` the ONLY shrinkable child was the name block (`flex: 1; min-width:
 * 0`), so the name — the identifier this panel exists to show — collapsed to
 * ~12px and rendered as "A." and "P.". Server-render assertions cannot see
 * that: the text was in the HTML, it was just ellipsised to nothing.
 * Wrapping keeps the name at its natural width and moves the actions to their
 * own line when they do not fit.
 */
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  rowGap: 8,
  padding: "9px 10px",
  borderRadius: 8,
  border: "1px solid var(--t-border)",
  background: "var(--t-card)",
};

/** Name + meta: a flexible basis, never a zero-width column. */
const identityStyle: React.CSSProperties = {
  flex: "1 1 160px",
  minWidth: 0,
};

/** The identifier itself: ellipsised, never wrapped — it is what we are showing. */
const nameStyle: React.CSSProperties = {
  fontWeight: 600,
  color: "var(--t-text)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** All four actions in ONE non-shrinking group, so they wrap as a unit. */
const actionsStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  gap: 6,
  marginLeft: "auto",
  flexShrink: 0,
};

const actionStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "4px 7px",
  borderRadius: 6,
  border: "1px solid var(--t-border)",
  background: "transparent",
  color: "var(--t-text-muted)",
  fontSize: 11,
  cursor: "pointer",
  // "Promote · replaces Ada" is one phrase; a mid-phrase break reads as noise.
  whiteSpace: "nowrap",
};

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

export function TeamPanel(props: TeamPanelProps): React.ReactElement {
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);

  const run = async (key: string, act: () => Promise<boolean>): Promise<void> => {
    setBusy(key);
    try {
      const ok = await act();
      // A successful ADD clears the box; a refusal keeps what was typed, because
      // the fix is usually one character in that same name.
      if (ok && key === "add") setName("");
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
      id="team-panel"
      role="dialog"
      aria-label="Team"
      style={{
        position: "fixed",
        top: 64,
        right: 16,
        width: 400,
        maxHeight: "calc(100vh - 96px)",
        overflowY: "auto",
        zIndex: 60,
        padding: 14,
        borderRadius: 12,
        border: "1px solid var(--t-border-strong)",
        background: "var(--t-card)",
        boxShadow: "var(--t-shadow-lg)",
        color: "var(--t-text-body)",
        fontSize: 12.5,
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Bot size={14} aria-hidden="true" />
          <strong style={{ fontSize: 13, color: "var(--t-text)" }}>Team</strong>
          <span style={{ color: "var(--t-text-faint)", fontSize: 11 }}>
            {props.agents.length} agent{props.agents.length === 1 ? "" : "s"}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close team panel"
          onClick={props.onClose}
          style={{ ...actionStyle, border: "none" }}
        >
          <X size={14} />
        </button>
      </header>

      {props.refusal && (
        <div
          role="alert"
          style={{
            marginBottom: 10,
            padding: "7px 9px",
            borderRadius: 7,
            border: "1px solid color-mix(in srgb, var(--t-danger, #c0392b) 35%, transparent)",
            background: "color-mix(in srgb, var(--t-danger, #c0392b) 8%, transparent)",
            color: "var(--t-text-body)",
            fontSize: 11.5,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>
              <code
                // The code is DATA: a chip a human can read and a test/host can
                // key on. The sentence beside it is the only thing that renders
                // as prose (ticket lt8fmsxxhpgnitsvdavrxfme).
                data-code={refusalCode(props.refusal.code)}
                style={{ fontSize: 10.5, color: "var(--t-text-faint)" }}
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
              style={{ ...actionStyle, border: "none", alignSelf: "flex-start" }}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {props.loading && props.agents.length === 0 ? (
        <p style={{ color: "var(--t-text-faint)", fontSize: 11.5 }}>Reading the board…</p>
      ) : props.agents.length === 0 ? (
        <div style={{ marginBottom: 10 }}>
          <p style={{ margin: "0 0 4px", color: "var(--t-text-muted)" }}>
            No agents yet. The board keeps working without them — an agent is who
            you hand work to, not who owns the board.
          </p>
          <CopyCommand command="vibeflow agents add --name <name>" />
        </div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
          {props.agents.map((agent) => {
            const isOrchestrator = agent.role === "orchestrator";
            return (
              <li key={agent.id} style={rowStyle}>
                <span
                  aria-hidden="true"
                  title={agent.live ? "online" : "offline"}
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 99,
                    background: dotColor(agent.live),
                    flexShrink: 0,
                  }}
                />
                <div style={identityStyle}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <span style={nameStyle}>
                      {agent.name}
                    </span>
                    {isOrchestrator && (
                      <span
                        title="This agent owns the board's front door"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                          fontSize: 10,
                          padding: "1px 5px",
                          borderRadius: 99,
                          border: "1px solid color-mix(in srgb, var(--t-agent) 30%, transparent)",
                          color: "var(--t-agent)",
                        }}
                      >
                        <Shield size={9} aria-hidden="true" /> front door
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--t-text-faint)" }}>
                    {agent.harness}
                    {agent.harnessVersion ? ` ${agent.harnessVersion}` : ""} ·{" "}
                    {agent.live ? "online" : "offline"} ·{" "}
                    {agent.notify ? "wakes on work" : "not woken"}
                  </div>
                </div>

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
                    {agent.notify ? "notify on" : "notify off"}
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
                      // The accessible name must CONTAIN the visible text
                      // (axe label-content-name-mismatch, serious — caught by the
                      // stories' a11y gate once this panel became shared UI). The
                      // visible label is "Promote · replaces Ada", so the agent's
                      // name goes in parentheses instead of replacing that phrase.
                      aria-label={
                        props.orchestrator
                          ? `Promote · replaces ${props.orchestrator} (${agent.name})`
                          : `Promote (${agent.name})`
                      }
                      onClick={() =>
                        void run(`promote:${agent.id}`, () => props.onPromote(agent.id))
                      }
                      style={actionStyle}
                    >
                      Promote
                      {props.orchestrator ? ` · replaces ${props.orchestrator}` : ""}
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
          style={{ marginTop: 10 }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <span style={{ fontWeight: 600, color: "var(--t-text)" }}>Live sessions</span>
            <span style={{ color: "var(--t-text-faint)", fontSize: 11 }}>
              {liveSessions.length} unregistered
            </span>
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {liveSessions.map((session) => (
              <li key={session.name} style={rowStyle}>
                <span
                  aria-hidden="true"
                  title="online"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 99,
                    background: dotColor(true),
                    flexShrink: 0,
                  }}
                />
                <div style={identityStyle}>
                  <span style={nameStyle}>{session.name}</span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 4,
                      marginTop: 2,
                      fontSize: 10.5,
                      color: "var(--t-text-faint)",
                    }}
                  >
                    {session.harness !== undefined && (
                      <span>
                        {session.harness}
                        {session.pid !== undefined ? ` · pid ${session.pid}` : ""}
                      </span>
                    )}
                    {session.harness === undefined && session.pid !== undefined && (
                      <span>pid {session.pid}</span>
                    )}
                    {/* The LABEL the ticket asks for: a human must be able to tell
                        this entry from an agent the board actually knows, or the
                        roster silently means two different things again. */}
                    <span
                      title="A live socket with no row on this board — it registers nothing by design"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        fontSize: 10,
                        padding: "1px 5px",
                        borderRadius: 99,
                        border: "1px solid var(--t-border)",
                        color: "var(--t-text-muted)",
                      }}
                    >
                      unregistered session
                    </span>
                  </div>
                </div>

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

      <form
        style={{ marginTop: 12, display: "flex", gap: 6 }}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (trimmed === "") return;
          void run("add", () => props.onAdd(trimmed));
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="name — it is the identifier"
          aria-label="New agent name"
          maxLength={64}
          style={{
            flex: 1,
            padding: "6px 8px",
            borderRadius: 7,
            border: "1px solid var(--t-border)",
            background: "var(--t-bg, transparent)",
            color: "var(--t-text)",
            fontSize: 12,
          }}
        />
        <button
          type="submit"
          disabled={busy !== null || name.trim() === ""}
          style={{
            ...actionStyle,
            border: "1px solid color-mix(in srgb, var(--t-agent) 30%, transparent)",
            color: "var(--t-agent)",
          }}
        >
          Add
        </button>
      </form>

      <p
        style={{
          margin: "8px 0 0",
          fontSize: 10.5,
          lineHeight: 1.5,
          color: "var(--t-text-faint)",
        }}
      >
        A name is unique per board, case-insensitively — two “Ana”s would make chat
        and delegation ambiguous, so the board refuses the second one. A name that
        is already streaming cannot be taken over by a second machine either: the
        newcomer is refused by name until that session stops. Promotion replaces
        the front door and demotes the incumbent in the same act; it never deletes
        them and never touches their tickets.
      </p>
      <CopyCommand command="vibeflow agents list" />
      {props.adSlot}
    </div>
  );
}
