import React from "react";
import { Eye } from "lucide-react";
import { cn } from "../../primitives";

export interface V2AgentLiveStripProps {
  /** Agent phase label, e.g. "working" or "editing". */
  agent: string;
  className?: string;
}

export function V2AgentLiveStrip({ agent, className }: V2AgentLiveStripProps) {
  return (
    <div className={cn("v2-live-strip", className)} data-role="v2-agent-live">
      <span aria-hidden="true" className="v2-live-strip-dot" />
      <span className="v2-live-strip-text">
        Agent is {agent} this task{" "}
        <span className="v2-live-strip-sub">· live edits stream in</span>
      </span>
      <Eye aria-hidden="true" className="v2-ic v2-ic-sm" />
    </div>
  );
}
