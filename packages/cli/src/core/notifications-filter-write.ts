/**
 * `vibeflow notifications filter` — the WRITE side of the follower filter
 * (ticket tivwxtc4o741ui8vz0q1igw5).
 *
 * The read side (`notifications-filter-config.ts`) has always been able to
 * apply a filter; until now nothing could SET one without a text editor, so a
 * user could not tell what actually applied and a typo failed silently in the
 * file. This module is a pure read-modify-write over one filter file:
 *
 *   - the SAME validator the follower uses (`isValidFilterElement`) runs here,
 *     so a value this module accepts can never be one the follower drops;
 *   - a value that fails refuses the WHOLE write — a half-applied filter is a
 *     filter nobody can reason about;
 *   - unknown keys in the file are PRESERVED untouched (the loader warns about
 *     them and ignores them; a rewrite must not destroy an operator's note);
 *   - the write is atomic (temp file beside the target + rename), the same
 *     pattern `auth/project-pointer.ts` uses, so a crash mid-write leaves the
 *     previous file intact;
 *   - nothing here talks to a board, and `--check` writes nothing at all.
 *
 * Deliberate limit: this module does NOT create `.vibeflow/` in a directory
 * that is not a vibeflow project — `writeFilterFile` refuses instead, because
 * a filter beside no project is a file nobody will ever read.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS,
  NOTIFICATIONS_FILTER_FILENAME,
  NOTIFICATIONS_USER_FILTER_LABEL,
  userNotificationsFilterPath,
  type NotificationFilterConfigDimension,
  type NotificationsFilterMap,
} from "./notifications-filter-config.js";
import {
  isBareExclusionMarker,
  isValidNotificationFilterValue,
  splitExclusionMarker,
} from "./notifications.js";
import { PROTO_DIR } from "./types.js";

/** Where a write should land. */
export type FilterFileScope = "project" | "user";

export interface FilterFileTarget {
  scope: FilterFileScope;
  /** Absolute path written by a mutating command. */
  path: string;
  /** Short label for messages (`notifications-filter.json` / `~/.vibeflow/…`). */
  label: string;
}

export function resolveFilterFileTarget(
  projectDir: string,
  scope: FilterFileScope,
): FilterFileTarget {
  return scope === "user"
    ? {
        scope,
        path: userNotificationsFilterPath(),
        label: NOTIFICATIONS_USER_FILTER_LABEL,
      }
    : {
        scope,
        path: join(projectDir, PROTO_DIR, NOTIFICATIONS_FILTER_FILENAME),
        label: NOTIFICATIONS_FILTER_FILENAME,
      };
}

/**
 * The file as a document we can rewrite: the known dimensions we understand,
 * plus every unknown key exactly as it was, so a rewrite never destroys it.
 */
export interface FilterFileDocument {
  /** Dimension → its OR list (empty list = an explicit "no constraint here"). */
  known: NotificationsFilterMap;
  /** Every key we do not understand, preserved verbatim. */
  unknown: Record<string, unknown>;
  /** Problems found while reading; a mutating command refuses on any of them. */
  problems: string[];
}

const KNOWN: ReadonlySet<string> = new Set(NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The same element rule the follower applies (marker-aware, non-empty token). */
export function isValidFilterElement(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!isValidNotificationFilterValue(value)) return false;
  if (isBareExclusionMarker(value)) return false;
  return splitExclusionMarker(value).token.trim() !== "";
}

/**
 * Read one filter file for a rewrite. A missing file is an EMPTY document (the
 * default, not an error); anything unreadable/unparseable is a `problem` the
 * caller reports instead of silently overwriting it.
 */
export function readFilterFileDocument(path: string, label: string): FilterFileDocument {
  if (!existsSync(path)) return { known: {}, unknown: {}, problems: [] };
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { known: {}, unknown: {}, problems: [`${label} is unreadable`] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { known: {}, unknown: {}, problems: [`${label} is not valid JSON`] };
  }
  if (!isPlainObject(parsed)) {
    return {
      known: {},
      unknown: {},
      problems: [`${label} must be a JSON object of dimension → values`],
    };
  }
  const known: NotificationsFilterMap = {};
  const unknown: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (!KNOWN.has(key)) {
      unknown[key] = value;
      continue;
    }
    if (!Array.isArray(value)) {
      problems.push(`${label}: \`${key}\` must be an array of values`);
      continue;
    }
    const elements: string[] = [];
    for (const element of value) {
      if (!isValidFilterElement(element)) {
        problems.push(`${label}: \`${key}\` has an invalid value`);
        break;
      }
      elements.push(element);
    }
    if (elements.length === value.length) known[key as NotificationFilterConfigDimension] = elements;
  }
  return { known, unknown, problems };
}

/** The operations `notifications filter` can apply, in CLI order. */
export interface FilterWrites {
  /** `--set dim=v1,v2` — replaces the dimension (repeatable per dimension). */
  set: Partial<Record<NotificationFilterConfigDimension, string[]>>;
  /** `--add dim=v` — appends one value, deduped. */
  add: Partial<Record<NotificationFilterConfigDimension, string[]>>;
  /** `--unset dim` — removes the dimension. */
  unset: NotificationFilterConfigDimension[];
  /** `--clear` — empty the filter (unknown keys still survive). */
  clear: boolean;
}

export interface FilterWriteResult {
  doc: FilterFileDocument;
  /** Human lines describing what changed (one per operation, in order). */
  changes: string[];
  /** A refusal that must abort the write (invalid value, unknown dimension). */
  refusal: string | null;
}

/** Is `dim` one of the five the follower accepts? */
export function isFilterDimension(value: string): value is NotificationFilterConfigDimension {
  return KNOWN.has(value);
}

/**
 * Apply the operations to a document, VALIDATING every value with the
 * follower's own rule. Pure: the caller decides whether to write.
 */
export function applyFilterWrites(
  input: FilterFileDocument,
  writes: FilterWrites,
): FilterWriteResult {
  const doc: FilterFileDocument = {
    known: { ...input.known },
    unknown: { ...input.unknown },
    problems: [...input.problems],
  };
  const changes: string[] = [];
  if (writes.clear) {
    doc.known = {};
    changes.push("cleared every dimension");
  }
  for (const [dimension, values] of Object.entries(writes.set)) {
    const list = values ?? [];
    if (list.length === 0) {
      delete doc.known[dimension as NotificationFilterConfigDimension];
      changes.push(`${dimension}: cleared`);
      continue;
    }
    const bad = list.find((value) => !isValidFilterElement(value));
    if (bad !== undefined) {
      return {
        doc,
        changes,
        refusal: `${dimension}: invalid value (${describeInvalid(bad)}) — nothing was written`,
      };
    }
    doc.known[dimension as NotificationFilterConfigDimension] = [...list];
    changes.push(`${dimension}: set to ${list.join("|")}`);
  }
  for (const [dimension, values] of Object.entries(writes.add)) {
    const list = values ?? [];
    const existing = doc.known[dimension as NotificationFilterConfigDimension] ?? [];
    let next = [...existing];
    for (const value of list) {
      if (!isValidFilterElement(value)) {
        return {
          doc,
          changes,
          refusal: `${dimension}: invalid value (${describeInvalid(value)}) — nothing was written`,
        };
      }
      if (!next.includes(value)) next.push(value);
    }
    doc.known[dimension as NotificationFilterConfigDimension] = next;
    changes.push(`${dimension}: ${next.join("|")}`);
  }
  for (const dimension of writes.unset) {
    delete doc.known[dimension];
    changes.push(`${dimension}: unset`);
  }
  return { doc, changes, refusal: null };
}

/** Describe a bad value without echoing control characters back to a terminal. */
function describeInvalid(value: string): string {
  if (isBareExclusionMarker(value)) return "a bare `!` needs a value";
  if (value.length > 128) return `${value.length} characters (max 128)`;
  if (value.trim() === "") return "an empty value";
  return "control characters or an empty exclusion";
}

/** Serialise a document back to JSON text, known dimensions first, unknown kept. */
export function serialiseFilterDocument(doc: FilterFileDocument): string {
  const out: Record<string, unknown> = {};
  for (const dimension of NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS) {
    const values = doc.known[dimension];
    // An EMPTY list is meaningful (it clears the user layer for this project),
    // so it is written as `[]` rather than dropped.
    if (values !== undefined) out[dimension] = values;
  }
  for (const [key, value] of Object.entries(doc.unknown)) {
    if (!(key in out)) out[key] = value;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * Write the document atomically. Refuses (throws) rather than creating a
 * project directory that does not exist — a filter beside no project is a file
 * nobody reads.
 */
export function writeFilterFile(target: FilterFileTarget, doc: FilterFileDocument): void {
  const dir = dirname(target.path);
  if (target.scope === "project" && !existsSync(join(dir, ".."))) {
    throw new Error(
      `no vibeflow project here (${dir} has no parent directory) — run this inside a project, or use --global`,
    );
  }
  mkdirSync(dir, { recursive: true });
  const tmp = `${target.path}.tmp.${process.pid}`;
  writeFileSync(tmp, serialiseFilterDocument(doc), "utf8");
  renameSync(tmp, target.path);
}

/** One line per dimension for `--show`: value + where it came from. */
export function formatFilterShow(
  filter: NotificationsFilterMap,
  sources: Partial<Record<NotificationFilterConfigDimension, string>>,
): string {
  const explicit: string[] = [];
  const shipped: string[] = [];
  for (const dimension of NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS) {
    const values = filter[dimension];
    if (values === undefined || values.length === 0) continue;
    const source = sources[dimension] ?? "unknown";
    const line = `${dimension} = ${values.join("|")}`;
    if (source === "shipped") shipped.push(line);
    else explicit.push(`${line}  (${source})`);
  }
  if (explicit.length > 0) return explicit.join("\n");
  // Nothing of the caller's own: say "no filter" (the phrase a human greps
  // for) AND name the shipped default it still gets — closed work is not news
  // (owner, 2026-12-07), and a command that explains the rule must not hide it.
  return shipped.length === 0
    ? "no filter — following every event"
    : `no filter — the shipped default applies: ${shipped.join(", ")}`;
}
