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
 * Presentational only: no fetching, no state.
 *
 * Styling (owner decision 2026-12-19, ticket u5klse9cwx5dfu411kxvmkxo): the
 * badge is the SAME ghost `Button` the other header actions use
 * (`HeaderActionButton`: `h-7 rounded-lg`, `kb-action-btn` colours, `text-xs`
 * font-medium), so it reads as a peer of "Team N"/"Members N" in the header
 * row instead of a pill of its own.
 */
import React from "react";
import { MessageSquare } from "lucide-react";
import { Button } from "../../primitives";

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
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={interactive ? `Open chat with ${agent.name}` : agent.name}
      title={agent.role ? `${agent.name} · ${agent.role} · chat` : `${agent.name} · chat`}
      data-front-door=""
      onClick={interactive ? () => onOpen?.(agent) : undefined}
      className="h-7 rounded-lg kb-action-btn gap-1.5 px-3"
    >
      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{agent.name}</span>
    </Button>
  );
}
