/**
 * The board's FRONT DOOR chip (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh).
 *
 * One agent, one chip, in the header: the orchestrator's name and a presence dot,
 * clickable to open that agent's chat. It replaces nothing — when the board has no
 * front door the Watching badge renders exactly as before, which is why this
 * component takes an explicit `agent` and Header decides whether to show it.
 *
 * THREE THINGS IT MUST NOT DO, each of which is a test below:
 *
 * 1. **Invent a role.** It renders what it was given. "The streaming one is
 *    probably the orchestrator" is forbidden: the front door is a decision made by
 *    the board (`resolveFrontDoor`), and a badge that guessed would make a worker
 *    the face of the board the moment it happened to be busy.
 * 2. **Treat unknown presence as offline.** `live` is tri-state on purpose:
 *    `true`, `false`, or ABSENT when the host has not loaded presence yet. An
 *    absent flag rendered as "offline" would flip a live agent to dead on every
 *    slow first paint, so it renders a neutral dot and says so in the title.
 * 3. **Store presence.** The dot is drawn from the prop; nothing here persists
 *    liveness, and there is no last-seen to show.
 *
 * Presentational only: no fetching, no state, inline styles with `var(--t-*)`.
 */
import React from "react";
import { Circle } from "lucide-react";

export interface FrontDoorAgent {
  /** Row id when the host has it; a seed-only front door has none. */
  id?: string;
  name: string;
  /** Socket-backed liveness. ABSENT = not known yet, which is not "offline". */
  live?: boolean;
  /** Rendered as a tooltip only — the chip never claims a role it was not given. */
  role?: string;
}

export interface AgentFrontDoorChipProps {
  agent: FrontDoorAgent;
  /** Open this agent's chat. Without a handler the chip is still readable. */
  onOpen?: (agent: FrontDoorAgent) => void;
}

function presence(agent: FrontDoorAgent): {
  dot: string;
  label: string;
  detail: string;
} {
  if (agent.live === true) {
    return {
      dot: "var(--t-agent)",
      label: "online",
      detail: `${agent.name} is online`,
    };
  }
  if (agent.live === false) {
    return {
      dot: "var(--t-text-faint)",
      label: "offline",
      detail: `${agent.name} is offline — opening the chat will show no session`,
    };
  }
  return {
    dot: "var(--t-text-muted)",
    label: "presence unknown",
    // The words "presence unknown" are IN the detail on purpose: the aria label is
    // the only thing a screen reader gets, and "not read yet" alone would not tell
    // someone the state is unknown rather than offline.
    detail: `${agent.name}: presence unknown (not read yet)`,
  };
}

export function AgentFrontDoorChip({
  agent,
  onOpen,
}: AgentFrontDoorChipProps): React.ReactElement {
  const { dot, detail } = presence(agent);
  const aria = agent.role
    ? `${agent.name}, ${agent.role}, ${detail}`
    : `${agent.name}, ${detail}`;
  const interactive = typeof onOpen === "function";

  return (
    <button
      type="button"
      // The chip is the board's front door, so it is a landmark for a screen
      // reader: "Open the front door" is the action, the agent is the label.
      aria-label={interactive ? `Open chat with ${aria}` : aria}
      title={
        agent.role
          ? `${agent.name} · ${agent.role} · ${detail}`
          : `${agent.name} · ${detail}`
      }
      data-front-door=""
      onClick={interactive ? () => onOpen?.(agent) : undefined}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "7px 10px",
        borderRadius: 8,
        background: "color-mix(in srgb, var(--t-agent) 8%, transparent)",
        border: "1px solid color-mix(in srgb, var(--t-agent) 22%, transparent)",
        color: "var(--t-text-body)",
        fontSize: 11.5,
        fontWeight: 500,
        whiteSpace: "nowrap",
        cursor: interactive ? "pointer" : "default",
      }}
    >
      <Circle
        size={7}
        aria-hidden="true"
        // Fill only: the shape stays a ring so it reads at 7px without a halo.
        style={{ color: dot, fill: dot, flexShrink: 0 }}
      />
      <span>{agent.name}</span>
    </button>
  );
}
