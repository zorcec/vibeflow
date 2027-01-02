import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";
import { Button, Dialog } from "../primitives";
import { ConfirmModal } from "../../kanban/index";
import { DeleteConfirmDialog } from "../../kanban/index";
import { copyTextToClipboard } from "../../kanban/index";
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
  TaskType,
  V2ActionEvent,
  V2KanbanHandlers,
  V2PanelMode,
  V2PanelSection,
  V2StatusFilter,
  V2Task,
  V2TaskChange,
  V2Theme,
  V2User,
} from "./types";
import { V2_LANES, v2ParentId } from "./utils";

export interface V2KanbanAppProps {
  boardName?: string;
  boardIcon?: ReactNode;
  tasks: readonly V2Task[];
  users: readonly V2User[];
  comments?: Record<string, Comment[]>;
  files?: Record<string, FileEntry[]>;
  /** Per-task status/field change rows for the Activity feed. */
  changes?: Record<string, V2TaskChange[]>;
  commentsLoading?: boolean;
  commentsError?: string | null;
  filesLoading?: boolean;
  filesError?: string | null;
  currentUserId?: string;
  live?: boolean;
  initialTheme?: V2Theme;
  /** Controlled theme (settings modal / persisted preference). */
  theme?: V2Theme;
  defaultAssigneeId?: string;
  initialSelectedTaskId?: string | null;
  initialPanelMode?: V2PanelMode;
  initialCreateLane?: TaskStatus;
  initialActiveLane?: TaskStatus;
  initialCollapsedSubtasks?: readonly string[];
  initialStatusFilter?: V2StatusFilter;
  initialTypeFilter?: TaskType | null;
  initialAuthorFilter?: string | null;
  initialTagFilters?: readonly string[];
  initialSection?: V2PanelSection | null;
  /** Host-driven deep-link / back-forward navigation signal. */
  focusTask?: { taskId: string | null; section?: V2PanelSection; token: number };
  panelFullscreen?: boolean;
  onPanelFullscreenChange?: (fullscreen: boolean) => void;
  chatOpen?: boolean;
  /** Settings > Board visible columns; omitted = all lanes. */
  visibleCols?: readonly TaskStatus[];
  error?: string | null;
  onDismissError?: () => void;
  onRemoveTagFromAll?: (tag: string) => Promise<number>;
  handlers?: V2KanbanHandlers;
  onAction?: (event: V2ActionEvent) => void;
  onThemeChange?: (theme: V2Theme) => void;
  onSettings?: () => void;
  extraHeaderActions?: ReactNode;
  /** Rendered in the open task's panel header before Close (e.g. SendToAgentButton). */
  headerAction?: (task: V2Task) => ReactNode;
  loading?: boolean;
  className?: string;
}

interface CardMenuState {
  taskId: string;
  anchor: HTMLElement;
}

interface FocusSectionState {
  section: V2PanelSection;
  token: number;
}

export function V2KanbanApp({
  boardName = "Checkout flow",
  boardIcon,
  tasks,
  users,
  comments,
  files,
  changes,
  commentsLoading = false,
  commentsError = null,
  filesLoading = false,
  filesError = null,
  currentUserId,
  live = false,
  initialTheme = "light",
  theme: themeProp,
  defaultAssigneeId,
  initialSelectedTaskId = null,
  initialPanelMode,
  initialCreateLane = "todo",
  initialActiveLane = "in-progress",
  initialCollapsedSubtasks,
  initialStatusFilter = "all",
  initialTypeFilter = null,
  initialAuthorFilter = null,
  initialTagFilters,
  initialSection = null,
  focusTask,
  panelFullscreen,
  onPanelFullscreenChange,
  chatOpen = false,
  visibleCols,
  error = null,
  onDismissError,
  onRemoveTagFromAll,
  handlers,
  onAction,
  onThemeChange,
  onSettings,
  extraHeaderActions,
  headerAction,
  loading = false,
  className,
}: V2KanbanAppProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const laneTabsRef = useRef<HTMLDivElement | null>(null);
  const closeGuardRef = useRef<(() => void) | null>(null);
  const [menu, setMenu] = useState<CardMenuState | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [pendingUnlinkId, setPendingUnlinkId] = useState<string | null>(null);
  const [focusSectionState, setFocusSectionState] =
    useState<FocusSectionState | null>(
      initialSection ? { section: initialSection, token: 1 } : null,
    );
  const [localFullscreen, setLocalFullscreen] = useState(false);
  const fullscreen =
    panelFullscreen !== undefined ? panelFullscreen : localFullscreen;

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
    theme: themeProp,
    defaultAssigneeId,
    initialSelectedTaskId,
    initialPanelMode,
    initialCreateLane,
    initialActiveLane,
    initialCollapsedSubtasks,
    initialTheme,
    initialStatusFilter,
    initialTypeFilter,
    initialAuthorFilter,
    initialTagFilters,
    rootRef,
  });
  const controllerRef = useRef(controller);
  controllerRef.current = controller;
  const visibleLanes = useMemo(
    () =>
      visibleCols
        ? V2_LANES.filter((lane) => visibleCols.includes(lane.id))
        : V2_LANES,
    [visibleCols],
  );
  useEffect(() => {
    if (visibleLanes.length === 0) return;
    if (!visibleLanes.some((lane) => lane.id === controller.activeLane)) {
      controller.setActiveLane(visibleLanes[0].id);
    }
  }, [visibleLanes, controller]);

  const registerCloseRequest = useCallback(
    (handler: (() => void) | null) => {
      closeGuardRef.current = handler;
    },
    [],
  );

  useEffect(() => {
    if (!focusTask) return;
    if (focusTask.taskId === null) {
      controllerRef.current.openExternalTask(null);
      setFocusSectionState(null);
      return;
    }
    controllerRef.current.openExternalTask(focusTask.taskId);
    if (focusTask.section && focusTask.section !== "details") {
      setFocusSectionState({
        section: focusTask.section,
        token: Date.now(),
      });
    } else {
      setFocusSectionState(null);
    }
    // Only a new host navigation signal should retrigger this effect.
  }, [focusTask?.token]);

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
      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.(".v2-tag-input-shell") ||
        document.querySelector('[data-role="v2-tag-suggestions"]')
      ) {
        return;
      }
      if (menuOpenRef.current) {
        setMenu(null);
        return;
      }
      if (dragRef.current.drag) return;
      if (controllerRef.current.panelMode !== "closed") {
        event.preventDefault();
        if (closeGuardRef.current) closeGuardRef.current();
        else controllerRef.current.closePanel();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenTask = useCallback(
    (taskId: string) => {
      if (dragRef.current.wasJustDragging()) return;
      setFocusSectionState(null);
      controllerRef.current.selectTask(taskId);
    },
    [],
  );

  const handleOpenChild = useCallback((taskId: string) => {
    if (dragRef.current.wasJustDragging()) return;
    setFocusSectionState(null);
    controllerRef.current.openLinkedTask(taskId);
  }, []);

  const handleOpenActivity = useCallback((taskId: string) => {
    if (dragRef.current.wasJustDragging()) return;
    controllerRef.current.openLinkedTask(taskId);
    setFocusSectionState({ section: "activity", token: Date.now() });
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

  const copyTaskId = useCallback((taskId: string) => {
    void copyTextToClipboard(taskId).then((ok) => {
      const message = ok ? "Task ID copied" : "Couldn't copy task ID";
      controllerRef.current.showToast(message);
      controllerRef.current.announce(message);
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    const next = !fullscreen;
    setLocalFullscreen(next);
    onPanelFullscreenChange?.(next);
  }, [fullscreen, onPanelFullscreenChange]);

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

  const statusCounts = useMemo(() => {
    const counts = {
      backlog: 0,
      todo: 0,
      "in-progress": 0,
      review: 0,
      done: 0,
    } as Record<TaskStatus, number>;
    for (const task of controller.rootTasks) counts[task.status] += 1;
    return counts;
  }, [controller.rootTasks]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const task of controller.tasks) {
      for (const tag of task.tags ?? []) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [controller.tasks]);

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const task of controller.tasks) {
      for (const tag of task.tags ?? []) {
        counts[tag] = (counts[tag] ?? 0) + 1;
      }
    }
    return counts;
  }, [controller.tasks]);

  const allAuthors = useMemo(() => {
    const set = new Set<string>();
    for (const task of controller.tasks) {
      if (task.author) set.add(task.author);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [controller.tasks]);

  const typeOptions = useMemo(() => {
    const set = new Set<string>(["Task", "Bug", "Research"]);
    for (const task of controller.tasks) {
      if (task.type) set.add(task.type);
    }
    return [...set];
  }, [controller.tasks]);

  const deleteTarget = deleteTargetId
    ? controller.tasks.find((task) => task.id === deleteTargetId) ?? null
    : null;
  const deleteChildCount = deleteTarget
    ? controller.tasks.filter((task) => v2ParentId(task) === deleteTarget.id)
        .length
    : 0;
  const pendingUnlinkChild = pendingUnlinkId
    ? controller.tasks.find((task) => task.id === pendingUnlinkId) ?? null
    : null;
  const pendingUnlinkParent = pendingUnlinkChild
    ? (() => {
        const parentId = v2ParentId(pendingUnlinkChild);
        return parentId
          ? controller.tasks.find((task) => task.id === parentId) ?? null
          : null;
      })()
    : null;

  const dropLane = dragApi.drag?.target?.status ?? null;
  const selectedComments = controller.selectedId
    ? controller.commentsFor(controller.selectedId)
    : [];
  const selectedFiles = controller.selectedId
    ? controller.filesFor(controller.selectedId)
    : [];
  const selectedChanges = controller.selectedId
    ? changes?.[controller.selectedId] ?? []
    : [];
  const currentUser = controller.users.find(
    (user) => user.id === controller.currentUserId,
  );

  const detailOpenTask = useCallback(
    (taskId: string) => {
      setFocusSectionState(null);
      controllerRef.current.openLinkedTask(taskId);
    },
    [],
  );

  return (
    <div
      ref={rootRef}
      className={cn(
        "vf2",
        "v2-app",
        dragApi.drag && "is-dragging",
        chatOpen && "has-chat-dock",
        className,
      )}
      data-vf2-theme={controller.theme}
    >
      <V2Header
        boardName={boardName}
        boardIcon={boardIcon}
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
      {error ? (
        <div className="v2-error-banner" role="alert">
          <span>{error}</span>
          {onDismissError ? (
            <button
              type="button"
              className="v2-error-dismiss"
              aria-label="Dismiss error"
              onClick={onDismissError}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
      <V2FilterBar
        filter={controller.filter}
        onFilterChange={(next) =>
          controller.setFilter(controller.filter === next ? "all" : next)
        }
        filtersActive={controller.filtersActive}
        resultCountText={controller.resultCountText}
        onClear={controller.clearFilters}
        statusFilter={controller.statusFilter}
        onStatusFilterChange={controller.setStatusFilter}
        statusCounts={statusCounts}
        typeFilter={controller.typeFilter}
        onTypeFilterChange={controller.setTypeFilter}
        typeOptions={typeOptions}
        authorFilter={controller.authorFilter}
        onAuthorFilterChange={controller.setAuthorFilter}
        authorOptions={allAuthors}
        tagFilters={controller.tagFilters}
        onToggleTagFilter={controller.toggleTagFilter}
        tagOptions={allTags}
        tagCounts={tagCounts}
        onRemoveTagFromAll={onRemoveTagFromAll}
      />
      <V2LanePager
        activeLane={controller.activeLane}
        counts={pagerCounts}
        onSelect={controller.setActiveLane}
        dropLane={dropLane}
        laneTabsRef={laneTabsRef}
        lanes={visibleLanes}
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
          onOpenChild={handleOpenChild}
          onOpenActivity={handleOpenActivity}
          onRequestUnlinkChild={setPendingUnlinkId}
          onToggleSubtasks={controller.toggleSubtasks}
          onOpenMenu={handleOpenMenu}
          onAddTask={(lane) => controller.openCreatePanel(lane)}
          onClearFilters={controller.clearFilters}
          onGripPointerDown={dragApi.startGripPointerDown}
          onCardPointerDown={dragApi.startCardPointerDown}
          onKeyboardDrag={dragApi.startKeyboardDrag}
          panelOpen={controller.panelOpen}
          flipRequest={controller.flipRequest}
          lanes={visibleLanes}
        />
        <V2DetailPanel
          mode={controller.panelMode}
          task={controller.selectedTask}
          allTasks={controller.tasks}
          users={controller.users}
          currentUserId={controller.currentUserId}
          viewerName={currentUser?.name}
          draft={controller.draft}
          formError={controller.formError}
          savedTick={controller.savedTick}
          comments={selectedComments}
          files={selectedFiles}
          changes={selectedChanges}
          allTags={allTags}
          commentsLoading={commentsLoading}
          commentsError={commentsError}
          filesLoading={filesLoading}
          filesError={filesError}
          backLabel={controller.backTask?.title}
          onGoBack={controller.navHistory.length > 0 ? controller.goBack : undefined}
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
          onOpenTask={detailOpenTask}
          onMoveTask={(taskId, status) =>
            controller.moveTask(taskId, status, null)
          }
          onAddSubtask={controller.addSubtask}
          onChangeChildStatus={(childId, status) =>
            controller.updateTask(childId, { status }, ["status"])
          }
          onUnlinkChild={setPendingUnlinkId}
          onAddComment={controller.addComment}
          onDeleteComment={controller.deleteComment}
          onUploadFiles={controller.uploadFiles}
          onDeleteFile={controller.deleteFile}
          onDelete={setDeleteTargetId}
          onCopyId={copyTaskId}
          onPreviewFile={handlers?.onPreviewFile}
          fullscreen={fullscreen}
          onToggleFullscreen={toggleFullscreen}
          focusSection={focusSectionState?.section ?? initialSection}
          focusToken={focusSectionState?.token ?? 1}
          registerCloseRequest={registerCloseRequest}
          headerAction={
            headerAction && controller.selectedTask
              ? headerAction(controller.selectedTask)
              : undefined
          }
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
        onCopyId={
          menuTask
            ? () => {
                copyTaskId(menuTask.id);
                setMenu(null);
              }
            : undefined
        }
        onDelete={
          menuTask
            ? () => {
                const id = menuTask.id;
                setMenu(null);
                setDeleteTargetId(id);
              }
            : undefined
        }
      />
      <V2Toast toast={controller.toast} onDismiss={controller.dismissToast} />
      <div className="v2-sr-only" aria-live="polite" aria-atomic="true">
        {controller.announcement}
      </div>
      {deleteTarget ? (
        deleteChildCount > 0 ? (
          <DeleteConfirmDialog
            open
            taskTitle={deleteTarget.title}
            childCount={deleteChildCount}
            onCancel={() => setDeleteTargetId(null)}
            onDelete={(mode) => {
              const id = deleteTarget.id;
              setDeleteTargetId(null);
              if (mode === "recursive") {
                controller.deleteTask(id, {
                  deleteChildren: true,
                  unlinkChildren: false,
                });
              } else {
                controller.deleteTask(id, {
                  deleteChildren: false,
                  unlinkChildren: true,
                });
              }
            }}
          />
        ) : (
          <ConfirmModal
            open
            title="Delete task?"
            message={`You are about to permanently delete "${deleteTarget.title}". This action cannot be undone.`}
            confirmLabel="Delete task"
            onConfirm={() => {
              const id = deleteTarget.id;
              setDeleteTargetId(null);
              controller.deleteTask(id, {
                deleteChildren: false,
                unlinkChildren: false,
              });
            }}
            onCancel={() => setDeleteTargetId(null)}
          />
        )
      ) : null}
      <Dialog
        open={Boolean(pendingUnlinkChild)}
        onOpenChange={(next) => {
          if (!next) setPendingUnlinkId(null);
        }}
        title="Unlink this subtask?"
        description={
          pendingUnlinkChild
            ? `${pendingUnlinkChild.title} becomes a root task in its parent's lane.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPendingUnlinkId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (pendingUnlinkId) controller.unlinkSubtask(pendingUnlinkId);
                setPendingUnlinkId(null);
              }}
            >
              Unlink
            </Button>
          </>
        }
      >
        <p className="v2-dialog-copy">
          {pendingUnlinkChild && pendingUnlinkParent
            ? `${pendingUnlinkChild.title} is currently a subtask of ${pendingUnlinkParent.title}. Unlinking removes the parent link; nothing is deleted.`
            : "Remove the parent link without deleting anything."}
        </p>
      </Dialog>
    </div>
  );
}
