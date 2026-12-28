import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { TaskStatus } from "./types";
import { V2_LANES, v2StatusLabel } from "./utils";

/*
 * Pointer/keyboard drag thresholds come from the approved C′ prototype
 * (owner-approved direction, 2026-12-28): 26% / 74% card split separates
 * reorder edges from the centre nest zone, 44px / 40px edge bands drive
 * auto-scroll, 5px mouse / 6px touch slop separates click from drag, and the
 * mobile swipe uses 64px travel with 1.6x horizontal dominance.
 */
export interface V2DragTarget {
  status: TaskStatus | null;
  beforeId: string | null;
  nestTargetId: string | null;
  overTabs: boolean;
}

export interface V2DragState {
  mode: "pointer" | "keyboard";
  taskId: string;
  target: V2DragTarget;
}

export interface UseV2DragOptions {
  appRef: RefObject<HTMLElement | null>;
  boardScrollRef: RefObject<HTMLDivElement | null>;
  laneTabsRef: RefObject<HTMLDivElement | null>;
  getActiveLane: () => TaskStatus;
  setActiveLane: (lane: TaskStatus) => void;
  canNest: (draggedId: string, targetId: string) => boolean;
  onMove: (
    taskId: string,
    to: TaskStatus,
    beforeId: string | null,
    meta: { ghostRect?: DOMRect },
  ) => void;
  onNest: (taskId: string, targetId: string) => void;
  onAnnounce: (message: string) => void;
}

export interface V2DragApi {
  drag: V2DragState | null;
  startGripPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  startCardPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  startKeyboardDrag: (taskId: string) => boolean;
  wasJustDragging: () => boolean;
}

interface PointerInternal {
  mode: "pointer";
  taskId: string;
  card: HTMLElement;
  ghost: HTMLElement;
  origLeft: number;
  origTop: number;
  grabDx: number;
  grabDy: number;
  pointerId: number;
  pointerX: number;
  pointerY: number;
  lastX: number;
  lastY: number;
  target: V2DragTarget | null;
  raf: number;
}

interface KeyboardInternal {
  mode: "keyboard";
  taskId: string;
  card: HTMLElement;
  targetStatus: TaskStatus;
  kIndex: number;
  beforeId: string | null;
}

type InternalDrag = PointerInternal | KeyboardInternal;

interface PendingCardDrag {
  taskId: string;
  x: number;
  y: number;
  pointerId: number;
}

interface PendingTouchDrag {
  taskId: string;
  x: number;
  y: number;
  pointerId: number;
}

function escapeId(id: string): string {
  return id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isMobileViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 767px)").matches
  );
}

export function useV2Drag(options: UseV2DragOptions): V2DragApi {
  const {
    appRef,
    boardScrollRef,
    laneTabsRef,
    getActiveLane,
    setActiveLane,
    canNest,
  } = options;

  const internalRef = useRef<InternalDrag | null>(null);
  const pendingCardRef = useRef<PendingCardDrag | null>(null);
  const pendingTouchRef = useRef<PendingTouchDrag | null>(null);
  const justDraggedUntil = useRef(0);
  const [drag, setDrag] = useState<V2DragState | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const announce = useCallback((message: string) => {
    optionsRef.current.onAnnounce(message);
  }, []);

  const cardElements = useCallback(
    (status: TaskStatus | null, excludeId?: string): HTMLElement[] => {
      const root = appRef.current;
      if (!root) return [];
      const scope = status
        ? root.querySelector(`[data-v2-lane-list="${status}"]`)
        : root;
      if (!scope) return [];
      return Array.from(
        scope.querySelectorAll<HTMLElement>("[data-v2-card-id]"),
      ).filter((element) => {
        if (excludeId && element.getAttribute("data-v2-card-id") === excludeId) {
          return false;
        }
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
    },
    [appRef],
  );

  const computeBeforeId = useCallback(
    (status: TaskStatus, y: number, draggedId: string): string | null => {
      for (const card of cardElements(status, draggedId)) {
        const rect = card.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          return card.getAttribute("data-v2-card-id");
        }
      }
      return null;
    },
    [cardElements],
  );

  const nextCardIdInLane = useCallback(
    (cardId: string, status: TaskStatus, draggedId: string): string | null => {
      const cards = cardElements(status, draggedId);
      const index = cards.findIndex(
        (card) => card.getAttribute("data-v2-card-id") === cardId,
      );
      if (index < 0) return null;
      return cards[index + 1]?.getAttribute("data-v2-card-id") ?? null;
    },
    [cardElements],
  );

  const findCardAt = useCallback(
    (
      x: number,
      y: number,
      draggedId: string,
    ): { id: string; zone: "top" | "center" | "bottom"; status: TaskStatus } | null => {
      const root = appRef.current;
      if (!root) return null;
      const cards = Array.from(
        root.querySelectorAll<HTMLElement>(
          "[data-v2-lane-list] [data-v2-card-id]",
        ),
      );
      for (const card of cards) {
        const id = card.getAttribute("data-v2-card-id");
        if (!id || id === draggedId) continue;
        const rect = card.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
          continue;
        }
        const lane = card.closest("[data-v2-lane]");
        const status = lane?.getAttribute("data-v2-lane") as TaskStatus | null;
        if (!status) continue;
        const ratio = (y - rect.top) / rect.height;
        const zone = ratio < 0.26 ? "top" : ratio > 0.74 ? "bottom" : "center";
        return { id, zone, status };
      }
      return null;
    },
    [appRef],
  );

  const findNearestLane = useCallback(
    (x: number, y: number): TaskStatus | null => {
      const root = appRef.current;
      if (!root) return null;
      let best: TaskStatus | null = null;
      let bestDistance = Infinity;
      for (const lane of Array.from(
        root.querySelectorAll<HTMLElement>("[data-v2-lane]"),
      )) {
        const rect = lane.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (y < rect.top || y > rect.bottom) continue;
        let distance = 0;
        if (x < rect.left) distance = rect.left - x;
        else if (x > rect.right) distance = x - rect.right;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = lane.getAttribute("data-v2-lane") as TaskStatus | null;
        }
      }
      return bestDistance <= 24 ? best : null;
    },
    [appRef],
  );

  const updatePointerTarget = useCallback(
    (x: number, y: number) => {
      const internal = internalRef.current;
      if (!internal || internal.mode !== "pointer") return;
      const draggedId = internal.taskId;
      let target: V2DragTarget | null = null;

      if (isMobileViewport()) {
        const tabsEl = laneTabsRef.current;
        const tabsRect = tabsEl?.getBoundingClientRect();
        if (tabsEl && tabsRect && y <= tabsRect.bottom + 12) {
          const tabs = Array.from(
            tabsEl.querySelectorAll<HTMLElement>("[data-v2-lane-tab]"),
          );
          let bestTab: HTMLElement | null = null;
          let bestDist = Infinity;
          for (const tab of tabs) {
            const rect = tab.getBoundingClientRect();
            if (x >= rect.left - 6 && x <= rect.right + 6) {
              bestTab = tab;
              break;
            }
            const center = rect.left + rect.width / 2;
            const dist = Math.abs(x - center);
            if (dist < bestDist) {
              bestDist = dist;
              bestTab = tab;
            }
          }
          if (bestTab) {
            target = {
              status: bestTab.getAttribute("data-v2-lane-tab") as TaskStatus,
              beforeId: null,
              nestTargetId: null,
              overTabs: true,
            };
          }
        }
        if (!target) {
          const active = getActiveLane();
          const hit = findCardAt(x, y, draggedId);
          if (hit && hit.status === active) {
            if (hit.zone === "center" && canNest(draggedId, hit.id)) {
              target = {
                status: hit.status,
                beforeId: null,
                nestTargetId: hit.id,
                overTabs: false,
              };
            } else if (hit.zone === "top") {
              target = {
                status: active,
                beforeId: hit.id,
                nestTargetId: null,
                overTabs: false,
              };
            } else if (hit.zone === "bottom") {
              target = {
                status: active,
                beforeId: nextCardIdInLane(hit.id, active, draggedId),
                nestTargetId: null,
                overTabs: false,
              };
            } else {
              target = {
                status: active,
                beforeId: computeBeforeId(active, y, draggedId),
                nestTargetId: null,
                overTabs: false,
              };
            }
          } else {
            target = {
              status: active,
              beforeId: computeBeforeId(active, y, draggedId),
              nestTargetId: null,
              overTabs: false,
            };
          }
        }
      } else {
        const scrollRect = boardScrollRef.current?.getBoundingClientRect();
        if (
          scrollRect &&
          (x < scrollRect.left - 6 || x > scrollRect.right + 6)
        ) {
          target = null;
        } else {
          const hit = findCardAt(x, y, draggedId);
          if (hit) {
            if (hit.zone === "center" && canNest(draggedId, hit.id)) {
              target = {
                status: hit.status,
                beforeId: null,
                nestTargetId: hit.id,
                overTabs: false,
              };
            } else if (hit.zone === "top") {
              target = {
                status: hit.status,
                beforeId: hit.id,
                nestTargetId: null,
                overTabs: false,
              };
            } else if (hit.zone === "bottom") {
              target = {
                status: hit.status,
                beforeId: nextCardIdInLane(hit.id, hit.status, draggedId),
                nestTargetId: null,
                overTabs: false,
              };
            } else {
              target = {
                status: hit.status,
                beforeId: computeBeforeId(hit.status, y, draggedId),
                nestTargetId: null,
                overTabs: false,
              };
            }
          } else {
            const status =
              findNearestLane(x, y) ?? internal.target?.status ?? null;
            if (status) {
              target = {
                status,
                beforeId: computeBeforeId(status, y, draggedId),
                nestTargetId: null,
                overTabs: false,
              };
            }
          }
        }
      }

      const prev = internal.target;
      const changed =
        (prev?.status ?? null) !== (target?.status ?? null) ||
        (prev?.beforeId ?? null) !== (target?.beforeId ?? null) ||
        (prev?.nestTargetId ?? null) !== (target?.nestTargetId ?? null) ||
        (prev?.overTabs ?? false) !== (target?.overTabs ?? false);
      if (!changed) return;
      internal.target = target;
      setDrag({
        mode: "pointer",
        taskId: draggedId,
        target: target ?? {
          status: null,
          beforeId: null,
          nestTargetId: null,
          overTabs: false,
        },
      });
    },
    [
      boardScrollRef,
      canNest,
      computeBeforeId,
      findCardAt,
      findNearestLane,
      getActiveLane,
      laneTabsRef,
      nextCardIdInLane,
    ],
  );

  const autoScroll = useCallback(() => {
    const internal = internalRef.current;
    if (!internal || internal.mode !== "pointer") return;
    if (!isMobileViewport()) {
      const scroller = boardScrollRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        if (internal.pointerX < rect.left + 44) scroller.scrollLeft -= 10;
        else if (internal.pointerX > rect.right - 44) scroller.scrollLeft += 10;
      }
    }
    const status = internal.target?.status;
    if (!status) return;
    const list = appRef.current?.querySelector<HTMLElement>(
      `[data-v2-lane-list="${status}"]`,
    );
    if (!list) return;
    const rect = list.getBoundingClientRect();
    if (internal.pointerY < rect.top + 40) list.scrollTop -= 8;
    else if (internal.pointerY > rect.bottom - 40) list.scrollTop += 8;
  }, [appRef, boardScrollRef]);

  const positionGhost = useCallback(() => {
    const internal = internalRef.current;
    if (!internal || internal.mode !== "pointer") return;
    const x = internal.pointerX - internal.grabDx - internal.origLeft;
    const y = internal.pointerY - internal.grabDy - internal.origTop;
    internal.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(1.2deg) scale(1.025)`;
  }, []);

  const dragTick = useCallback(() => {
    const internal = internalRef.current;
    if (!internal || internal.mode !== "pointer") return;
    positionGhost();
    autoScroll();
    if (
      internal.pointerX !== internal.lastX ||
      internal.pointerY !== internal.lastY
    ) {
      internal.lastX = internal.pointerX;
      internal.lastY = internal.pointerY;
      updatePointerTarget(internal.pointerX, internal.pointerY);
    }
    internal.raf = requestAnimationFrame(dragTick);
  }, [autoScroll, positionGhost, updatePointerTarget]);

  const markJustDragged = useCallback(() => {
    justDraggedUntil.current = Date.now() + 80;
  }, []);

  const startPointerDrag = useCallback(
    (
      taskId: string,
      event: { clientX: number; clientY: number; pointerId?: number },
      startX: number,
      startY: number,
    ) => {
      if (internalRef.current) return;
      const root = appRef.current;
      if (!root) return;
      const card = root.querySelector<HTMLElement>(
        `[data-v2-card-id="${escapeId(taskId)}"]`,
      );
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const ghost = card.cloneNode(true) as HTMLElement;
      ghost.classList.add("v2-drag-ghost");
      ghost.classList.remove(
        "is-selected",
        "is-source",
        "flip",
        "is-nest-target",
      );
      ghost.removeAttribute("tabindex");
      ghost.removeAttribute("role");
      ghost.removeAttribute("data-v2-nest-label");
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      root.appendChild(ghost);
      markJustDragged();
      const internal: PointerInternal = {
        mode: "pointer",
        taskId,
        card,
        ghost,
        origLeft: rect.left,
        origTop: rect.top,
        grabDx: startX - rect.left,
        grabDy: startY - rect.top,
        pointerId: event.pointerId ?? 1,
        pointerX: event.clientX,
        pointerY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        target: null,
        raf: 0,
      };
      internalRef.current = internal;
      setDrag({
        mode: "pointer",
        taskId,
        target: {
          status: null,
          beforeId: null,
          nestTargetId: null,
          overTabs: false,
        },
      });
      positionGhost();
      updatePointerTarget(event.clientX, event.clientY);
      announce(
        `Picked up ${taskId}. ${
          isMobileViewport()
            ? "Move over a lane tab to change lane, over a card edge to reorder, or onto a card centre to make it a subtask. Release to drop."
            : "Drop on a card centre to make it a subtask, on a card edge to reorder, or in a lane to move it. Release to drop."
        }`,
      );
      internal.raf = requestAnimationFrame(dragTick);
    },
    [announce, appRef, dragTick, markJustDragged, positionGhost, updatePointerTarget],
  );

  const finishPointerDrag = useCallback(
    (cancel: boolean) => {
      const internal = internalRef.current;
      if (!internal || internal.mode !== "pointer") return;
      cancelAnimationFrame(internal.raf);
      internalRef.current = null;
      const { taskId, ghost, target } = internal;
      const ghostRect = ghost.getBoundingClientRect();
      ghost.remove();
      setDrag(null);
      markJustDragged();
      if (
        cancel ||
        !target ||
        (!target.status && !target.nestTargetId)
      ) {
        announce("Move cancelled");
        return;
      }
      if (target.nestTargetId) {
        optionsRef.current.onNest(taskId, target.nestTargetId);
      } else if (target.status) {
        optionsRef.current.onMove(taskId, target.status, target.beforeId, {
          ghostRect,
        });
      }
    },
    [announce, markJustDragged],
  );

  const applyKeyboardTarget = useCallback(
    (internal: KeyboardInternal) => {
      const cards = cardElements(internal.targetStatus, internal.taskId);
      internal.kIndex = Math.max(0, Math.min(internal.kIndex, cards.length));
      internal.beforeId =
        cards[internal.kIndex]?.getAttribute("data-v2-card-id") ?? null;
      if (isMobileViewport() && internal.targetStatus !== getActiveLane()) {
        setActiveLane(internal.targetStatus);
      }
      setDrag({
        mode: "keyboard",
        taskId: internal.taskId,
        target: {
          status: internal.targetStatus,
          beforeId: internal.beforeId,
          nestTargetId: null,
          overTabs: false,
        },
      });
      announce(
        `${v2StatusLabel(internal.targetStatus)} lane, position ${
          internal.kIndex + 1
        } of ${cards.length + 1}`,
      );
    },
    [announce, cardElements, getActiveLane, setActiveLane],
  );

  const startKeyboardDrag = useCallback(
    (taskId: string): boolean => {
      if (internalRef.current) return false;
      const root = appRef.current;
      if (!root) return false;
      const card = root.querySelector<HTMLElement>(
        `[data-v2-card-id="${escapeId(taskId)}"]`,
      );
      if (!card) return false;
      const lane = card.closest("[data-v2-lane]");
      const status = lane?.getAttribute("data-v2-lane") as TaskStatus | null;
      if (!status) return false;
      const allCards = cardElements(status);
      const selfIndex = allCards.findIndex(
        (el) => el.getAttribute("data-v2-card-id") === taskId,
      );
      const internal: KeyboardInternal = {
        mode: "keyboard",
        taskId,
        card,
        targetStatus: status,
        kIndex: Math.max(0, Math.min(selfIndex, allCards.length - 1)),
        beforeId: null,
      };
      internalRef.current = internal;
      const siblings = allCards.filter(
        (el) => el.getAttribute("data-v2-card-id") !== taskId,
      );
      internal.kIndex = Math.max(
        0,
        Math.min(
          selfIndex < 0 ? 0 : selfIndex,
          siblings.length,
        ),
      );
      applyKeyboardTarget(internal);
      announce(
        `${taskId} lifted. Left and right arrows change lane, up and down reorder, Enter drops, Escape cancels.`,
      );
      return true;
    },
    [announce, appRef, applyKeyboardTarget, cardElements],
  );

  const finishKeyboardDrag = useCallback(
    (cancel: boolean) => {
      const internal = internalRef.current;
      if (!internal || internal.mode !== "keyboard") return;
      internalRef.current = null;
      setDrag(null);
      const root = appRef.current;
      if (cancel) {
        announce("Move cancelled");
        internal.card.focus({ preventScroll: true });
        return;
      }
      optionsRef.current.onMove(
        internal.taskId,
        internal.targetStatus,
        internal.beforeId,
        {},
      );
      requestAnimationFrame(() => {
        const moved = root?.querySelector<HTMLElement>(
          `[data-v2-card-id="${escapeId(internal.taskId)}"]`,
        );
        moved?.focus({ preventScroll: true });
      });
    },
    [announce, appRef],
  );

  const startGripPointerDown = useCallback(
    (taskId: string, event: ReactPointerEvent) => {
      if (event.pointerType === "mouse") {
        event.preventDefault();
        event.stopPropagation();
        startPointerDrag(taskId, event, event.clientX, event.clientY);
      } else {
        event.preventDefault();
        event.stopPropagation();
        pendingTouchRef.current = {
          taskId,
          x: event.clientX,
          y: event.clientY,
          pointerId: event.pointerId,
        };
      }
    },
    [startPointerDrag],
  );

  const startCardPointerDown = useCallback(
    (taskId: string, event: ReactPointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, a, input, textarea, select")) return;
      pendingCardRef.current = {
        taskId,
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
      };
    },
    [],
  );

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const pendingCard = pendingCardRef.current;
      if (pendingCard && !internalRef.current) {
        if (
          Math.hypot(event.clientX - pendingCard.x, event.clientY - pendingCard.y) >
          5
        ) {
          pendingCardRef.current = null;
          startPointerDrag(
            pendingCard.taskId,
            event,
            pendingCard.x,
            pendingCard.y,
          );
        }
      }
      const pendingTouch = pendingTouchRef.current;
      if (pendingTouch && !internalRef.current) {
        const dx = event.clientX - pendingTouch.x;
        const dy = event.clientY - pendingTouch.y;
        if (Math.hypot(dx, dy) > 6) {
          pendingTouchRef.current = null;
          if (Math.abs(dx) <= Math.abs(dy)) {
            startPointerDrag(
              pendingTouch.taskId,
              event,
              pendingTouch.x,
              pendingTouch.y,
            );
          }
        }
      }
      const internal = internalRef.current;
      if (
        internal &&
        internal.mode === "pointer" &&
        event.pointerId === internal.pointerId
      ) {
        internal.pointerX = event.clientX;
        internal.pointerY = event.clientY;
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      pendingCardRef.current = null;
      pendingTouchRef.current = null;
      const internal = internalRef.current;
      if (
        internal &&
        internal.mode === "pointer" &&
        event.pointerId === internal.pointerId
      ) {
        finishPointerDrag(false);
      }
    };
    const onPointerCancel = (event: PointerEvent) => {
      pendingCardRef.current = null;
      pendingTouchRef.current = null;
      const internal = internalRef.current;
      if (
        internal &&
        internal.mode === "pointer" &&
        event.pointerId === internal.pointerId
      ) {
        finishPointerDrag(true);
      }
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
  }, [finishPointerDrag, startPointerDrag]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const internal = internalRef.current;
      if (!internal) return;
      if (internal.mode === "pointer") {
        if (event.key === "Escape") {
          event.preventDefault();
          finishPointerDrag(true);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        finishKeyboardDrag(true);
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        finishKeyboardDrag(false);
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        internal.kIndex += event.key === "ArrowUp" ? -1 : 1;
        applyKeyboardTarget(internal);
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const index = V2_LANES.findIndex(
          (lane) => lane.id === internal.targetStatus,
        );
        const nextIndex = Math.max(
          0,
          Math.min(
            V2_LANES.length - 1,
            index + (event.key === "ArrowLeft" ? -1 : 1),
          ),
        );
        const nextLane = V2_LANES[nextIndex];
        if (!nextLane) return;
        internal.targetStatus = nextLane.id;
        internal.kIndex = 0;
        applyKeyboardTarget(internal);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyKeyboardTarget, finishKeyboardDrag, finishPointerDrag]);

  useEffect(() => {
    return () => {
      const internal = internalRef.current;
      if (internal?.mode === "pointer") {
        cancelAnimationFrame(internal.raf);
        internal.ghost.remove();
      }
      internalRef.current = null;
    };
  }, []);

  return {
    drag,
    startGripPointerDown,
    startCardPointerDown,
    startKeyboardDrag,
    wasJustDragging: () => Date.now() < justDraggedUntil.current,
  };
}
