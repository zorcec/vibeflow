import type { V2SelectOption, V2Tone, V2UserTone } from "../primitives";
import {
  PRIORITY_LEVEL,
  V2_PRIORITY_TONE_CLASS,
} from "../primitives";
import { TASK_TYPE_VALUES, canonicalTaskType } from "../../task-types";
import type { TaskType } from "../../task-types";
import { getDescendants } from "../../kanban/task-links";
import { compareDoneOrder, compareTaskOrder } from "../../kanban/utils";
import { taskMatchesQuery } from "../../kanban/search";
import type {
  Priority,
  TaskStatus,
  V2Filter,
  V2Task,
  V2User,
} from "./types";

/** Canonical status → lane metadata (order is the board order). */
export const V2_LANES: ReadonlyArray<{
  id: TaskStatus;
  label: string;
  tone: V2Tone;
}> = [
  { id: "backlog", label: "Backlog", tone: "slate" },
  { id: "todo", label: "Todo", tone: "accent" },
  { id: "in-progress", label: "In progress", tone: "warn" },
  { id: "review", label: "Review", tone: "violet" },
  { id: "done", label: "Done", tone: "ok" },
];

export const V2_PRIORITIES: ReadonlyArray<{
  value: Priority;
  label: string;
}> = [
  { value: "Critical", label: "P0" },
  { value: "High", label: "P1" },
  { value: "Medium", label: "P2" },
  { value: "Low", label: "P3" },
];

export const V2_FILTERS: ReadonlyArray<{
  id: V2Filter;
  label: string;
  tone?: V2Tone;
}> = [
  { id: "mine", label: "My tasks" },
  { id: "p0", label: "P0", tone: "danger" },
  { id: "bug", label: "Bugs" },
  { id: "verified", label: "Verified", tone: "ok" },
];

/** Legacy status filter tabs kept beside the v2 chips for parity. */
export const V2_STATUS_FILTERS: ReadonlyArray<{
  id: TaskStatus | "all";
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "todo", label: "Todo" },
  { id: "in-progress", label: "In Progress" },
  { id: "review", label: "Review" },
];

const LANE_BY_ID = new Map(V2_LANES.map((lane) => [lane.id, lane]));

export function v2StatusTone(status: TaskStatus): V2Tone {
  return LANE_BY_ID.get(status)?.tone ?? "slate";
}

export function v2StatusLabel(status: TaskStatus): string {
  return LANE_BY_ID.get(status)?.label ?? status;
}

export function v2StatusClass(status: TaskStatus): string {
  return `v2-st-${v2StatusTone(status)}`;
}

export function v2PriorityLabel(priority?: Priority): string {
  return PRIORITY_LEVEL[priority ?? "Medium"] ?? "P2";
}

export function v2PriorityClass(priority?: Priority): string {
  return V2_PRIORITY_TONE_CLASS[PRIORITY_LEVEL[priority ?? "Medium"] ?? "P2"];
}

export function v2TaskCode(task: Pick<V2Task, "id" | "code">): string {
  if (task.code) return task.code;
  if (task.id.startsWith("VF-")) return task.id;
  const short = task.id.slice(0, 7).toUpperCase();
  return short.length > 0 ? short : "TASK";
}

export function v2ParentId(task: V2Task): string | null {
  const link = task.links?.find((entry) => entry?.type === "parent");
  return link?.taskId ?? null;
}

export function v2IsRoot(task: V2Task): boolean {
  return v2ParentId(task) === null;
}

export function v2ChildrenOf(tasks: readonly V2Task[], parentId: string): V2Task[] {
  return tasks.filter((task) => v2ParentId(task) === parentId);
}

export function v2DescendantIds(tasks: readonly V2Task[], rootId: string): string[] {
  return getDescendants(tasks as V2Task[], rootId);
}

/** Count every descendant under a task from a parent → direct-children map (cycle-safe). */
export function v2CountDescendants(
  childrenByParent: ReadonlyMap<string, readonly V2Task[]>,
  taskId: string,
): number {
  const visited = new Set<string>([taskId]);
  const queue = [taskId];
  let count = 0;
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const child of childrenByParent.get(id) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      count += 1;
      queue.push(child.id);
    }
  }
  return count;
}

/** Root target only; neither self nor one of the dragged task's descendants. */
export function v2CanNest(
  tasks: readonly V2Task[],
  draggedId: string,
  targetId: string,
): boolean {
  if (draggedId === targetId) return false;
  const target = tasks.find((task) => task.id === targetId);
  if (!target || !v2IsRoot(target)) return false;
  return !v2DescendantIds(tasks, draggedId).includes(targetId);
}

export interface V2Progress {
  done: number;
  total: number;
}

export function v2ProgressOf(task: V2Task, children: readonly V2Task[]): V2Progress {
  if (children.length > 0) {
    return {
      done: children.filter((child) => child.status === "done").length,
      total: children.length,
    };
  }
  return { done: task.subtaskDone ?? 0, total: task.subtaskTotal ?? 0 };
}

export function v2FileCount(
  task: V2Task,
  files?: readonly { name: string }[],
): number {
  if (files) return files.length;
  return task.fileCount ?? task.files?.length ?? 0;
}

const USER_TONES: readonly V2UserTone[] = ["blue", "green", "amber", "violet", "pink"];

/** Deterministic initials for a display name (shared by every host adapter). */
export function v2UserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** Deterministic avatar tone for a display name (shared by every host adapter). */
export function v2UserToneFor(name: string): V2UserTone {
  const hash = Array.from(name).reduce(
    (sum, ch) => sum + ch.charCodeAt(0),
    0,
  );
  return USER_TONES[hash % USER_TONES.length] ?? "blue";
}

/** Order mapped v2 tasks for the board: roots by lane then drag order, then children. */
export function v2OrderTasks(tasks: readonly V2Task[]): V2Task[] {
  const laneOrder = new Map(V2_LANES.map((lane, index) => [lane.id, index]));
  const roots = tasks.filter((task) => v2IsRoot(task));
  const children = tasks.filter((task) => !v2IsRoot(task));
  roots.sort((a, b) => {
    const lane =
      (laneOrder.get(a.status) ?? 0) - (laneOrder.get(b.status) ?? 0);
    if (lane !== 0) return lane;
    return a.status === "done"
      ? compareDoneOrder(a, b)
      : compareTaskOrder(a, b);
  });
  children.sort(compareTaskOrder);
  return [...roots, ...children];
}

export function v2UserFor(
  users: readonly V2User[],
  task: Pick<V2Task, "assigneeId" | "assigneeName" | "authorName">,
): V2User {
  const found = task.assigneeId
    ? users.find((user) => user.id === task.assigneeId)
    : undefined;
  if (found) return found;
  const name = task.assigneeName ?? task.authorName ?? "Unassigned";
  const id = task.assigneeId ?? `name:${name}`;
  return {
    id,
    name,
    initials: v2UserInitials(name),
    tone: v2UserToneFor(name),
  };
}

export function v2FormatRelative(iso?: string, now = Date.now()): string {
  if (!iso) return "just now";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "just now";
  const diff = Math.max(0, now - time);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 60) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

export function v2TaskMatchesQuery(
  task: V2Task,
  users: readonly V2User[],
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (taskMatchesQuery(task, needle)) return true;
  const user = v2UserFor(users, task);
  const haystack = [
    v2TaskCode(task),
    task.id,
    task.type,
    task.status,
    task.author,
    task.assigneeName ?? user.name,
    task.description,
    ...(task.tags ?? []),
    ...(task.links?.map((link) => link.taskId) ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function v2MatchesFilter(
  task: V2Task,
  filter: V2Filter,
  currentUserId: string,
): boolean {
  switch (filter) {
    case "mine":
      return task.assigneeId === currentUserId;
    case "p0":
      return task.priority === "Critical";
    case "bug":
      return canonicalTaskType(task.type) === "Bug";
    case "verified":
      return task.verified === true;
    default:
      return true;
  }
}

export function v2StatusOptions(): V2SelectOption[] {
  return V2_LANES.map((lane) => ({ value: lane.id, label: lane.label }));
}

export function v2PriorityOptions(): V2SelectOption[] {
  return V2_PRIORITIES.map((priority) => ({
    value: priority.value,
    label: priority.label,
  }));
}

export function v2TypeOptions(): V2SelectOption[] {
  return TASK_TYPE_VALUES.map((value) => ({
    value,
    label: value,
  }));
}

export function v2TypeLabel(type?: string): string {
  const canonical = canonicalTaskType(type);
  return canonical;
}

export function v2AssigneeOptions(users: readonly V2User[]): V2SelectOption[] {
  return users.map((user) => ({ value: user.id, label: user.name }));
}

export function v2NextTaskIdentity(tasks: readonly V2Task[]): {
  id: string;
  code: string;
  number: number;
} {
  // 1451 is the prototype's last fixture code; any VF-N in the board wins.
  let max = 1451;
  for (const task of tasks) {
    const code = v2TaskCode(task);
    const match = /VF-(\d+)/.exec(code);
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num > max) max = num;
    }
  }
  const number = max + 1;
  return { id: `VF-${number}`, code: `VF-${number}`, number };
}

export function v2DefaultType(): TaskType {
  return "Task";
}
