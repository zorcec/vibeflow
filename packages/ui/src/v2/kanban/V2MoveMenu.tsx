import React from "react";
import { Copy, Eye, Trash2 } from "lucide-react";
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
  /** Optional "Copy ID" action (card menu). */
  onCopyId?: () => void;
  /** Optional "Delete task" action (card menu). */
  onDelete?: () => void;
}

export function V2MoveMenu({
  open,
  anchor,
  task,
  onClose,
  onMove,
  onOpenDetails,
  onCopyId,
  onDelete,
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
  if (onCopyId) {
    items.push({
      id: "copy-id",
      label: "Copy task ID",
      icon: <Copy aria-hidden="true" className="v2-ic v2-ic-sm" />,
      separatorBefore: !onOpenDetails,
      onSelect: onCopyId,
    });
  }
  if (onDelete) {
    items.push({
      id: "delete-task",
      label: "Delete task",
      tone: "danger",
      icon: <Trash2 aria-hidden="true" className="v2-ic v2-ic-sm" />,
      onSelect: onDelete,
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
