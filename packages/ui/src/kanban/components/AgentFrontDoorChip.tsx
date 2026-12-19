/**
 * The board's FRONT DOOR chat badge (ADR-0008 item 5; tickets wanmh9ms,
 * fq9kifuh, zbkc70peszl0dmts6ur0htwo).
 *
 * Owner decision (2026-12-19): the old orchestrator chip — name plus a presence
 * dot — is replaced by the SAME chat badge the intercom uses (a chat glyph and
 * the agent's name), and it is shown ONLY while the orchestrator is connected.
 * The dot went with the old chip: a badge that only exists for a live agent has
 * no presence state left to paint. A disconnected or unknown presence renders
 * NOTHING — the Team panel is still one click away and lists every row.
 *
 * It still obeys ADR-0008 item 5 — the front door is a DECISION, not an
 * inference. This component renders what it was given (Header decides whether
 * to pass a `frontDoor` at all) and never guesses a role or an agent. Presence
 * is still never stored; `live` is the prop the board computed at read time.
 *
 * Presentational only: no fetching, no state, inline styles with `var(--t-*)`.
 */
import React from "react";
import { MessageSquare } from "lucide-react";

export interface FrontDoorAgent {
  /** Row id when the host has it; a seed-only front door has none. */
  id?: string;
  name: string;
  /** Socket-backed liveness. ABSENT = not known yet, which is NOT connected. */
  live?: boolean;
  /** Rendered as a tooltip only — the badge never claims a role it was not given. */
  role?: string;
}

export interface AgentFrontDoorChipProps {
  agent: FrontDoorAgent;
  /** Open this agent's chat. Without a handler the badge is still readable. */
  onOpen?: (agent: FrontDoorAgent) => void;
}

export function AgentFrontDoorChip({
  agent,
  onOpen,
}: AgentFrontDoorChipProps): React.ReactElement | null {
  // Owner rule (ticket zbkc70peszl0dmts6ur0htwo): connected only. A seed-only
  // front door has no live flag (unknown) and an offline row has live:false —
  // neither gets a header badge.
  if (agent.live !== true) return null;
  const interactive = typeof onOpen === "function";

  return (
    <button
      type="button"
      aria-label={interactive ? `Open chat with ${agent.name}` : agent.name}
      title={agent.role ? `${agent.name} · ${agent.role} · chat` : `${agent.name} · chat`}
      data-front-door=""
      onClick={interactive ? () => onOpen?.(agent) : undefined}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "5px 10px",
        borderRadius: 999,
        border: "1px solid color-mix(in srgb, var(--t-agent) 35%, transparent)",
        background: "var(--t-surface, var(--t-bg))",
        color: "var(--t-text)",
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: interactive ? "pointer" : "default",
      }}
    >
      <MessageSquare size={13} aria-hidden="true" />
      <span>{agent.name}</span>
    </button>
  );
}
