/**
 * AgentIntercom — the board's persistent front-door chat launcher (ticket
 * vu3fc89swv7ms0h52xf62hwk).
 *
 * A fixed bottom-right button that opens the front-door agent's 1-1 chat from
 * anywhere on the board, independent of the header chip or the Team roster.
 * The owner asked for the board's front door to be always one click away, like
 * an intercom.
 *
 * Presentational only: the host owns the chat session. It passes `open` when
 * THIS agent's chat is already open (the launcher hides rather than duplicating
 * the dock), and an absent front door renders NOTHING — the launcher never
 * invents an agent (ADR-0008 item 5, same rule as the header chip).
 *
 * Owner decision (2026-12-19, ticket zbkc70peszl0dmts6ur0htwo): the chat badge
 * shows ONLY while the orchestrator is connected. An offline row or a seed-only
 * front door (presence unknown) renders nothing — clicking a dead intercom only
 * produced a refusal.
 */
import React from "react";
import { MessageSquare } from "lucide-react";
import type { FrontDoorAgent } from "./AgentFrontDoorChip";

export interface AgentIntercomProps {
  /** The board's front door; absent/null renders nothing. */
  agent?: FrontDoorAgent | null;
  /** True while THIS agent's chat is already open — hide the launcher. */
  open?: boolean;
  /** Open this agent's chat. */
  onOpen: (agent: FrontDoorAgent) => void;
}

export function AgentIntercom({
  agent,
  open = false,
  onOpen,
}: AgentIntercomProps): React.ReactElement | null {
  if (agent === null || agent === undefined || open || agent.live !== true) return null;
  return (
    <button
      type="button"
      id="agent-intercom"
      data-agent-intercom=""
      data-agent-name={agent.name}
      aria-label={`Open intercom chat with ${agent.name}`}
      title={`${agent.name} · online`}
      onClick={() => onOpen(agent)}
      style={{
        position: "fixed",
        right: 20,
        bottom: 20,
        zIndex: 45,
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        padding: "10px 14px",
        borderRadius: 999,
        border: "1px solid color-mix(in srgb, var(--t-agent) 35%, transparent)",
        background: "var(--t-surface, var(--t-bg))",
        color: "var(--t-text)",
        boxShadow: "var(--t-shadow-lg)",
        fontSize: 12.5,
        fontWeight: 600,
        cursor: "pointer",
      }}
    >
      <MessageSquare size={15} aria-hidden="true" />
      <span>{agent.name}</span>
    </button>
  );
}
