import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";
import { V2Board } from "./V2Board";
import { V2DetailPanel } from "./V2DetailPanel";
import { V2FilterBar } from "./V2FilterBar";
import { V2Header } from "./V2Header";
import { V2LanePager } from "./V2LanePager";
import { V2MoveMenu } from "./V2MoveMenu";
import { V2Toast } from "./V2Toast";
import { useV2Drag } from "./useV2Drag";
import { useV2Kanban } from "./useV2Kanban";
import type {
  Comment,
  FileEntry,
  TaskStatus,
  V2ActionEvent,
  V2KanbanHandlers,
  V2PanelMode,
  V2Task,
  V2Theme,
  V2User,
} from "./types";
import { V2_LANES } from "./utils";

export interface V2KanbanAppProps {
  boardName?: string;
  tasks: readonly V2Task[];
  users: readonly V2User[];
  comments?: Record<string, Comment[]>;
  files?: Record<string, FileEntry[]>;
  currentUserId?: string;
  live?: boolean;
  initialTheme?: V2Theme;
  initialSelectedTaskId?: string | null;
  initialPanelMode?: V2PanelMode;
  initialCreateLane?: TaskStatus;
  initialActiveLane?: TaskStatus;
  initialCollapsedSubtasks?: readonly string[];
  handlers?: V2KanbanHandlers;
  onAction?: (event: V2ActionEvent) => void;
  onThemeChange?: (theme: V2Theme) => void;
  onSettings?: () => void;
  extraHeaderActions?: ReactNode;
  loading?: boolean;
  className?: string;
}

interface CardMenuState {
  taskId: string;
  anchor: HTMLElement;
}

export function V2KanbanApp({
  boardName = "Checkout flow",
  tasks,
  users,
  comments,
  files,
  currentUserId,
  live = false,
  initialTheme = "light",
  initialSelectedTaskId = null,
  initialPanelMode,
  initialCreateLane = "todo",
  initialActiveLane = "in-progress",
  initialCollapsedSubtasks,
  handlers,
  onAction,
  onThemeChange,
  onSettings,
  extraHeaderActions,
  loading = false,
  className,
}: V2KanbanAppProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const laneTabsRef = useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<CardMenuState | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;

  const taskList = useMemo(() => [...tasks], [tasks]);
  const controller = useV2Kanban({
    tasks: taskList,
    users,
    comments,
    files,
    currentUserId,
    handlers,
    onAction,
    onThemeChange,
    initialSelectedTaskId,
    initialPanelMode,
    initialCreateLane,
    initialActiveLane,
    initialCollapsedSubtasks,
    initialTheme,
    rootRef,
  });
  const controllerRef = useRef(controller);
  controllerRef.current = controller;

  const getActiveLane = useCallback(
    () => controllerRef.current.activeLane,
    [],
  );
  const canNest = useCallback(
    (draggedId: string, targetId: string) =>
      controllerRef.current.canNest(draggedId, targetId),
    [],
  );
  const handleDragMove = useCallback(
    (
      taskId: string,
      to: TaskStatus,
      beforeId: string | null,
      meta: { ghostRect?: DOMRect },
    ) => {
      controllerRef.current.moveTask(taskId, to, beforeId, {
        ghostRect: meta.ghostRect,
      });
    },
    [],
  );
  const handleDragNest = useCallback((taskId: string, parentId: string) => {
    controllerRef.current.nestTask(taskId, parentId);
  }, []);
  const handleAnnounce = useCallback((message: string) => {
    controllerRef.current.announce(message);
  }, []);

  const dragApi = useV2Drag({
    appRef: rootRef,
    boardScrollRef,
    laneTabsRef,
    getActiveLane,
    setActiveLane: controller.setActiveLane,
    canNest,
    onMove: handleDragMove,
    onNest: handleDragNest,
    onAnnounce: handleAnnounce,
  });
  const dragRef = useRef(dragApi);
  dragRef.current = dragApi;

  useEffect(() => {
    if (dragApi.drag) setMenu(null);
  }, [dragApi.drag]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (menuOpenRef.current) {
        setMenu(null);
        return;
      }
      if (dragRef.current.drag) return;
      if (controllerRef.current.panelMode !== "closed") {
        event.preventDefault();
        controllerRef.current.closePanel();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenTask = useCallback((taskId: string) => {
    if (dragRef.current.wasJustDragging()) return;
    controllerRef.current.selectTask(taskId);
  }, []);

  const handleOpenMenu = useCallback((taskId: string, anchor: HTMLElement) => {
    if (dragRef.current.wasJustDragging()) return;
    setMenu((prev) =>
      prev && prev.taskId === taskId && prev.anchor === anchor
        ? null
        : { taskId, anchor },
    );
  }, []);

  const handleMenuMove = useCallback((taskId: string, status: TaskStatus) => {
    controllerRef.current.moveTask(taskId, status, null);
    setMenu(null);
    if (
      typeof window !== "undefined" &&
      !window.matchMedia("(max-width: 767px)").matches
    ) {
      requestAnimationFrame(() => {
        const escaped = taskId.replace(/"/g, '\\"');
        rootRef.current
          ?.querySelector<HTMLElement>(`[data-v2-card-id="${escaped}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  }, []);

  const menuTask = menu
    ? controller.tasks.find((task) => task.id === menu.taskId) ?? null
    : null;

  const pagerCounts = useMemo(() => {
    const counts = {
      backlog: 0,
      todo: 0,
      "in-progress": 0,
      review: 0,
      done: 0,
    } as Record<TaskStatus, number>;
    for (const lane of V2_LANES) {
      counts[lane.id] = controller.filtersActive
        ? controller.laneTasks[lane.id]?.length ?? 0
        : controller.laneTotals[lane.id] ?? 0;
    }
    return counts;
  }, [controller.filtersActive, controller.laneTasks, controller.laneTotals]);

  const dropLane = dragApi.drag?.target?.status ?? null;
  const selectedComments = controller.selectedId
    ? controller.commentsFor(controller.selectedId)
    : [];
  const selectedFiles = controller.selectedId
    ? controller.filesFor(controller.selectedId)
    : [];

  return (
    <div
      ref={rootRef}
      className={cn("vf2 v2-app", dragApi.drag && "is-dragging", className)}
      data-vf2-theme={controller.theme}
    >
      <V2Header
        boardName={boardName}
        live={live}
        query={controller.query}
        onQueryChange={controller.setQuery}
        onClearSearch={() => controller.setQuery("")}
        users={controller.users}
        currentUserId={controller.currentUserId}
        theme={controller.theme}
        onToggleTheme={controller.toggleTheme}
        onNewTask={() => controller.openCreatePanel("todo")}
        onSettings={onSettings}
        extraActions={extraHeaderActions}
      />
      <V2FilterBar
        filter={controller.filter}
        onFilterChange={controller.setFilter}
        filtersActive={controller.filtersActive}
        resultCountText={controller.resultCountText}
        onClear={controller.clearFilters}
      />
      <V2LanePager
        activeLane={controller.activeLane}
        counts={pagerCounts}
        onSelect={controller.setActiveLane}
        dropLane={dropLane}
        laneTabsRef={laneTabsRef}
      />
      <main className="v2-workspace">
        <V2Board
          laneTasks={controller.laneTasks}
          laneTotals={controller.laneTotals}
          filtersActive={controller.filtersActive}
          users={controller.users}
          selectedId={controller.selectedId}
          activeLane={controller.activeLane}
          drag={dragApi.drag}
          collapsedSubtasks={controller.collapsedSubtasks}
          childrenByParent={controller.childrenByParent}
          loading={loading}
          boardScrollRef={boardScrollRef}
          onActiveLaneChange={controller.setActiveLane}
          onOpenTask={handleOpenTask}
          onOpenChild={controller.selectTask}
          onToggleSubtasks={controller.toggleSubtasks}
          onOpenMenu={handleOpenMenu}
          onAddTask={(lane) => controller.openCreatePanel(lane)}
          onClearFilters={controller.clearFilters}
          onGripPointerDown={dragApi.startGripPointerDown}
          onCardPointerDown={dragApi.startCardPointerDown}
          onKeyboardDrag={dragApi.startKeyboardDrag}
          panelOpen={controller.panelOpen}
          flipRequest={controller.flipRequest}
        />
        <V2DetailPanel
          mode={controller.panelMode}
          task={controller.selectedTask}
          allTasks={controller.tasks}
          users={controller.users}
          currentUserId={controller.currentUserId}
          draft={controller.draft}
          formError={controller.formError}
          savedTick={controller.savedTick}
          comments={selectedComments}
          files={selectedFiles}
          onClose={controller.closePanel}
          onEdit={() => controller.openEditPanel()}
          onCancelForm={controller.cancelForm}
          onDraftChange={controller.setDraft}
          onSubmitForm={controller.submitForm}
          onPatch={(patch, fields) => {
            if (controller.selectedId) {
              controller.updateTask(controller.selectedId, patch, fields);
            }
          }}
          onParentChange={controller.reparentTask}
          onOpenTask={controller.selectTask}
          onMoveTask={(taskId, status) =>
            controller.moveTask(taskId, status, null)
          }
          onAddSubtask={controller.addSubtask}
          onChangeChildStatus={(childId, status) =>
            controller.updateTask(childId, { status }, ["status"])
          }
          onUnlinkChild={controller.unlinkSubtask}
          onAddComment={controller.addComment}
          onDeleteComment={controller.deleteComment}
          onUploadFiles={controller.uploadFiles}
          onDeleteFile={controller.deleteFile}
        />
      </main>
      <V2MoveMenu
        open={Boolean(menu && menuTask)}
        anchor={menu?.anchor ?? null}
        task={menuTask}
        onClose={() => setMenu(null)}
        onMove={(status) => {
          if (menuTask) handleMenuMove(menuTask.id, status);
        }}
        onOpenDetails={() => {
          if (menuTask) handleOpenTask(menuTask.id);
          setMenu(null);
        }}
      />
      <V2Toast toast={controller.toast} onDismiss={controller.dismissToast} />
      <div className="v2-sr-only" aria-live="polite" aria-atomic="true">
        {controller.announcement}
      </div>
    </div>
  );
}
