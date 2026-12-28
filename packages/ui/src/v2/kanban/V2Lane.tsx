import React, { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Plus } from "lucide-react";
import { cn } from "../../primitives";
import { EmptyState, Skeleton } from "../primitives";
import type { V2Tone } from "../primitives";
import { V2TaskCard } from "./V2TaskCard";
import type { TaskStatus, V2Task, V2User } from "./types";
import { v2FileCount, v2ProgressOf } from "./utils";

export interface V2LaneProps {
  lane: { id: TaskStatus; label: string; tone: V2Tone };
  tasks: readonly V2Task[];
  totalCount: number;
  filtersActive: boolean;
  users: readonly V2User[];
  selectedId: string | null;
  active: boolean;
  isDropTarget: boolean;
  dropBeforeId: string | null;
  nestTargetId: string | null;
  draggedId?: string | null;
  collapsedSubtasks: ReadonlySet<string>;
  childrenByParent: Map<string, V2Task[]>;
  loading?: boolean;
  slide?: "left" | "right" | null;
  onOpenTask: (taskId: string) => void;
  onOpenChild: (taskId: string) => void;
  onOpenActivity?: (taskId: string) => void;
  onRequestUnlinkChild?: (childId: string) => void;
  onToggleSubtasks: (taskId: string) => void;
  onOpenMenu: (taskId: string, anchor: HTMLElement) => void;
  onAddTask: (lane: TaskStatus) => void;
  onClearFilters: () => void;
  onGripPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  onCardPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  onKeyboardDrag: (taskId: string) => boolean | void;
}

export function V2Lane({
  lane,
  tasks,
  totalCount,
  filtersActive,
  users,
  selectedId,
  active,
  isDropTarget,
  dropBeforeId,
  nestTargetId,
  draggedId = null,
  collapsedSubtasks,
  childrenByParent,
  loading = false,
  slide = null,
  onOpenTask,
  onOpenChild,
  onOpenActivity,
  onRequestUnlinkChild,
  onToggleSubtasks,
  onOpenMenu,
  onAddTask,
  onClearFilters,
  onGripPointerDown,
  onCardPointerDown,
  onKeyboardDrag,
}: V2LaneProps) {
  const [pulse, setPulse] = useState(false);
  const prevCount = useRef(tasks.length);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (prevCount.current === tasks.length) return;
    prevCount.current = tasks.length;
    setPulse(true);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => {
      pulseTimer.current = null;
      setPulse(false);
    }, 360);
  }, [tasks.length]);

  useEffect(() => {
    return () => {
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
    };
  }, []);

  const countText = loading
    ? "—"
    : filtersActive
      ? String(tasks.length)
      : String(totalCount);
  const showIndicator = isDropTarget && !nestTargetId;

  return (
    <section
      className={cn(
        "v2-lane",
        `v2-st-${lane.tone}`,
        active && "is-active",
        isDropTarget && "is-target",
        active && slide === "left" && "is-slide-left",
        active && slide === "right" && "is-slide-right",
      )}
      data-v2-lane={lane.id}
      aria-label={lane.label}
    >
      <div className="v2-lane-head">
        <span aria-hidden="true" className="v2-lane-dot" />
        <h2 className="v2-lane-name">{lane.label}</h2>
        <span
          className={cn("v2-lane-count", pulse && "pulse")}
          title={`${tasks.length} visible · ${totalCount} total`}
        >
          {countText}
        </span>
        {lane.id === "in-progress" && tasks.length > 0 ? (
          <span className="v2-wip-tag" title="Work in progress">
            WIP {tasks.length}
          </span>
        ) : null}
        <button
          type="button"
          className="v2-lane-add"
          aria-label={`Add task to ${lane.label}`}
          title="Add task"
          onClick={() => onAddTask(lane.id)}
        >
          <Plus aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
      </div>
      <div
        className="v2-lane-list"
        role="list"
        data-v2-lane-list={lane.id}
        aria-label={`${lane.label} tasks`}
      >
        {loading ? (
          <>
            <Skeleton height={68} />
            <Skeleton height={58} />
            <Skeleton height={64} />
          </>
        ) : (
          <>
            {tasks.map((task) => {
              const children = childrenByParent.get(task.id) ?? [];
              return (
                <React.Fragment key={task.id}>
                  {showIndicator && dropBeforeId === task.id ? (
                    <div
                      className="v2-drop-indicator"
                      aria-hidden="true"
                      data-role="v2-drop-indicator"
                    />
                  ) : null}
                  <V2TaskCard
                    task={task}
                    users={users}
                    childTasks={children}
                    progress={v2ProgressOf(task, children)}
                    fileCount={v2FileCount(task)}
                    selected={selectedId === task.id}
                    source={draggedId === task.id}
                    subtasksExpanded={!collapsedSubtasks.has(task.id)}
                    nestTarget={nestTargetId === task.id}
                    nestLabel={
                      nestTargetId === task.id
                        ? `Make subtask of “${task.title}”`
                        : undefined
                    }
                    onOpen={onOpenTask}
                    onOpenChild={onOpenChild}
                    onOpenActivity={onOpenActivity}
                    onRequestUnlinkChild={onRequestUnlinkChild}
                    onToggleSubtasks={onToggleSubtasks}
                    onOpenMenu={onOpenMenu}
                    onGripPointerDown={onGripPointerDown}
                    onCardPointerDown={onCardPointerDown}
                    onKeyboardDrag={onKeyboardDrag}
                  />
                </React.Fragment>
              );
            })}
            {tasks.length === 0 ? (
              <div role="listitem">
                {filtersActive ? (
                  <EmptyState
                    title="No matching tasks"
                    description="Try another filter or search."
                    action={{ label: "Clear filters", onClick: onClearFilters }}
                  />
                ) : (
                  <EmptyState
                    title={`No tasks in ${lane.label}`}
                    description="Drop a task here or add one."
                    action={{
                      label: (
                        <>
                          <Plus aria-hidden="true" className="v2-ic v2-ic-sm" />
                          Add task
                        </>
                      ),
                      onClick: () => onAddTask(lane.id),
                    }}
                  />
                )}
              </div>
            ) : null}
            {showIndicator && dropBeforeId === null ? (
              <div
                className="v2-drop-indicator"
                aria-hidden="true"
                data-role="v2-drop-indicator"
              />
            ) : null}
          </>
        )}
      </div>
      {lane.id !== "done" ? (
        <div className="v2-lane-foot">
          <button
            type="button"
            className="v2-lane-add-btn"
            onClick={() => onAddTask(lane.id)}
          >
            <Plus aria-hidden="true" className="v2-ic v2-ic-sm" />
            Add task
          </button>
        </div>
      ) : null}
    </section>
  );
}
