import React from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "../../primitives";
import type { V2Task } from "./types";
import { v2CountDescendants, v2StatusClass, v2TaskCode } from "./utils";

export interface V2CardSubtasksProps {
  task: V2Task;
  /** Direct children of `task` (sorted by the controller). */
  children: readonly V2Task[];
  /** Parent → direct-children map used to recurse into grandchildren. */
  childrenByParent?: ReadonlyMap<string, V2Task[]>;
  /** Per-node collapse state (same persisted board-scoped set as the card). */
  collapsedSubtasks?: ReadonlySet<string>;
  expanded: boolean;
  onToggle: (taskId: string) => void;
  onOpenChild: (childId: string) => void;
  /** Opens the unlink confirmation for a child row (host owns the confirm). */
  onRequestUnlinkChild?: (childId: string) => void;
}

interface SubtaskRowProps {
  parent: V2Task;
  child: V2Task;
  depth: number;
  childrenByParent?: ReadonlyMap<string, V2Task[]>;
  collapsedSubtasks?: ReadonlySet<string>;
  onToggleSubtasks?: (taskId: string) => void;
  onOpenChild: (childId: string) => void;
  onRequestUnlinkChild?: (childId: string) => void;
}

function SubtaskRow({
  parent,
  child,
  depth,
  childrenByParent,
  collapsedSubtasks,
  onToggleSubtasks,
  onOpenChild,
  onRequestUnlinkChild,
}: SubtaskRowProps) {
  const code = v2TaskCode(child);
  const isDone = child.status === "done";
  const nested = childrenByParent?.get(child.id) ?? [];
  const collapsed = collapsedSubtasks?.has(child.id) ?? false;
  return (
    <>
      <div
        className={cn(
          "v2-card-subtask-row",
          v2StatusClass(child.status),
          isDone && "is-done",
        )}
        data-depth={depth}
        style={depth > 1 ? { paddingLeft: (depth - 1) * 12 } : undefined}
      >
        {nested.length > 0 && onToggleSubtasks ? (
          <button
            type="button"
            className="v2-cs-toggle"
            data-role="v2-subtask-toggle"
            aria-expanded={!collapsed}
            aria-label={`${collapsed ? "Expand" : "Collapse"} children of ${child.title}`}
            title={collapsed ? "Expand subtree" : "Collapse subtree"}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSubtasks(child.id);
            }}
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "v2-ic v2-ic-xs v2-cs-chev",
                collapsed && "is-collapsed",
              )}
            />
          </button>
        ) : nested.length > 0 || depth > 1 ? (
          <span className="v2-cs-toggle-spacer" aria-hidden="true" />
        ) : null}
        <button
          type="button"
          className="v2-card-subtask"
          title={`${code} · ${child.title}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChild(child.id);
          }}
        >
          <span aria-hidden="true" className="v2-st-dot" />
          <span className="v2-task-code">{code}</span>
          <span className="v2-cs-title">{child.title}</span>
          {isDone ? (
            <span className="v2-cs-check">
              <Check aria-hidden="true" className="v2-ic v2-ic-xs" />
            </span>
          ) : null}
        </button>
        {onRequestUnlinkChild ? (
          <button
            type="button"
            className="v2-cs-unlink"
            aria-label={`Unlink subtask ${code} from ${parent.title}`}
            title="Unlink from parent"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onRequestUnlinkChild(child.id);
            }}
          >
            <X aria-hidden="true" className="v2-ic v2-ic-xs" />
          </button>
        ) : null}
      </div>
      {nested.length > 0 && !collapsed
        ? nested.map((grandchild) => (
            <SubtaskRow
              key={grandchild.id}
              parent={child}
              child={grandchild}
              depth={depth + 1}
              childrenByParent={childrenByParent}
              collapsedSubtasks={collapsedSubtasks}
              onToggleSubtasks={onToggleSubtasks}
              onOpenChild={onOpenChild}
              onRequestUnlinkChild={onRequestUnlinkChild}
            />
          ))
        : null}
    </>
  );
}

export function V2CardSubtasks({
  task,
  children,
  childrenByParent,
  collapsedSubtasks,
  expanded,
  onToggle,
  onOpenChild,
  onRequestUnlinkChild,
}: V2CardSubtasksProps) {
  if (children.length === 0) return null;
  const done = children.filter((child) => child.status === "done").length;
  const total = children.length;
  const descendantCount = childrenByParent
    ? v2CountDescendants(childrenByParent, task.id)
    : total;
  return (
    <div className="v2-card-subtasks" data-role="v2-card-subtasks">
      <button
        type="button"
        className="v2-card-subtasks-toggle"
        aria-expanded={expanded}
        title={`${total} direct · ${descendantCount} in tree`}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(task.id);
        }}
      >
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "v2-ic v2-ic-sm v2-cs-chev",
            !expanded && "is-collapsed",
          )}
        />
        <span>Subtasks</span>
        <span className="v2-cs-count">
          {done}/{total}
        </span>
      </button>
      {expanded
        ? children.map((child) => (
            <SubtaskRow
              key={child.id}
              parent={task}
              child={child}
              depth={1}
              childrenByParent={childrenByParent}
              collapsedSubtasks={collapsedSubtasks}
              onToggleSubtasks={onToggle}
              onOpenChild={onOpenChild}
              onRequestUnlinkChild={onRequestUnlinkChild}
            />
          ))
        : null}
    </div>
  );
}
