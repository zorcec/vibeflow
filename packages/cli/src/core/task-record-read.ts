import { createHash } from "node:crypto";
import {
  parseTaskRecord,
  stripUnknownRootKeys,
  ISO_8601_UTC_RE,
  type RecordIssue,
  type TaskRecord,
} from "@vibeflow-tools/shared/task-record";

export interface TaskRecordFinding {
  rule: string;
  field: string;
  before: unknown;
  after: unknown;
}

export interface LocalTaskRecordRead {
  /** Only the repaired input can become a display/merge/push candidate. */
  record: Record<string, unknown> | null;
  canonical: TaskRecord | null;
  findings: TaskRecordFinding[];
  issues: RecordIssue[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Version-0 compatibility view, not a migration. Wave 2 deliberately validates
 * a stamped COPY: adding versions to clean local records would re-upload the
 * entire board. Stage 2.5 owns strict writers; only explicit repairs persist.
 */
export function taskRecordValidationView(raw: Record<string, unknown>): Record<string, unknown> {
  const view = structuredClone(raw);
  if (!("schemaVersion" in view)) view.schemaVersion = 1;
  for (const key of ["comments", "files"]) {
    if (Array.isArray(view[key])) {
      for (const child of view[key]) {
        if (isObject(child) && !("schemaVersion" in child)) child.schemaVersion = 1;
      }
    }
  }
  return view;
}

// Closed, optional scalar set. Unknown keys/values are NEVER deleted to make
// strict parsing pass: those records remain quarantined for an explicit decision.
// Open comment author labels and empty commit SHAs are valid data, not repairs;
// the shared schema preserves them verbatim without coercion or deletion.
const OPTIONAL_SCALARS = new Set([
  "description", "type", "priority", "selector", "cssSelector", "file", "url",
  "line", "col", "component", "author", "agent", "model", "branchName",
  "reportBack", "verified", "needsAttention", "attentionReasonId", "authorEmail", "annotatedElementText", "sortKey",
  "updated", "commit", "screenshot", "baselineElementFile", "baselineFile",
]);

/**
 * ae9e99fd: frozen identity tuple = UTF-8(taskId + NUL + zero-based array
 * ordinal + NUL + author + NUL + text), SHA-256, first 24 hex chars, prefixed c.
 * No timestamps, machine state or randomness; existing record ids always win.
 * The server-minted c179dd7c… for b0fd680d is deliberately discarded in favour
 * of the record's derived id: the local record is the one truth, not the row.
 */
export function deterministicCommentId(taskId: string, author: string, text: string, ordinal: number): string {
  const digest = createHash("sha256").update(`${taskId}\u0000${ordinal}\u0000${author}\u0000${text}`).digest("hex");
  return `c${digest.slice(0, 24)}`;
}

/** Read repair is pure, named and loss-limited; quarantine is not a TaskRecord. */
export function inspectLocalTaskRecord(input: unknown): LocalTaskRecordRead {
  if (!isObject(input)) {
    return { record: null, canonical: null, findings: [], issues: [{ path: "", code: "invalid_record", message: "Expected a task object" }] };
  }
  const record = structuredClone(input);
  const findings: TaskRecordFinding[] = [];
  const repairIssues: RecordIssue[] = [];
  const change = (obj: Record<string, unknown>, key: string, field: string, rule: string, after: unknown): void => {
    findings.push({ rule, field, before: obj[key], after: after === undefined ? "absent" : after });
    if (after === undefined) delete obj[key];
    else obj[key] = after;
  };

  // A future-version record must not be repaired by an older reader.
  if (!("schemaVersion" in record) || record.schemaVersion === 1) {
    if (!("status" in record)) change(record, "status", "status", "status-to-todo", "todo");
    if ("type" in record && (typeof record.type !== "string" || !record.type.trim() || /^\[object .+\]$/.test(record.type.trim()))) {
      change(record, "type", "type", "drop-invalid-type", undefined);
    }
    for (const key of OPTIONAL_SCALARS) {
      if (record[key] === null) change(record, key, key, "drop-null-scalars", undefined);
    }
    if ("links" in record) {
      const links = record.links;
      const valid = Array.isArray(links) ? links.filter((link: unknown) => isObject(link) && typeof link.taskId === "string" && link.taskId.length > 0 && ["parent", "relates", "blocks"].includes(String(link.type))) : [];
      if (valid.length === 0) change(record, "links", "links", "drop-empty-links", undefined);
      else if (Array.isArray(links) && valid.length !== links.length) change(record, "links", "links", "filter-links", valid);
    }
    if (Array.isArray(record.comments)) {
      const comments = record.comments;
      comments.forEach((comment: unknown, index: number) => {
        if (!isObject(comment) || ("schemaVersion" in comment && comment.schemaVersion !== 1)) return;
        const prefix = `comments[${index}]`;
        for (const [alias, key] of [["content", "text"], ["body", "text"], ["role", "author"], ["created", "createdAt"], ["at", "createdAt"]]) {
          if (!(alias in comment)) continue;
          const value = comment[alias];
          const usable = typeof value === "string" && (key === "author" ? ["user", "agent"].includes(value) : key === "createdAt" ? ISO_8601_UTC_RE.test(value) : value.length > 0);
          if (!usable || (key in comment && comment[key] !== value)) continue;
          if (!(key in comment)) change(comment, key, `${prefix}.${key}`, `alias-${alias}`, value);
          change(comment, alias, `${prefix}.${alias}`, `alias-${alias}`, undefined);
        }
        if (!("createdAt" in comment) && typeof record.created === "string" && ISO_8601_UTC_RE.test(record.created)) {
          change(comment, "createdAt", `${prefix}.createdAt`, "missing-comment-timestamp", record.created);
        }
        if (!("id" in comment) && typeof record.id === "string" && typeof comment.author === "string" && typeof comment.text === "string") {
          const id = deterministicCommentId(record.id, comment.author, comment.text, index);
          if (comments.some((other: unknown) => isObject(other) && other.id === id)) {
            // Never change the frozen tuple or overwrite another comment's id.
            repairIssues.push({ path: `${prefix}.id`, code: "comment_id_collision", message: `Derived comment id ${id} conflicts with an existing comment id` });
          } else {
            change(comment, "id", `${prefix}.id`, "mint-comment-id", id);
          }
        }
      });
    }
  }
  if (repairIssues.length > 0) return { record: null, canonical: null, findings, issues: repairIssues };
  const parsed = parseTaskRecord(taskRecordValidationView(record));
  return parsed.ok
    ? { record, canonical: parsed.record, findings, issues: [] }
    : { record: null, canonical: null, findings, issues: parsed.issues };
}

/**
 * Explicit repair for `tasks --normalize` ONLY (ticket c0557b6c).
 *
 * Strict parsing stays strict: this never makes an unknown key valid and is
 * never consulted by listing/merge/push (those keep quarantining). It
 * answers one question — "does this quarantined record become valid if
 * its unknown ROOT keys are dropped?" — so normalize can strip + report
 * them as a named, `--apply`-gated repair instead of claiming "already
 * normalized" while the record stays excluded. Returns null when there is
 * nothing to strip or the stripped copy still does not parse (corrupt JSON
 * never reaches here as an object; future versions, nested unknown keys
 * and any other defect keep quarantining).
 */
export function repairUnknownRootKeys(input: unknown): {
  record: Record<string, unknown>;
  findings: TaskRecordFinding[];
} | null {
  const stripped = stripUnknownRootKeys(input);
  if (!stripped) return null;
  const reread = inspectLocalTaskRecord(stripped.stripped);
  if (!reread.record) return null;
  return {
    record: reread.record,
    findings: [
      ...stripped.removed.map(({ key, value }) => ({
        rule: "strip-unknown-root-key",
        field: key,
        before: value,
        after: "absent" as unknown,
      })),
      ...reread.findings,
    ],
  };
}

export interface TaskStoreNotice { code: string; message: string }
export interface TaskReadFinding {
  id: string;
  quarantined: boolean;
  findings: TaskRecordFinding[];
  issues: RecordIssue[];
  /**
   * Where the record lives. Online rows are server-owned projections:
   * compatibility repairs there are silent (no `TASK_RECORD_REPAIRED`) and
   * local `tasks --normalize` cannot rewrite them (ticket
   * o69uccezsw25q29au7q7c7ia). Absent means a local store record.
   */
  origin?: "local" | "online";
}

export function taskReadNotices(reads: TaskReadFinding[]): TaskStoreNotice[] {
  const notices: TaskStoreNotice[] = [];
  // Compatibility repairs are reported only for the local store — the one
  // place `tasks --normalize` can actually persist the repair. Online rows
  // never produce a repair notice (their findings are silent by design),
  // so every id named here is genuinely fixable by `--normalize`.
  const repairedIds = [...new Set(
    reads
      .filter((read) => !read.quarantined && read.origin !== "online" && read.findings.length > 0)
      .map((read) => read.id),
  )].sort();
  if (repairedIds.length > 0) {
    notices.push({
      code: "TASK_RECORD_REPAIRED",
      message: `${repairedIds.length} task record(s) repaired in memory (disk unchanged): ${repairedIds.join(", ")}. Run tasks --normalize for repair details.`,
    });
  }
  const pushQuarantine = (origin: "local" | "online"): void => {
    const matching = reads.filter(
      (read) => read.quarantined && (origin === "online" ? read.origin === "online" : read.origin !== "online"),
    );
    const ids = [...new Set(matching.map((read) => read.id))].sort();
    if (ids.length === 0) return;
    const reasons = ids.map((id) => `${id}: ${reads.find((read) => read.id === id && read.quarantined)?.issues.map((issue) => `${issue.path || "<root>"}: ${issue.message}`).join("; ")}`).join(" | ");
    // Online quarantine: say which board owns the record and omit the local
    // `--normalize` advice — that command only inspects local files.
    // Local quarantine keeps the existing repair-details pointer.
    notices.push({
      code: "TASK_RECORD_QUARANTINED",
      message: origin === "online"
        ? `${ids.length} task record(s) quarantined on the online board (excluded from listing/merge/push): ${ids.join(", ")}. Not auto-repairable: ${reasons}.`
        : `${ids.length} task record(s) quarantined (excluded from listing/merge/push): ${ids.join(", ")}. Not auto-repairable: ${reasons}. Run tasks --normalize for repair details.`,
    });
  };
  pushQuarantine("local");
  pushQuarantine("online");
  return notices;
}
