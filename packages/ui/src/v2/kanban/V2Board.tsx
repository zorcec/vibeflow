import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { V2DragState } from "./useV2Drag";
import type { V2FlipRequest } from "./useV2Kanban";
import { V2Lane } from "./V2Lane";
import type { V2Tone } from "../primitives";
import type { TaskStatus, V2Task, V2User } from "./types";
import { V2_LANES, v2StatusTone } from "./utils";

export interface V2BoardProps {
  laneTasks: Record<TaskStatus, V2Task[]>;
  laneTotals: Record<TaskStatus, number>;
  filtersActive: boolean;
  users: readonly V2User[];
  selectedId: string | null;
  activeLane: TaskStatus;
  drag: V2DragState | null;
  collapsedSubtasks: ReadonlySet<string>;
  childrenByParent: Map<string, V2Task[]>;
  loading?: boolean;
  boardScrollRef: RefObject<HTMLDivElement | null>;
  onActiveLaneChange: (lane: TaskStatus) => void;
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
  /** Panel open blocks the mobile lane swipe. */
  panelOpen?: boolean;
  /** FLIP settle request from the controller after a drop. */
  flipRequest?: V2FlipRequest | null;
  /** Lanes to render (Settings > Board visible columns); defaults to all 5. */
  lanes?: ReadonlyArray<{ id: TaskStatus; label: string; tone: V2Tone }>;
}

/**
 * V2Board — lanes inside one horizontal scroller; mobile shows one lane at a
 * time and supports horizontal swipe between lanes.
 */
export function V2Board({
  laneTasks,
  laneTotals,
  filtersActive,
  users,
  selectedId,
  activeLane,
  drag,
  collapsedSubtasks,
  childrenByParent,
  loading = false,
  boardScrollRef,
  onActiveLaneChange,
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
  panelOpen = false,
  flipRequest = null,
  lanes = V2_LANES,
}: V2BoardProps) {
  const [slideDir, setSlideDir] = useState<"left" | "right" | null>(null);
  const slideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeLaneRef = useRef(activeLane);
  activeLaneRef.current = activeLane;
  const blockedRef = useRef({ panelOpen, dragging: Boolean(drag) });
  blockedRef.current = { panelOpen, dragging: Boolean(drag) };

  useEffect(() => {
    return () => {
      if (slideTimer.current) clearTimeout(slideTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!flipRequest) return;
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const scroller = boardScrollRef.current;
    if (!scroller) return;
    const escaped = flipRequest.taskId.replace(/"/g, '\\"');
    const card = scroller.querySelector<HTMLElement>(
      `[data-v2-card-id="${escaped}"]`,
    );
    if (!card || typeof card.animate !== "function") return;
    const to = card.getBoundingClientRect();
    const from = flipRequest.rect;
    if (to.width === 0 || to.height === 0) return;
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = from.width > 0 ? from.width / to.width : 1;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01) return;
    card.classList.add("flip");
    const animation = card.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx})` },
        { transform: "none" },
      ],
      { duration: 280, easing: "cubic-bezier(0.22, 0.9, 0.3, 1)" },
    );
    animation.addEventListener("finish", () => card.classList.remove("flip"));
    return () => {
      animation.cancel();
      card.classList.remove("flip");
    };
  }, [flipRequest, boardScrollRef]);

  useEffect(() => {
    const scroller = boardScrollRef.current;
    if (!scroller) return;
    let swipe: { x: number; y: number; time: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      if (blockedRef.current.panelOpen || blockedRef.current.dragging) {
        swipe = null;
        return;
      }
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      swipe = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (!swipe || blockedRef.current.panelOpen || blockedRef.current.dragging) {
        swipe = null;
        return;
      }
      const touch = event.changedTouches[0];
      const dx = touch.clientX - swipe.x;
      const dy = touch.clientY - swipe.y;
      const dt = Date.now() - swipe.time;
      swipe = null;
      // Swipe thresholds mirror the approved mobile prototype (useV2Drag header).
      if (
        Math.abs(dx) > 64 &&
        Math.abs(dx) > Math.abs(dy) * 1.6 &&
        dt < 600
      ) {
        const index = V2_LANES.findIndex((lane) => lane.id === activeLaneRef.current);
        const nextIndex = Math.max(
          0,
          Math.min(V2_LANES.length - 1, index + (dx < 0 ? 1 : -1)),
        );
        const nextLane = V2_LANES[nextIndex];
        if (nextLane && nextLane.id !== activeLaneRef.current) {
          setSlideDir(dx < 0 ? "left" : "right");
          if (slideTimer.current) clearTimeout(slideTimer.current);
          slideTimer.current = setTimeout(() => {
            slideTimer.current = null;
            setSlideDir(null);
          }, 220);
          onActiveLaneChange(nextLane.id);
        }
      }
    };
    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchend", onTouchEnd);
    };
  }, [boardScrollRef, onActiveLaneChange]);

  const target = drag?.target ?? null;
  const nestTargetId = target?.nestTargetId ?? null;
  const draggedId = drag?.taskId ?? null;

  return (
    <div className="v2-board-scroll" ref={boardScrollRef}>
      <div className="v2-lanes">
        {lanes.map((lane) => {
          const tasks = laneTasks[lane.id] ?? [];
          const isDropTarget = Boolean(
            target &&
              target.status === lane.id &&
              !target.overTabs &&
              !target.nestTargetId,
          );
          const laneNestTarget = nestTargetId
            ? tasks.some((task) => task.id === nestTargetId)
              ? nestTargetId
              : null
            : null;
          return (
            <V2Lane
              key={lane.id}
              lane={{
                id: lane.id,
                label: lane.label,
                tone: v2StatusTone(lane.id),
              }}
              tasks={tasks}
              totalCount={laneTotals[lane.id] ?? 0}
              filtersActive={filtersActive}
              users={users}
              selectedId={selectedId}
              active={activeLane === lane.id}
              isDropTarget={isDropTarget}
              dropBeforeId={isDropTarget ? target?.beforeId ?? null : null}
              nestTargetId={laneNestTarget}
              draggedId={draggedId}
              collapsedSubtasks={collapsedSubtasks}
              childrenByParent={childrenByParent}
              loading={loading}
              slide={activeLane === lane.id ? slideDir : null}
              onOpenTask={onOpenTask}
              onOpenChild={onOpenChild}
              onOpenActivity={onOpenActivity}
              onRequestUnlinkChild={onRequestUnlinkChild}
              onToggleSubtasks={onToggleSubtasks}
              onOpenMenu={onOpenMenu}
              onAddTask={onAddTask}
              onClearFilters={onClearFilters}
              onGripPointerDown={onGripPointerDown}
              onCardPointerDown={onCardPointerDown}
              onKeyboardDrag={onKeyboardDrag}
            />
          );
        })}
      </div>
    </div>
  );
}
