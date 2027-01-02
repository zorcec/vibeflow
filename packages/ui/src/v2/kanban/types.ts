import type {
  Comment,
  FileEntry,
  Priority,
  Task,
  TaskStatus,
  TaskType,
} from "../../kanban/types";
import type { V2UserTone } from "../primitives";

export type {
  Comment,
  FileEntry,
  Priority,
  Task,
  TaskStatus,
  TaskType,
} from "../../kanban/types";

/** Roster member rendered in header presence, avatars and assignee selects. */
export interface V2User {
  id: string;
  name: string;
  initials: string;
  tone: V2UserTone;
}

/**
 * V2 task = canonical `Task` plus optional presentation fields filled by the
 * host adapter. Shared `Task` stays untouched; every field here is optional so
 * a plain `Task` is always assignable.
 */
export interface V2Task extends Task {
  /** Display code (e.g. "VF-1377"); defaults to a short form of `id`. */
  code?: string;
  /** Assignee reference into the `V2User` directory. */
  assigneeId?: string;
  /** Live agent phase copy ("working" / "editing"). */
  agentPhase?: string;
  /** Progress summary fallback for cards without real linked children. */
  subtaskDone?: number;
  subtaskTotal?: number;
  /** Per-viewer unread indicator (host adapter derives it from openedBy). */
  unread?: boolean;
}

export type V2Filter = "all" | "mine" | "p0" | "bug" | "verified";
export type V2StatusFilter = TaskStatus | "all";
export type V2PanelMode = "closed" | "view" | "create" | "edit";
export type V2PanelSection = "details" | "activity" | "files";
export type V2Theme = "light" | "dark";

export interface V2TaskDraft {
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  type: TaskType;
  assigneeId: string;
  tags: string[];
  parentId: string;
  branchName: string;
}

export interface V2ToastMessage {
  id: number;
  message: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface V2MoveEvent {
  taskId: string;
  from: TaskStatus;
  to: TaskStatus;
  beforeId: string | null;
}

export type V2ActionEvent =
  | { type: "create"; taskId: string; title: string; status: TaskStatus }
  | { type: "update"; taskId: string; fields: string[] }
  | { type: "move"; taskId: string; from: TaskStatus; to: TaskStatus; beforeId: string | null }
  | { type: "nest"; taskId: string; parentId: string }
  | { type: "unlink"; taskId: string }
  | { type: "add-subtask"; taskId: string; parentId: string }
  | { type: "add-comment"; taskId: string; text: string }
  | { type: "delete-comment"; taskId: string; commentId: string }
  | { type: "upload-files"; taskId: string; names: string[] }
  | { type: "delete-file"; taskId: string; name: string }
  | { type: "open-task"; taskId: string }
  | { type: "close-task" }
  | { type: "theme"; theme: V2Theme };

/** Async/sync host result for a create/subtask write. A returned task replaces
 * the optimistic placeholder so the board adopts the server's real id. */
export type V2CreateResult = V2Task | void | null;

export interface V2DeleteOptions {
  deleteChildren: boolean;
  unlinkChildren: boolean;
}

/**
 * Optional persistence hooks. The app keeps optimistic local state so the
 * same component works standalone (Storybook) and with a host adapter.
 */
export interface V2KanbanHandlers {
  onCreateTask?: (
    draft: V2TaskDraft,
    task: V2Task,
  ) => V2CreateResult | Promise<V2CreateResult>;
  onUpdateTask?: (taskId: string, patch: Partial<V2Task>) => void | Promise<unknown>;
  onMoveTask?: (event: V2MoveEvent) => void | Promise<unknown>;
  onNestTask?: (taskId: string, parentId: string) => void | Promise<unknown>;
  onUnlinkTask?: (taskId: string) => void | Promise<unknown>;
  onAddSubtask?: (
    parentId: string,
    task: V2Task,
  ) => V2CreateResult | Promise<V2CreateResult>;
  onAddComment?: (taskId: string, comment: Comment) => void | Promise<unknown>;
  onDeleteComment?: (taskId: string, commentId: string) => void | Promise<unknown>;
  onUploadFiles?: (
    taskId: string,
    files: FileEntry[],
    originals?: File[],
  ) => void | Promise<unknown>;
  onDeleteFile?: (taskId: string, filename: string) => void | Promise<unknown>;
  onDeleteTask?: (taskId: string, options: V2DeleteOptions) => void | Promise<unknown>;
  onPreviewFile?: (taskId: string, file: FileEntry) => void;
  onOpenTask?: (taskId: string) => void;
  /** Called when Undo restores a pre-action snapshot; hosts persist the diff. */
  onUndoSnapshot?: (snapshot: V2Task[]) => void | Promise<unknown>;
  /** Surface a persistent host error banner (mutations call this on failure). */
  onError?: (message: string) => void;
  /** Persist the per-user collapsed subtask set (local preference). */
  onCollapsedSubtasksChange?: (collapsedIds: string[]) => void;
}

/**
 * One status/field change row shown in a v2 task's Activity section. Hosts
 * build these from their status/field change logs so the wording matches the
 * classic panel feed.
 */
export interface V2TaskChange {
  id?: string;
  field: string;
  from: string;
  to: string;
  added?: string[];
  removed?: string[];
  actor: string;
  agent?: boolean;
  source?: "cli" | "web";
  timestamp: string;
  toStatus?: TaskStatus;
  verified?: boolean;
}

export interface V2BoardData {
  tasks: V2Task[];
  users: V2User[];
  comments?: Record<string, Comment[]>;
  files?: Record<string, FileEntry[]>;
  changes?: Record<string, V2TaskChange[]>;
}
