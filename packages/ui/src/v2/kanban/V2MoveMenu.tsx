import React from "react";
import { Eye } from "lucide-react";
import { Menu } from "../primitives";
import type { MenuItem } from "../primitives";
import type { TaskStatus, V2Task } from "./types";
import { V2_LANES, v2TaskCode } from "./utils";

export interface V2MoveMenuProps {
  open: boolean;
  anchor: HTMLElement | DOMRect | null;
  task: V2Task | null;
  onClose: () => void;
  onMove: (status: TaskStatus) => void;
  /** Optional "Open details" action (card menu); omit in the detail panel. */
  onOpenDetails?: () => void;
}

export function V2MoveMenu({
  open,
  anchor,
  task,
  onClose,
  onMove,
  onOpenDetails,
}: V2MoveMenuProps) {
  if (!task) {
    return (
      <Menu
        open={false}
        anchor={null}
        items={[]}
        label="Task actions"
        onClose={onClose}
      />
    );
  }
  const items: MenuItem[] = V2_LANES.map((lane) => ({
    id: lane.id,
    label: lane.label,
    tone: lane.tone,
    current: lane.id === task.status,
    onSelect: () => {
      if (lane.id !== task.status) onMove(lane.id);
    },
  }));
  if (onOpenDetails) {
    items.push({
      id: "open-details",
      label: "Open details",
      icon: <Eye aria-hidden="true" className="v2-ic v2-ic-sm" />,
      separatorBefore: true,
      onSelect: onOpenDetails,
    });
  }
  return (
    <Menu
      open={open}
      anchor={anchor}
      items={items}
      label={`Move ${v2TaskCode(task)}`}
      heading="Move to lane"
      onClose={onClose}
    />
  );
}
