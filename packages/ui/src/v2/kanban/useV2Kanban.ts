import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type {
  Comment,
  FileEntry,
  TaskStatus,
  TaskType,
  V2ActionEvent,
  V2Filter,
  V2KanbanHandlers,
  V2PanelMode,
  V2Task,
  V2TaskDraft,
  V2Theme,
  V2ToastMessage,
  V2User,
} from "./types";
import {
  v2CanNest,
  v2DescendantIds,
  v2MatchesFilter,
  v2NextTaskIdentity,
  v2ParentId,
  v2StatusLabel,
  v2TaskCode,
  v2TaskMatchesQuery,
} from "./utils";

const EMPTY_COMMENTS: Record<string, Comment[]> = {};
const EMPTY_FILES: Record<string, FileEntry[]> = {};

function nowIso(): string {
  return new Date().toISOString();
}

function defaultAssignee(users: readonly V2User[], currentUserId: string): string {
  return (
    users.find((user) => user.id === currentUserId)?.id ??
    users[0]?.id ??
    currentUserId
  );
}

export function makeDraft(
  users: readonly V2User[],
  currentUserId: string,
  status: TaskStatus = "todo",
): V2TaskDraft {
  return {
    title: "",
    description: "",
    status,
    priority: "Medium",
    type: "Task",
    assigneeId: defaultAssignee(users, currentUserId),
    tags: [],
    parentId: "",
    branchName: "",
  };
}

export function draftFromTask(task: V2Task): V2TaskDraft {
  return {
    title: task.title,
    description: task.description ?? "",
    status: task.status,
    priority: task.priority ?? "Medium",
    type: (task.type ?? "Task") as TaskType,
    assigneeId: task.assigneeId ?? "",
    tags: [...(task.tags ?? [])],
    parentId: v2ParentId(task) ?? "",
    branchName: task.branchName ?? "",
  };
}

export interface UseV2KanbanOptions {
  tasks: V2Task[];
  users: readonly V2User[];
  comments?: Record<string, Comment[]>;
  files?: Record<string, FileEntry[]>;
  currentUserId?: string;
  handlers?: V2KanbanHandlers;
  onAction?: (event: V2ActionEvent) => void;
  onThemeChange?: (theme: V2Theme) => void;
  initialSelectedTaskId?: string | null;
  initialPanelMode?: V2PanelMode;
  initialCreateLane?: TaskStatus;
  initialActiveLane?: TaskStatus;
  initialCollapsedSubtasks?: readonly string[];
  initialTheme?: V2Theme;
  /** Root element used to restore focus to a card after closing the panel. */
  rootRef?: RefObject<HTMLElement | null>;
}

export interface V2FlipRequest {
  taskId: string;
  rect: DOMRect;
  token: number;
}

export interface V2KanbanController {
  tasks: V2Task[];
  users: readonly V2User[];
  currentUserId: string;
  query: string;
  setQuery: (value: string) => void;
  filter: V2Filter;
  setFilter: (value: V2Filter) => void;
  clearFilters: () => void;
  filtersActive: boolean;
  activeLane: TaskStatus;
  setActiveLane: (lane: TaskStatus) => void;
  selectedId: string | null;
  selectedTask: V2Task | null;
  panelMode: V2PanelMode;
  panelOpen: boolean;
  draft: V2TaskDraft | null;
  setDraft: (next: V2TaskDraft | ((prev: V2TaskDraft) => V2TaskDraft)) => void;
  formError: string | null;
  savedTick: number;
  toast: V2ToastMessage | null;
  announcement: string;
  collapsedSubtasks: ReadonlySet<string>;
  rootTasks: V2Task[];
  visibleTasks: V2Task[];
  laneTasks: Record<TaskStatus, V2Task[]>;
  laneTotals: Record<TaskStatus, number>;
  childrenByParent: Map<string, V2Task[]>;
  resultCountText: string;
  flipRequest: V2FlipRequest | null;
  commentsFor: (taskId: string) => Comment[];
  filesFor: (taskId: string) => FileEntry[];
  selectTask: (id: string) => void;
  closePanel: () => void;
  openCreatePanel: (lane?: TaskStatus) => void;
  openEditPanel: (id?: string) => void;
  cancelForm: () => void;
  submitForm: () => void;
  updateTask: (id: string, patch: Partial<V2Task>, fields: string[]) => void;
  reparentTask: (id: string, parentId: string | null) => void;
  moveTask: (
    id: string,
    to: TaskStatus,
    beforeId: string | null,
    opts?: { ghostRect?: DOMRect; silent?: boolean },
  ) => void;
  nestTask: (id: string, parentId: string) => void;
  unlinkSubtask: (id: string) => void;
  addSubtask: (parentId: string, title: string) => void;
  toggleSubtasks: (id: string) => void;
  addComment: (taskId: string, text: string) => void;
  deleteComment: (taskId: string, commentId: string) => void;
  uploadFiles: (taskId: string, files: File[]) => void;
  deleteFile: (taskId: string, name: string) => void;
  showToast: (message: string, action?: V2ToastMessage["action"]) => void;
  dismissToast: (toastId?: number) => void;
  announce: (message: string) => void;
  canNest: (draggedId: string, targetId: string) => boolean;
  theme: V2Theme;
  setTheme: (theme: V2Theme) => void;
  toggleTheme: () => void;
}

export function useV2Kanban(options: UseV2KanbanOptions): V2KanbanController {
  const {
    tasks: tasksProp,
    users,
    comments: commentsProp = EMPTY_COMMENTS,
    files: filesProp = EMPTY_FILES,
    currentUserId: currentUserIdProp,
    handlers,
    onAction,
    onThemeChange,
    initialSelectedTaskId = null,
    initialPanelMode,
    initialCreateLane = "todo",
    initialActiveLane = "in-progress",
    initialCollapsedSubtasks,
    initialTheme = "light",
    rootRef,
  } = options;

  const currentUserId =
    currentUserIdProp ?? users[0]?.id ?? "user";
  const [tasks, setTasks] = useState<V2Task[]>(tasksProp);
  const tasksRef = useRef(tasksProp);
  const [comments, setComments] = useState<Record<string, Comment[]>>(commentsProp);
  const [files, setFiles] = useState<Record<string, FileEntry[]>>(filesProp);
  const filesRef = useRef(filesProp);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<V2Filter>("all");
  const [activeLane, setActiveLaneState] = useState<TaskStatus>(initialActiveLane);
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<Set<string>>(
    () => new Set(initialCollapsedSubtasks ?? []),
  );
  const [toast, setToast] = useState<V2ToastMessage | null>(null);
  const toastId = useRef(0);
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  const [theme, setThemeState] = useState<V2Theme>(initialTheme);
  const [flipRequest, setFlipRequest] = useState<V2FlipRequest | null>(null);

  useEffect(() => {
    tasksRef.current = tasksProp;
    setTasks(tasksProp);
  }, [tasksProp]);
  useEffect(() => {
    setComments(commentsProp);
  }, [commentsProp]);
  useEffect(() => {
    filesRef.current = filesProp;
    setFiles(filesProp);
  }, [filesProp]);
  useEffect(() => {
    return () => {
      if (announceTimer.current) clearTimeout(announceTimer.current);
    };
  }, []);

  const applyTasks = useCallback((next: V2Task[]) => {
    tasksRef.current = next;
    setTasks(next);
  }, []);

  const announce = useCallback((message: string) => {
    setAnnouncement("");
    if (announceTimer.current) clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => {
      announceTimer.current = null;
      setAnnouncement(message);
    }, 30);
  }, []);

  const showToast = useCallback(
    (message: string, action?: V2ToastMessage["action"]) => {
      toastId.current += 1;
      setToast({ id: toastId.current, message, action });
    },
    [],
  );
  const dismissToast = useCallback((toastId?: number) => {
    setToast((current) => {
      if (!current) return null;
      if (toastId !== undefined && current.id !== toastId) return current;
      return null;
    });
  }, []);

  const emit = useCallback(
    (event: V2ActionEvent) => {
      onAction?.(event);
    },
    [onAction],
  );

  const [panelMode, setPanelMode] = useState<V2PanelMode>(() => {
    if (initialPanelMode === "create") return "create";
    if (initialSelectedTaskId) {
      const exists = tasksProp.some((task) => task.id === initialSelectedTaskId);
      if (exists) return initialPanelMode === "edit" ? "edit" : "view";
    }
    return "closed";
  });
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    initialPanelMode === "create" ? null : initialSelectedTaskId,
  );
  const [draft, setDraftState] = useState<V2TaskDraft | null>(() => {
    if (initialPanelMode === "create") {
      return makeDraft(users, currentUserId, initialCreateLane);
    }
    if (initialSelectedTaskId) {
      const task = tasksProp.find((item) => item.id === initialSelectedTaskId);
      if (task) return draftFromTask(task);
    }
    return null;
  });
  const [formError, setFormError] = useState<string | null>(null);

  const setDraft = useCallback(
    (next: V2TaskDraft | ((prev: V2TaskDraft) => V2TaskDraft)) => {
      setDraftState((prev) => {
        if (!prev) return prev;
        return typeof next === "function" ? next(prev) : next;
      });
    },
    [],
  );

  const rootTasks = useMemo(() => tasks.filter((task) => v2ParentId(task) === null), [tasks]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, V2Task[]>();
    for (const task of tasks) {
      const parentId = v2ParentId(task);
      if (!parentId) continue;
      const list = map.get(parentId);
      if (list) list.push(task);
      else map.set(parentId, [task]);
    }
    return map;
  }, [tasks]);

  const filtersActive = filter !== "all" || query.trim().length > 0;

  const visibleTasks = useMemo(() => {
    const normalized = query.trim();
    return rootTasks.filter(
      (task) =>
        v2MatchesFilter(task, filter, currentUserId) &&
        v2TaskMatchesQuery(task, users, normalized),
    );
  }, [rootTasks, filter, currentUserId, users, query]);

  const laneTasks = useMemo(() => {
    const map = {
      backlog: [],
      todo: [],
      "in-progress": [],
      review: [],
      done: [],
    } as Record<TaskStatus, V2Task[]>;
    for (const task of visibleTasks) {
      map[task.status].push(task);
    }
    return map;
  }, [visibleTasks]);

  const laneTotals = useMemo(() => {
    const map = {
      backlog: 0,
      todo: 0,
      "in-progress": 0,
      review: 0,
      done: 0,
    } as Record<TaskStatus, number>;
    for (const task of rootTasks) map[task.status] += 1;
    return map;
  }, [rootTasks]);

  const selectedTask = useMemo(
    () => (selectedId ? tasks.find((task) => task.id === selectedId) ?? null : null),
    [tasks, selectedId],
  );

  const resultCountText = filtersActive
    ? `${visibleTasks.length} of ${rootTasks.length} tasks`
    : `${rootTasks.length} tasks`;

  const commentsFor = useCallback(
    (taskId: string) => comments[taskId] ?? [],
    [comments],
  );
  const filesFor = useCallback((taskId: string) => files[taskId] ?? [], [files]);

  const focusCard = useCallback(
    (taskId: string | null) => {
      if (!taskId) return;
      requestAnimationFrame(() => {
        const root = rootRef?.current;
        if (!root) return;
        const escaped = taskId.replace(/"/g, '\\"');
        const card = root.querySelector<HTMLElement>(
          `[data-v2-card-id="${escaped}"]`,
        );
        card?.focus({ preventScroll: true });
      });
    },
    [rootRef],
  );

  const selectTask = useCallback(
    (id: string) => {
      const task = tasksRef.current.find((item) => item.id === id);
      if (!task) return;
      setSelectedId(id);
      setPanelMode("view");
      setDraftState(draftFromTask(task));
      setFormError(null);
      handlers?.onOpenTask?.(id);
      emit({ type: "open-task", taskId: id });
    },
    [emit, handlers],
  );

  const closePanel = useCallback(() => {
    const previous = selectedId;
    setPanelMode("closed");
    setSelectedId(null);
    setDraftState(null);
    setFormError(null);
    focusCard(previous);
  }, [focusCard, selectedId]);

  const openCreatePanel = useCallback(
    (lane: TaskStatus = "todo") => {
      setActiveLaneState(lane);
      setSelectedId(null);
      setPanelMode("create");
      setDraftState(makeDraft(users, currentUserId, lane));
      setFormError(null);
      announce(`New task form opened in ${v2StatusLabel(lane)} lane`);
    },
    [announce, currentUserId, users],
  );

  const openEditPanel = useCallback(
    (id?: string) => {
      const targetId = id ?? selectedId;
      if (!targetId) return;
      const task = tasksRef.current.find((item) => item.id === targetId);
      if (!task) return;
      setSelectedId(task.id);
      setPanelMode("edit");
      setDraftState(draftFromTask(task));
      setFormError(null);
      announce(`Editing ${v2TaskCode(task)}`);
    },
    [announce, selectedId],
  );

  const cancelForm = useCallback(() => {
    if (panelMode === "create") {
      closePanel();
    } else {
      setPanelMode(selectedId ? "view" : "closed");
      const task = selectedId
        ? tasksRef.current.find((item) => item.id === selectedId)
        : null;
      setDraftState(task ? draftFromTask(task) : null);
      setFormError(null);
    }
  }, [closePanel, panelMode, selectedId]);

  const updateTask = useCallback(
    (id: string, patch: Partial<V2Task>, fields: string[]) => {
      const prev = tasksRef.current;
      const existing = prev.find((task) => task.id === id);
      if (!existing) return;
      let nextPatch: Partial<V2Task> = { ...patch, updatedAt: nowIso() };
      if (patch.assigneeId !== undefined) {
        const user = users.find((item) => item.id === patch.assigneeId);
        if (user) {
          nextPatch = {
            ...nextPatch,
            assigneeName: user.name,
          };
        }
      }
      if (patch.status !== undefined && patch.status === "done" && existing.status !== "done") {
        const descendants = new Set(v2DescendantIds(prev, id));
        const next = prev.map((task) => {
          if (task.id === id) return { ...task, ...nextPatch };
          if (descendants.has(task.id)) {
            return { ...task, status: "done" as const, updatedAt: nowIso() };
          }
          return task;
        });
        applyTasks(next);
      } else {
        applyTasks(
          prev.map((task) =>
            task.id === id ? { ...task, ...nextPatch } : task,
          ),
        );
      }
      setSavedTick((value) => value + 1);
      handlers?.onUpdateTask?.(id, nextPatch);
      emit({ type: "update", taskId: id, fields });
      if (patch.status !== undefined && patch.status !== existing.status) {
        const code = v2TaskCode(existing);
        const message = `${code} moved to ${v2StatusLabel(patch.status)}`;
        showToast(message);
        announce(message);
      }
    },
    [announce, applyTasks, emit, handlers, showToast, users],
  );

  const reparentTask = useCallback(
    (id: string, parentId: string | null) => {
      const prev = tasksRef.current;
      const task = prev.find((item) => item.id === id);
      if (!task) return;
      if (parentId) {
        if (parentId === id) return;
        if (v2DescendantIds(prev, id).includes(parentId)) return;
        if (!prev.some((item) => item.id === parentId)) return;
      }
      const currentParent = v2ParentId(task);
      if (currentParent === (parentId ?? null)) return;
      const otherLinks = (task.links ?? []).filter((link) => link.type !== "parent");
      const nextLinks = parentId
        ? [...otherLinks, { type: "parent" as const, taskId: parentId }]
        : otherLinks;
      const nextPatch: Partial<V2Task> = {
        links: nextLinks,
        updatedAt: nowIso(),
      };
      applyTasks(
        prev.map((item) =>
          item.id === id ? { ...item, ...nextPatch } : item,
        ),
      );
      setSavedTick((value) => value + 1);
      handlers?.onUpdateTask?.(id, nextPatch);
      emit({ type: "update", taskId: id, fields: ["parent"] });
      const code = v2TaskCode(task);
      const parent = parentId
        ? prev.find((item) => item.id === parentId)
        : null;
      const message = parent
        ? `${code} moved under ${v2TaskCode(parent)}`
        : `${code} is now a root task`;
      showToast(message);
      announce(message);
    },
    [announce, applyTasks, emit, handlers, showToast],
  );

  const moveTask = useCallback(
    (
      id: string,
      to: TaskStatus,
      beforeId: string | null,
      opts?: { ghostRect?: DOMRect; silent?: boolean },
    ) => {
      const snapshot = tasksRef.current;
      const task = snapshot.find((item) => item.id === id);
      if (!task) return;
      const from = task.status;
      const remaining = snapshot.filter((item) => item.id !== id);
      const descendants =
        to === "done" && from !== "done"
          ? new Set(v2DescendantIds(snapshot, id))
          : new Set<string>();
      const moved: V2Task = {
        ...task,
        status: to,
        updatedAt: nowIso(),
      };
      if (descendants.size > 0) {
        for (let index = 0; index < remaining.length; index += 1) {
          const item = remaining[index];
          if (descendants.has(item.id)) {
            remaining[index] = { ...item, status: "done", updatedAt: nowIso() };
          }
        }
      }
      let insertAt = -1;
      if (beforeId && beforeId !== id) {
        const anchorIndex = remaining.findIndex(
          (item) => item.id === beforeId && item.status === to && v2ParentId(item) === null,
        );
        if (anchorIndex >= 0) insertAt = anchorIndex;
      }
      if (insertAt < 0) {
        let lastRootIndex = -1;
        for (let index = 0; index < remaining.length; index += 1) {
          const item = remaining[index];
          if (item.status === to && v2ParentId(item) === null) lastRootIndex = index;
        }
        insertAt = lastRootIndex >= 0 ? lastRootIndex + 1 : remaining.length;
      }
      remaining.splice(insertAt, 0, moved);
      applyTasks(remaining);
      if (opts?.ghostRect) {
        setFlipRequest({
          taskId: id,
          rect: opts.ghostRect,
          token: Date.now() + Math.random(),
        });
      }
      const code = v2TaskCode(task);
      const message =
        from === to
          ? `${code} reordered in ${v2StatusLabel(to)}`
          : `${code} moved to ${v2StatusLabel(to)}`;
      const undo = () => {
        applyTasks(snapshot);
        showToast("Move undone");
        announce(`${code} moved back to ${v2StatusLabel(from)}`);
      };
      if (!opts?.silent) {
        showToast(message, { label: "Undo", onClick: undo });
        announce(message);
      }
      handlers?.onMoveTask?.({ taskId: id, from, to, beforeId });
      emit({ type: "move", taskId: id, from, to, beforeId });
    },
    [announce, applyTasks, emit, handlers, showToast],
  );

  const nestTask = useCallback(
    (id: string, parentId: string) => {
      const snapshot = tasksRef.current;
      const task = snapshot.find((item) => item.id === id);
      const parent = snapshot.find((item) => item.id === parentId);
      if (!task || !parent || !v2CanNest(snapshot, id, parentId)) return;
      const links = [
        ...(task.links ?? []).filter((link) => link.type !== "parent"),
        { type: "parent" as const, taskId: parentId },
      ];
      const next = snapshot.map((item) =>
        item.id === id ? { ...item, links, updatedAt: nowIso() } : item,
      );
      applyTasks(next);
      const code = v2TaskCode(task);
      const parentCode = v2TaskCode(parent);
      const message = `${code} moved under ${parentCode} as a subtask`;
      showToast(message, {
        label: "Undo",
        onClick: () => {
          applyTasks(snapshot);
          showToast("Subtask move undone");
          announce(`${code} restored as a root task`);
        },
      });
      announce(message);
      handlers?.onNestTask?.(id, parentId);
      emit({ type: "nest", taskId: id, parentId });
    },
    [announce, applyTasks, emit, handlers, showToast],
  );

  const unlinkSubtask = useCallback(
    (id: string) => {
      const snapshot = tasksRef.current;
      const child = snapshot.find((item) => item.id === id);
      if (!child) return;
      const parentId = v2ParentId(child);
      if (!parentId) return;
      const parent = snapshot.find((item) => item.id === parentId);
      const links = (child.links ?? []).filter((link) => link.type !== "parent");
      const next = snapshot.map((item) =>
        item.id === id
          ? {
              ...item,
              links,
              status: parent?.status ?? item.status,
              updatedAt: nowIso(),
            }
          : item,
      );
      applyTasks(next);
      const code = v2TaskCode(child);
      showToast(`${code} moved out of subtasks`, {
        label: "Undo",
        onClick: () => applyTasks(snapshot),
      });
      announce(`${code} is now a root task in ${v2StatusLabel(parent?.status ?? child.status)}`);
      handlers?.onUnlinkTask?.(id);
      emit({ type: "unlink", taskId: id });
    },
    [announce, applyTasks, emit, handlers, showToast],
  );

  const addSubtask = useCallback(
    (parentId: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      const prev = tasksRef.current;
      const parent = prev.find((item) => item.id === parentId);
      if (!parent) return;
      const identity = v2NextTaskIdentity(prev);
      const timestamp = nowIso();
      const child: V2Task = {
        id: identity.id,
        code: identity.code,
        title: clean,
        description: `Subtask of ${v2TaskCode(parent)}.`,
        status: parent.status === "done" ? "todo" : parent.status,
        priority: "Medium",
        type: "Task",
        assigneeId: currentUserId,
        assigneeName: users.find((user) => user.id === currentUserId)?.name,
        tags: [],
        verified: undefined,
        links: [{ type: "parent", taskId: parentId }],
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      applyTasks([child, ...prev]);
      showToast(`Subtask ${identity.code} added to ${v2TaskCode(parent)}`);
      announce(`Subtask ${identity.code} added under ${v2TaskCode(parent)}`);
      handlers?.onAddSubtask?.(parentId, child);
      emit({ type: "add-subtask", taskId: identity.id, parentId });
    },
    [announce, applyTasks, currentUserId, emit, handlers, showToast, users],
  );

  const submitForm = useCallback(() => {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) {
      setFormError("Title is required.");
      return;
    }
    const prev = tasksRef.current;
    const editingId = panelMode === "edit" ? selectedId : null;
    const parentId = draft.parentId || null;
    if (parentId) {
      if (editingId) {
        if (parentId === editingId || v2DescendantIds(prev, editingId).includes(parentId)) {
          setFormError("A task cannot be placed under itself or one of its subtasks.");
          return;
        }
      }
      if (!prev.some((task) => task.id === parentId)) {
        setFormError("That parent task no longer exists.");
        return;
      }
    }
    setFormError(null);
    const assignee = users.find((user) => user.id === draft.assigneeId);
    if (panelMode === "create") {
      const identity = v2NextTaskIdentity(prev);
      const timestamp = nowIso();
      const task: V2Task = {
        id: identity.id,
        code: identity.code,
        title,
        description: draft.description.trim() || "No description yet.",
        status: draft.status,
        priority: draft.priority,
        type: draft.type,
        assigneeId: draft.assigneeId,
        assigneeName: assignee?.name,
        tags: [...draft.tags],
        branchName: draft.branchName.trim() || undefined,
        links: parentId ? [{ type: "parent", taskId: parentId }] : [],
        subtaskDone: 0,
        subtaskTotal: 0,
        fileCount: 0,
        commentCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      applyTasks([task, ...prev]);
      setSelectedId(task.id);
      setPanelMode("view");
      setDraftState(draftFromTask(task));
      setSavedTick((value) => value + 1);
      const message = `${identity.code} created in ${v2StatusLabel(draft.status)}`;
      showToast(message);
      announce(message);
      handlers?.onCreateTask?.(draft, task);
      emit({ type: "create", taskId: task.id, title, status: draft.status });
      return;
    }
    if (!editingId) return;
    const existing = prev.find((task) => task.id === editingId);
    if (!existing) return;
    const links = parentId
      ? [
          ...(existing.links ?? []).filter((link) => link.type !== "parent"),
          { type: "parent" as const, taskId: parentId },
        ]
      : (existing.links ?? []).filter((link) => link.type !== "parent");
    const patch: Partial<V2Task> = {
      title,
      description: draft.description.trim() || "No description yet.",
      status: draft.status,
      priority: draft.priority,
      type: draft.type,
      assigneeId: draft.assigneeId,
      assigneeName: assignee?.name,
      tags: [...draft.tags],
      branchName: draft.branchName.trim() || undefined,
      links,
      updatedAt: nowIso(),
    };
    let next = prev.map((task) =>
      task.id === editingId ? { ...task, ...patch } : task,
    );
    if (draft.status === "done" && existing.status !== "done") {
      const descendants = new Set(v2DescendantIds(prev, editingId));
      next = next.map((task) =>
        descendants.has(task.id)
          ? { ...task, status: "done" as const, updatedAt: nowIso() }
          : task,
      );
    }
    applyTasks(next);
    setPanelMode("view");
    setDraftState({ ...draft, title });
    setSavedTick((value) => value + 1);
    const message = `${v2TaskCode(existing)} updated`;
    showToast(message);
    announce(message);
    handlers?.onUpdateTask?.(editingId, patch);
    emit({ type: "update", taskId: editingId, fields: Object.keys(patch) });
  }, [
    announce,
    applyTasks,
    draft,
    emit,
    handlers,
    panelMode,
    selectedId,
    showToast,
    users,
  ]);

  const toggleSubtasks = useCallback((id: string) => {
    setCollapsedSubtasks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const addComment = useCallback(
    (taskId: string, text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const user = users.find((item) => item.id === currentUserId);
      const comment: Comment = {
        id: `comment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        author: currentUserId,
        authorName: user?.name,
        text: clean,
        createdAt: nowIso(),
        type: "comment",
        isOwnComment: true,
      };
      setComments((prev) => ({
        ...prev,
        [taskId]: [...(prev[taskId] ?? []), comment],
      }));
      setTasks((prev) => {
        const next = prev.map((task) =>
          task.id === taskId
            ? {
                ...task,
                commentCount: (task.commentCount ?? 0) + 1,
                updatedAt: nowIso(),
              }
            : task,
        );
        tasksRef.current = next;
        return next;
      });
      showToast("Comment added");
      announce("Comment added");
      handlers?.onAddComment?.(taskId, comment);
      emit({ type: "add-comment", taskId, text: clean });
    },
    [announce, currentUserId, emit, handlers, showToast, users],
  );

  const deleteComment = useCallback(
    (taskId: string, commentId: string) => {
      setComments((prev) => ({
        ...prev,
        [taskId]: (prev[taskId] ?? []).filter((comment) => comment.id !== commentId),
      }));
      const nextTasks = tasksRef.current.map((task) =>
        task.id === taskId
          ? {
              ...task,
              commentCount: Math.max(0, (task.commentCount ?? 0) - 1),
              updatedAt: nowIso(),
            }
          : task,
      );
      applyTasks(nextTasks);
      handlers?.onDeleteComment?.(taskId, commentId);
      emit({ type: "delete-comment", taskId, commentId });
    },
    [applyTasks, emit, handlers],
  );

  const uploadFiles = useCallback(
    (taskId: string, fileList: File[]) => {
      if (fileList.length === 0) return;
      const entries: FileEntry[] = fileList.map((file) => ({
        name: file.name,
        url:
          typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : "",
        size: file.size,
        mimeType: file.type,
        createdAt: nowIso(),
        taskId,
      }));
      const nextFiles = [...(filesRef.current[taskId] ?? []), ...entries];
      filesRef.current = { ...filesRef.current, [taskId]: nextFiles };
      setFiles(filesRef.current);
      const nextTasks = tasksRef.current.map((task) =>
        task.id === taskId
          ? {
              ...task,
              fileCount: nextFiles.length,
              updatedAt: nowIso(),
            }
          : task,
      );
      applyTasks(nextTasks);
      handlers?.onUploadFiles?.(taskId, entries);
      emit({
        type: "upload-files",
        taskId,
        names: entries.map((entry) => entry.name),
      });
    },
    [emit, handlers],
  );

  const deleteFile = useCallback(
    (taskId: string, name: string) => {
      const nextFiles = (filesRef.current[taskId] ?? []).filter(
        (entry) => entry.name !== name,
      );
      filesRef.current = { ...filesRef.current, [taskId]: nextFiles };
      setFiles(filesRef.current);
      const nextTasks = tasksRef.current.map((task) =>
        task.id === taskId
          ? { ...task, fileCount: nextFiles.length, updatedAt: nowIso() }
          : task,
      );
      applyTasks(nextTasks);
      handlers?.onDeleteFile?.(taskId, name);
      emit({ type: "delete-file", taskId, name });
      showToast(`Removed ${name}`);
    },
    [emit, handlers, showToast],
  );

  const canNest = useCallback(
    (draggedId: string, targetId: string) =>
      v2CanNest(tasksRef.current, draggedId, targetId),
    [],
  );

  const setTheme = useCallback(
    (next: V2Theme) => {
      setThemeState(next);
      onThemeChange?.(next);
      emit({ type: "theme", theme: next });
    },
    [emit, onThemeChange],
  );
  const toggleTheme = useCallback(() => {
    const next: V2Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    announce(next === "dark" ? "Dark theme on" : "Light theme on");
  }, [announce, setTheme, theme]);

  const setQuerySafe = useCallback((value: string) => setQuery(value), []);
  const clearFilters = useCallback(() => {
    setFilter("all");
    setQuery("");
  }, []);
  const setActiveLane = useCallback((lane: TaskStatus) => {
    setActiveLaneState(lane);
  }, []);

  return {
    tasks,
    users,
    currentUserId,
    query,
    setQuery: setQuerySafe,
    filter,
    setFilter,
    clearFilters,
    filtersActive,
    activeLane,
    setActiveLane,
    selectedId,
    selectedTask,
    panelMode,
    panelOpen: panelMode !== "closed",
    draft,
    setDraft,
    formError,
    savedTick,
    toast,
    announcement,
    collapsedSubtasks,
    rootTasks,
    visibleTasks,
    laneTasks,
    laneTotals,
    childrenByParent,
    resultCountText,
    flipRequest,
    commentsFor,
    filesFor,
    selectTask,
    closePanel,
    openCreatePanel,
    openEditPanel,
    cancelForm,
    submitForm,
    updateTask,
    reparentTask,
    moveTask,
    nestTask,
    unlinkSubtask,
    addSubtask,
    toggleSubtasks,
    addComment,
    deleteComment,
    uploadFiles,
    deleteFile,
    showToast,
    dismissToast,
    announce,
    canNest,
    theme,
    setTheme,
    toggleTheme,
  };
}
