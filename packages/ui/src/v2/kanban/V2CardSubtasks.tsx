import React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../primitives";
import type { V2Task } from "./types";
import { v2StatusClass, v2TaskCode } from "./utils";

export interface V2CardSubtasksProps {
  task: V2Task;
  children: readonly V2Task[];
  expanded: boolean;
  onToggle: (taskId: string) => void;
  onOpenChild: (childId: string) => void;
}

export function V2CardSubtasks({
  task,
  children,
  expanded,
  onToggle,
  onOpenChild,
}: V2CardSubtasksProps) {
  if (children.length === 0) return null;
  const done = children.filter((child) => child.status === "done").length;
  const total = children.length;
  return (
    <div className="v2-card-subtasks" data-role="v2-card-subtasks">
      <button
        type="button"
        className="v2-card-subtasks-toggle"
        aria-expanded={expanded}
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
        ? children.map((child) => {
            const code = v2TaskCode(child);
            const isDone = child.status === "done";
            return (
              <button
                key={child.id}
                type="button"
                className={cn(
                  "v2-card-subtask",
                  v2StatusClass(child.status),
                  isDone && "is-done",
                )}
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
            );
          })
        : null}
    </div>
  );
}
