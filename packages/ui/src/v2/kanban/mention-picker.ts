import {
  applyMentionQuery,
  filterMentionCandidates,
  findMentionQuery,
  type MentionCandidate,
  type MentionQuery,
} from "../../kanban/index";
import type { V2Task, V2User } from "./types";
import { v2TaskCode } from "./utils";

// Mirrors the classic composer (MarkdownEditableField/mention-suggest): 64-char
// handle grammar, 80-char `#` query and 6 rows per picker. Keeping the limits
// identical means the same typed text offers the same references on both boards
// (owner parity request, ticket bs52m3egviopimfl1cne0kmq, 2026-12-30).
const MAX_HANDLE_LENGTH = 64;
const MAX_TASK_QUERY_LENGTH = 80;
const MAX_CANDIDATES = 6;

export interface UserMentionDirectory {
  candidates: readonly MentionCandidate[];
  byHandle: ReadonlyMap<string, V2User>;
}

export interface TaskRefQuery {
  /** Index of the `#` in the text. */
  start: number;
  /** What has been typed after it — spaces allowed so titles are searchable. */
  query: string;
}

function handleFrom(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[._-]+$/g, "")
    .slice(0, MAX_HANDLE_LENGTH)
    .replace(/[._-]+$/g, "");
}

/**
 * Map the v2 user roster onto the existing `@handle` candidate contract. v2
 * people carry display names ("Mira Kavanagh"), while a mention is one handle
 * token; the handle is derived from the name and hover resolves the full name.
 */
export function buildUserMentionDirectory(
  users: readonly V2User[],
): UserMentionDirectory {
  const candidates: MentionCandidate[] = [];
  const byHandle = new Map<string, V2User>();
  for (const user of users) {
    const base = handleFrom(user.name) || handleFrom(user.id) || "user";
    let handle = base;
    let suffix = 2;
    while (byHandle.has(handle)) {
      const tail = `-${suffix}`;
      handle = `${base.slice(0, MAX_HANDLE_LENGTH - tail.length)}${tail}`;
      suffix += 1;
    }
    byHandle.set(handle, user);
    candidates.push({ name: handle, kind: "person" });
  }
  return { candidates, byHandle };
}

/** The `#task` reference being typed at `cursor` (same rules as the old board). */
export function findTaskRefQuery(
  text: string,
  cursor: number,
): TaskRefQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(cursor, text.length)));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    if (before[i] !== "#") continue;
    const prev = i > 0 ? before[i - 1] : "";
    if (prev && !/\s/.test(prev)) continue;
    const rawQuery = before.slice(i + 1);
    if (rawQuery.includes("#")) continue;
    if (rawQuery.length > MAX_TASK_QUERY_LENGTH) return null;
    return { start: i, query: rawQuery };
  }
  return null;
}

/** Filter the v2 task list for the `#` picker; id/code/title matches, prefix first. */
export function filterTaskRefCandidates(
  tasks: readonly V2Task[],
  query: string,
  limit = MAX_CANDIDATES,
): V2Task[] {
  const needle = query.trim().toLowerCase();
  const matches = tasks.filter((task) => {
    if (!task?.id) return false;
    if (needle === "") return true;
    const id = task.id.toLowerCase();
    const code = (task.code ?? v2TaskCode(task)).toLowerCase();
    const title = (task.title ?? "").toLowerCase();
    return id.includes(needle) || code.includes(needle) || title.includes(needle);
  });
  return matches
    .slice()
    .sort((a, b) => {
      const aId = a.id.toLowerCase();
      const bId = b.id.toLowerCase();
      const aCode = (a.code ?? v2TaskCode(a)).toLowerCase();
      const bCode = (b.code ?? v2TaskCode(b)).toLowerCase();
      const aIdStarts = aId.startsWith(needle) ? 1 : 0;
      const bIdStarts = bId.startsWith(needle) ? 1 : 0;
      if (aIdStarts !== bIdStarts) return bIdStarts - aIdStarts;
      const aCodeStarts = aCode.startsWith(needle) ? 1 : 0;
      const bCodeStarts = bCode.startsWith(needle) ? 1 : 0;
      if (aCodeStarts !== bCodeStarts) return bCodeStarts - aCodeStarts;
      const aTitleStarts = (a.title ?? "").toLowerCase().startsWith(needle)
        ? 1
        : 0;
      const bTitleStarts = (b.title ?? "").toLowerCase().startsWith(needle)
        ? 1
        : 0;
      if (aTitleStarts !== bTitleStarts) return bTitleStarts - aTitleStarts;
      return a.id.localeCompare(b.id);
    })
    .slice(0, limit);
}

export function findUserMentionQuery(
  text: string,
  cursor: number,
): MentionQuery | null {
  return findMentionQuery(text, cursor);
}

export function filterUserMentionCandidates(
  directory: UserMentionDirectory,
  query: string,
): MentionCandidate[] {
  return filterMentionCandidates(directory.candidates, query);
}

export function applyUserMentionQuery(
  text: string,
  mention: MentionQuery,
  cursor: number,
  handle: string,
): { value: string; caret: number } {
  return applyMentionQuery(text, mention, cursor, handle);
}

export function applyTaskRefQuery(
  text: string,
  query: TaskRefQuery,
  cursor: number,
  taskId: string,
): { value: string; caret: number } {
  const inserted = `#${taskId} `;
  return {
    value: `${text.slice(0, query.start)}${inserted}${text.slice(cursor)}`,
    caret: query.start + inserted.length,
  };
}
