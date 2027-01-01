import type {
  Comment,
  FileEntry,
  Task,
  TaskStatus,
} from "@vibeflow-tools/ui/kanban";
import {
  v2OrderTasks,
  v2UserInitials,
  v2UserToneFor,
  type V2Task,
  type V2User,
} from "@vibeflow-tools/ui/v2/kanban";

export type RawTask = Task & { created?: string; updated?: string };

export function buildV2Users(
  gitUserName: string,
  agentNames: readonly string[] = [],
): V2User[] {
  const names = Array.from(
    new Set(
      [gitUserName, ...agentNames]
        .map((name) => name.trim())
        .filter((name) => name.length > 0),
    ),
  );
  return names.map((name) => ({
    id: name,
    name,
    initials: v2UserInitials(name),
    tone: v2UserToneFor(name),
  }));
}

/** Raw local task → canonical V2 task (assignee is the local `agent` field). */
export function toV2Task(
  raw: RawTask,
  currentUserId: string,
): V2Task {
  const created = raw.createdAt ?? raw.created;
  const updated = raw.updatedAt ?? raw.updated ?? created;
  const openedBy = raw.openedBy ?? [];
  return {
    ...raw,
    createdAt: created,
    updatedAt: updated,
    agent: undefined,
    assigneeId: raw.agent ?? "",
    assigneeName: raw.agent ?? raw.assigneeName,
    unread:
      Boolean(currentUserId) &&
      !openedBy.includes(currentUserId) &&
      raw.status !== "done",
  };
}

export function adaptTasks(
  rawTasks: readonly RawTask[],
  currentUserId: string,
): V2Task[] {
  return v2OrderTasks(rawTasks.map((task) => toV2Task(task, currentUserId)));
}

export function adaptComments(
  comments: readonly Comment[],
  gitUserName: string,
): Comment[] {
  return comments.map((comment) => {
    const isHuman = comment.author === "user";
    return {
      ...comment,
      authorName:
        comment.authorName ??
        (isHuman ? gitUserName : comment.author === "agent" ? undefined : comment.author),
      isOwnComment: comment.isOwnComment ?? isHuman,
    };
  });
}

export function adaptFiles(files: readonly FileEntry[]): FileEntry[] {
  return files.map((file) => ({ ...file }));
}

function linkKey(links: Task["links"]): string {
  return JSON.stringify(
    (links ?? []).map((link) => `${link.type}:${link.taskId}`).sort(),
  );
}

/**
 * Map a V2Task patch (which uses `assigneeId` for the local `agent` field) to
 * the local API PATCH whitelist. Returns null when nothing writable changed.
 */
export function toApiPatch(
  patch: Partial<V2Task>,
): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  if ("title" in patch) body.title = patch.title;
  if ("description" in patch) body.description = patch.description;
  if ("status" in patch) body.status = patch.status;
  if ("type" in patch) body.type = patch.type;
  if ("priority" in patch) body.priority = patch.priority;
  if ("tags" in patch) body.tags = patch.tags ?? [];
  if ("links" in patch) body.links = patch.links ?? [];
  if ("sortKey" in patch) body.sortKey = patch.sortKey ?? "";
  if ("branchName" in patch) body.branchName = patch.branchName ?? "";
  if ("assigneeId" in patch) {
    body.agent = patch.assigneeId ? patch.assigneeId : null;
  }
  return Object.keys(body).length > 0 ? body : null;
}

export interface SnapshotRestorePatch {
  taskId: string;
  patch: Record<string, unknown>;
}

/** Diff a pre-action V2 snapshot against the current raw tasks for Undo. */
export function snapshotRestorePatches(
  snapshot: readonly V2Task[],
  currentRaw: readonly RawTask[],
): SnapshotRestorePatch[] {
  const byId = new Map(currentRaw.map((task) => [task.id, task]));
  const out: SnapshotRestorePatch[] = [];
  for (const wanted of snapshot) {
    const current = byId.get(wanted.id);
    if (!current) continue;
    const patch: Record<string, unknown> = {};
    if (wanted.status !== current.status) patch.status = wanted.status;
    if ((wanted.sortKey ?? "") !== (current.sortKey ?? "")) {
      patch.sortKey = wanted.sortKey ?? "";
    }
    if (linkKey(wanted.links) !== linkKey(current.links)) {
      patch.links = wanted.links ?? [];
    }
    if (Object.keys(patch).length > 0) {
      out.push({ taskId: wanted.id, patch });
    }
  }
  return out;
}

export function createPayloadFromDraft(
  draft: {
    title: string;
    description: string;
    status: TaskStatus;
    priority: string;
    type: string;
    tags: string[];
    assigneeId: string;
    parentId: string;
  },
  parentFallbackId?: string,
): Record<string, unknown> {
  const title = draft.title.trim();
  const payload: Record<string, unknown> = {
    title,
    description: draft.description.trim() || title,
    status: draft.status,
    type: draft.type,
    priority: draft.priority,
    selector: "/",
  };
  if (draft.tags.length > 0) payload.tags = draft.tags;
  if (draft.assigneeId) payload.agent = draft.assigneeId;
  const parentId = draft.parentId || parentFallbackId || "";
  if (parentId) payload.parent = parentId;
  return payload;
}
