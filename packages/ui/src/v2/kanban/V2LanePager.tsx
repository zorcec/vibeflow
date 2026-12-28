import React, { type RefObject } from "react";
import { LanePager } from "../primitives";
import type { V2Tone } from "../primitives";
import type { TaskStatus } from "./types";
import { V2_LANES, v2StatusTone } from "./utils";

export interface V2LanePagerProps {
  activeLane: TaskStatus;
  counts: Record<TaskStatus, number>;
  onSelect: (lane: TaskStatus) => void;
  dropLane: TaskStatus | null;
  laneTabsRef?: RefObject<HTMLDivElement | null>;
  lanes?: ReadonlyArray<{ id: TaskStatus; label: string; tone: V2Tone }>;
}

/**
 * V2LanePager — mobile lane tab strip. Kept as its own component so the
 * kanban shell can hide it at >=768px with one class while the primitive's
 * generic Storybook coverage stays always-visible.
 */
export function V2LanePager({
  activeLane,
  counts,
  onSelect,
  dropLane,
  laneTabsRef,
  lanes = V2_LANES,
}: V2LanePagerProps) {
  const items = lanes.map((lane) => ({
    id: lane.id,
    label: lane.label,
    count: counts[lane.id] ?? 0,
    tone: v2StatusTone(lane.id),
  }));
  return (
    <LanePager
      items={items}
      value={activeLane}
      onValueChange={(value) => onSelect(value as TaskStatus)}
      dropId={dropLane}
      containerRef={laneTabsRef}
      className="v2-kanban-pager"
      aria-label="Lanes"
    />
  );
}

