/**
 * Follower-side notification filter — `.vibeflow/notifications-filter.json`
 * plus repeatable `--filter-<dim>` flags (ticket za93ov003x6rbqv2xy9detoo,
 * mock #5c).
 *
 * The SERVER does the filtering (both backends, ticket
 * kjiodwjxmk4j90cek02amgrj); this module only decides WHICH dimensions this
 * follower asks for and how they reach the wire. Three honesty rules:
 *
 * - a broken config never becomes a silent empty feed — an unreadable file
 *   warns once and the follower follows UNFILTERED; a bad value drops THAT
 *   dimension (the rest of the file still applies) and says so;
 * - flags win per dimension over the file — an explicit CLI intent beats a
 *   stale file without editing it;
 * - serialisation repeats the param once per value and never emits a blank
 *   element: a fat-fingered blank must not become a server-side constraint
 *   (blank means "no constraint" on the wire, and emitting nothing is the
 *   same answer with less traffic).
 *
 * The config schema is STRICT: exactly the five dimensions below, arrays of
 * 1–128-char control-char-free tokens (the shared
 * {@link isValidNotificationFilterValue}). An unknown key — including any
 * dimension the two cores do not both implement — is warned and ignored.
 * Zero matches is NOT an error: a filter that hides everything is a filter
 * working as asked, and the preview line says so.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  isBareExclusionMarker,
  isValidNotificationFilterValue,
  NOTIFICATION_FILTER_DIMENSIONS,
  splitExclusionMarker,
  type NotificationFilter,
} from "./notifications.js";
import { PROTO_DIR } from "./types.js";

/** File name under `<project>/.vibeflow/`. */
export const NOTIFICATIONS_FILTER_FILENAME = "notifications-filter.json";

/**
 * What a follower subscribes to when nobody said otherwise (owner, 2026-12-07:
 * "deactivate getting notified about closed tickets, and set it as a shipped
 * default").
 *
 * Closed work cannot be acted on: a write to a task the board has already
 * finished is noise that trains a reader to skim the feed. So the SHIPPED
 * default excludes the closed statuses — and it is a default, not a law:
 * a flag, a project file or a user file replaces it per dimension, `[]` clears
 * it, and `--no-filter` bypasses it together with both files.
 *
 * It lives in the package (not on a machine) so every follower gets the same
 * starting point, the way the shipped hook defaults do.
 */
export const SHIPPED_DEFAULT_FILTER: NotificationsFilterMap = {
  status: ["!done", "!cancelled"],
};

/**
 * The USER-LEVEL default (ticket yaznp0z2g1d74t3dwtxdygdv): the same file,
 * under `~/.vibeflow/`, so an agent working across many repos configures its
 * standing subscription ONCE. Merged UNDER the project file — the project wins
 * per dimension — and `--no-filter`/`--filter-reset` bypasses BOTH.
 *
 * Resolved lazily on every load (not at import) so a changed `HOME` — a test's
 * temp home, a container — is honoured, and so the path in a warning is the
 * one actually read.
 */
export function userNotificationsFilterPath(): string {
  // `$HOME` FIRST, `os.homedir()` as the fallback: the unit suite (and any
  // harness) pins a temp HOME per test file, and `homedir()` was measured to
  // return the process-start value in that environment — reading the variable
  // is both predictable and the thing a container/test actually sets.
  const home = process.env.HOME?.trim() || homedir();
  return join(home, ".vibeflow", NOTIFICATIONS_FILTER_FILENAME);
}

/** Human label for the user-level file in warnings (never the full path). */
export const NOTIFICATIONS_USER_FILTER_LABEL = `~/.vibeflow/${NOTIFICATIONS_FILTER_FILENAME}`;

/**
 * The strict config/flag schema — the ticket's five dimensions, in the order
 * the preview line describes them. `agent` is deliberately NOT here: the
 * follower's own self-suppression already keys on `agent`, and a file-level
 * `agent` constraint would silently interact with it. Unknown keys warn.
 */
export const NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS = [
  "taskType",
  "type",
  "actor",
  "status",
  "taskId",
  /**
   * Who a comment NAMED (`@handle`, ticket qd820v3aopbtov8wj37c5g8u). In the
   * config schema — unlike `agent` — because it has no interaction with the
   * follower's self-suppression: it narrows to events whose body named the
   * value, and a follower that ignores the dimension simply reads more.
   */
  "mention",
] as const;

export type NotificationFilterConfigDimension =
  (typeof NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS)[number];

/** Dimension → OR-list of valid tokens. An absent key imposes nothing. */
export type NotificationsFilterMap = Partial<
  Record<NotificationFilterConfigDimension, string[]>
>;

/**
 * Where a dimension's constraint came from, highest layer first. `board` is the
 * board's own value (`agents.settings.notify.filter`, read at the same hello the
 * feed read makes) — ABOVE the shipped default and BELOW every file, because a
 * linked project must still be able to say locally what this machine accepts
 * (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn).
 */
export type NotificationFilterSource =
  | "flag"
  | "project"
  | "user"
  | "board"
  | "shipped";

export interface LoadedNotificationsFilter {
  /** Ready to serialise; empty object = follow unfiltered. */
  filter: NotificationsFilterMap;
  /**
   * Where each dimension's constraint came from (ticket tivwxtc4o741ui8vz0q1igw5):
   * `notifications filter --show` prints it, so the command can never disagree
   * with what the follower actually runs.
   */
  sources: Partial<Record<NotificationFilterConfigDimension, NotificationFilterSource>>;
  /** One line per problem — the caller prints each exactly once, to stderr. */
  warnings: string[];
}

/**
 * Is ONE config/flag element a value this follower may send? The marker-aware
 * rule (ticket hxa8128jx18ez81v7qy55go9): the stored string is validated as
 * before, but a value that is ONLY `!` is refused (a bare marker is a
 * malformed value, never a wildcard) and the token behind a marker must not be
 * blank either. The wire keeps the marker — the route strips it before
 * matching.
 */
function isValidFilterElement(value: string): boolean {
  if (!isValidNotificationFilterValue(value)) return false;
  if (isBareExclusionMarker(value)) return false;
  return splitExclusionMarker(value).token.trim() !== "";
}

function isConfigDimension(key: string): key is NotificationFilterConfigDimension {
  return (
    NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS as readonly string[]
  ).includes(key);
}

/** Describe an invalid element without ever echoing its raw bytes (control chars). */
function invalidReason(element: unknown): string {
  if (typeof element !== "string") return "a non-string value";
  if (element.length === 0) return "an empty value";
  if (element.length > 128) return `${element.length} characters (max 128)`;
  if (isBareExclusionMarker(element)) return "a bare `!` (an exclusion needs a value)";
  if (
    isValidNotificationFilterValue(element) &&
    splitExclusionMarker(element).token.trim() === ""
  )
    return "`!` with no value (an exclusion needs a value)";
  return "control characters";
}

/**
 * Read and validate the config file. Missing file ⇒ `{}` with no warning
 * (a project without one is the default). ANY other failure — unreadable,
 * unparseable, not an object — warns once and returns `{}`: follow
 * unfiltered, never a crash, never a silently empty feed.
 */
function readConfigFile(path: string, label: string): {
  dims: NotificationsFilterMap;
  warnings: string[];
} {
  const warnings: string[] = [];
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      warnings.push(
        `${label} is unreadable (${code ?? "I/O error"}) — following unfiltered.`,
      );
    }
    return { dims: {}, warnings };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnings.push(
      `${label} is not valid JSON — following unfiltered.`,
    );
    return { dims: {}, warnings };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warnings.push(
      `${label} must be a JSON object of dimension → values — following unfiltered.`,
    );
    return { dims: {}, warnings };
  }
  const dims: NotificationsFilterMap = {};
  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (!isConfigDimension(key)) {
      warnings.push(
        `${label}: unknown dimension \`${key}\` ignored (known: ${NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.join(", ")}) — the rest of the file still applies.`,
      );
      continue;
    }
    if (!Array.isArray(value)) {
      warnings.push(
        `${label}: \`${key}\` must be an array of values — dropping that dimension (the rest still applies).`,
      );
      continue;
    }
    const values: string[] = [];
    let bad: string | null = null;
    for (const element of value) {
      if (typeof element !== "string" || !isValidFilterElement(element)) {
        bad = invalidReason(element);
        break;
      }
      values.push(element);
    }
    if (bad !== null) {
      warnings.push(
        `${label}: \`${key}\` has an invalid value (${bad}) — dropping that dimension (the rest still applies).`,
      );
      continue;
    }
    // An empty array is valid and imposes nothing on its own — but PRESENCE is
    // what lets the project file clear a user-level constraint (ticket
    // yaznp0z2g1d74t3dwtxdygdv), so an explicit `[]` is recorded as an empty
    // list rather than dropped. The predicate treats an all-blank list as "no
    // constraint", so behaviour is unchanged for a single file.
    dims[key] = values;
  }
  return { dims, warnings };
}

/**
 * THE PRECEDENCE, as data (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn).
 *
 * One layer per rung, highest first. `machineFile` is the project's
 * `.vibeflow/notifications-filter.json` — the file the ticket calls the
 * OVERRIDE, and it deliberately beats the board: a checkout that was linked to
 * a board can still be told locally what this machine will accept, which is the
 * entire reason the file exists ("no account, no server"). A board value that
 * beat it would make the file advisory and break the offline story.
 *
 * `board` is `null` (or absent) when the board said NOTHING — an anonymous
 * read, a project with no board, a row that stores no filter. That is not "no
 * filter": it falls through to the shipped default like any silent rung, and it
 * never overrides a file because it is not a statement at all.
 *
 * Pure on purpose: no I/O, no environment, no warnings — the ladder is the one
 * thing a table-driven test can pin rung by rung, and every caller that CAN
 * fail (a broken file, an unreadable board) does so before it gets here.
 */
export interface NotificationFilterLayers {
  /** `--filter-<dimension>` flags for this run. */
  flag?: NotificationsFilterMap;
  /** `<project>/.vibeflow/notifications-filter.json` — the machine override. */
  machineFile?: NotificationsFilterMap;
  /** `~/.vibeflow/notifications-filter.json`. */
  userFile?: NotificationsFilterMap;
  /** The board's value for this agent; `null`/absent = the board said nothing. */
  board?: NotificationsFilterMap | null;
  /**
   * `--no-filter` / `--filter-reset`: honour no FILE, no BOARD and no SHIPPED
   * DEFAULT for this run — "follow every event", except for dimensions the
   * operator named with a flag (an explicit value still means something).
   */
  bypass?: boolean;
}

export interface ResolvedNotificationsFilter {
  /** Ready to serialise; empty object = follow unfiltered. */
  filter: NotificationsFilterMap;
  /** Which rung each emitted dimension came from. */
  sources: Partial<Record<NotificationFilterConfigDimension, NotificationFilterSource>>;
}

export function resolveNotificationFilter(
  layers: NotificationFilterLayers,
): ResolvedNotificationsFilter {
  const filter: NotificationsFilterMap = {};
  const sources: ResolvedNotificationsFilter["sources"] = {};
  for (const dimension of NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS) {
    const rungs: Array<[NotificationFilterSource, string[] | undefined]> =
      layers.bypass === true
        ? // A bypass leaves exactly one rung: what the operator typed.
          [["flag", layers.flag?.[dimension]]]
        : [
            ["flag", layers.flag?.[dimension]],
            ["project", layers.machineFile?.[dimension]],
            ["user", layers.userFile?.[dimension]],
            ["board", layers.board?.[dimension]],
            ["shipped", SHIPPED_DEFAULT_FILTER[dimension]],
          ];
    const won = rungs.find(
      (rung): rung is [NotificationFilterSource, string[]] =>
        rung[1] !== undefined,
    );
    if (won === undefined) continue;
    const [source, values] = won;
    // An explicit `[]` WINS its rung — that is how a higher layer CLEARS a
    // lower one — but it imposes nothing, so it is never emitted on the wire.
    if (values.length === 0) continue;
    filter[dimension] = values;
    sources[dimension] = source;
  }
  return { filter, sources };
}

/**
 * Project a filter that came from OUTSIDE the config schema (the board's
 * `agents.settings.notify.filter`) onto the dimensions this follower applies.
 *
 * Two deliberate refusals, both warned rather than silent: an unknown key is
 * IGNORED (the board validates its own writes, so this is a hand-edited file or
 * a newer board — either way the follower will not send a param it does not
 * understand), and an invalid value drops THAT dimension. Dropping widens the
 * read, so it is warned once, never hidden.
 *
 * `agent` is the live case: the board's validation accepts it, while the
 * follower's schema deliberately does not (its self-suppression already keys on
 * `agent`). The warning names it so nobody wonders why their board filter is
 * silent about one dimension.
 */
export function projectBoardNotificationFilter(
  raw: Record<string, string | string[]> | null | undefined,
  label = "the board's filter",
): { dims: NotificationsFilterMap; warnings: string[] } {
  const dims: NotificationsFilterMap = {};
  const warnings: string[] = [];
  if (raw === null || raw === undefined) return { dims, warnings };
  for (const [key, value] of Object.entries(raw)) {
    if (!isConfigDimension(key)) {
      warnings.push(
        `${label} names \`${key}\`, which this follower does not apply (known: ${NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.join(", ")}) — the rest still applies.`,
      );
      continue;
    }
    const list = typeof value === "string" ? [value] : value;
    const values: string[] = [];
    let bad: string | null = null;
    for (const element of list) {
      if (typeof element !== "string" || !isValidFilterElement(element)) {
        bad = invalidReason(element);
        break;
      }
      values.push(element);
    }
    if (bad !== null) {
      warnings.push(
        `${label}: \`${key}\` has an invalid value (${bad}) — dropping that dimension (the rest still applies).`,
      );
      continue;
    }
    dims[key] = values;
  }
  return { dims, warnings };
}

/**
 * Resolve the filter this follower runs with: the full ladder
 * (`flag > machine file > user file > board > shipped default`), reading and
 * validating the two files and re-validating the flags. Ordering itself lives
 * in {@link resolveNotificationFilter}, so the command that REPORTS the filter
 * and the follower that SENDS it cannot disagree.
 */
export function loadNotificationsFilter(
  projectDir: string,
  opts: {
    /**
     * `--no-filter` / `--filter-reset`. HISTORICAL NAME: it bypasses the two
     * FILES, the board rung and the shipped default — every layer except a
     * flag the operator typed (see {@link NotificationFilterLayers.bypass}).
     */
    bypassFile?: boolean;
    flags?: NotificationsFilterMap;
    /**
     * The board's value for the calling agent, already projected onto this
     * schema ({@link projectBoardNotificationFilter}). `null`/absent = the board
     * said nothing (anonymous read, project with no board, row storing none).
     */
    board?: NotificationsFilterMap | null;
  } = {},
): LoadedNotificationsFilter {
  const warnings: string[] = [];
  let userDims: NotificationsFilterMap = {};
  let machineDims: NotificationsFilterMap = {};
  if (opts.bypassFile !== true) {
    // USER FILE and MACHINE FILE are read as separate LAYERS (ticket
    // yaznp0z2g1d74t3dwtxdygdv): a dimension present in the machine file wins —
    // including an explicit `[]`, which CLEARS the user's constraint for this
    // project (that is the point of the layer). A broken user file warns once
    // and is ignored; the machine file still applies.
    const userRead = readConfigFile(
      userNotificationsFilterPath(),
      NOTIFICATIONS_USER_FILTER_LABEL,
    );
    warnings.push(...userRead.warnings);
    userDims = userRead.dims;
    const machineRead = readConfigFile(
      join(projectDir, PROTO_DIR, NOTIFICATIONS_FILTER_FILENAME),
      NOTIFICATIONS_FILTER_FILENAME,
    );
    warnings.push(...machineRead.warnings);
    machineDims = machineRead.dims;
  }
  // Flags bypass the file's validation path, so validate them here with the
  // SAME rule — one bad flag value drops that dimension, with a warning that
  // names the flag, not the file. An invalid flag does NOT fall through to a
  // lower rung: the operator asked for something specifically, and silently
  // substituting the file would answer a question they did not ask.
  const flags: NotificationsFilterMap = {};
  for (const dimension of NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS) {
    const flagValues = opts.flags?.[dimension];
    if (flagValues === undefined) continue;
    const values: string[] = [];
    let bad: string | null = null;
    for (const element of flagValues) {
      if (typeof element !== "string" || !isValidFilterElement(element)) {
        bad = invalidReason(element);
        break;
      }
      values.push(element);
    }
    if (bad !== null) {
      warnings.push(
        `--filter-${dimension} has an invalid value (${bad}) — dropping that dimension.`,
      );
      // Kept as PRESENT-BUT-EMPTY so the rung is consumed: a refused flag drops
      // its dimension, it does not fall through to the file underneath (the
      // operator asked for something specific, and answering with the stale file
      // would answer a different question).
      flags[dimension] = [];
      continue;
    }
    flags[dimension] = values;
  }
  const resolved = resolveNotificationFilter({
    flag: flags,
    machineFile: machineDims,
    userFile: userDims,
    board: opts.board ?? null,
    bypass: opts.bypassFile === true,
  });
  return { filter: resolved.filter, sources: resolved.sources, warnings };
}

/**
 * Serialise the filter onto a feed URL: ONE `append` per value per dimension,
 * so `actor: ["a","b"]` becomes `actor=a&actor=b` (OR on the wire). A blank
 * element is skipped and a dimension with nothing left emits no param at all
 * — the wire's "blank = no constraint" rule means never sending it is both
 * the same semantics and fewer bytes.
 */
export function appendNotificationsFilterParams(
  url: URL,
  filter: NotificationFilter | undefined,
): void {
  if (filter === undefined) return;
  for (const dimension of NOTIFICATION_FILTER_DIMENSIONS) {
    const raw = filter[dimension];
    if (raw === undefined) continue;
    const values = typeof raw === "string" ? [raw] : raw;
    for (const value of values) {
      if (value.trim() === "") continue;
      url.searchParams.append(dimension, value);
    }
  }
}

/**
 * One-line description of a filter map — the shape `--show` prints, and the
 * line that makes a LOSING layer visible ("the board says X" beside the file
 * that beat it). Order follows the schema so two runs compare by eye.
 */
export function describeNotificationFilter(
  filter: NotificationsFilterMap | null | undefined,
): string {
  if (filter === null || filter === undefined) return "nothing";
  const parts = NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.filter((dimension) => {
    const values = filter[dimension];
    return values !== undefined && values.length > 0;
  }).map((dimension) => `${dimension}=${(filter[dimension] as string[]).join("|")}`);
  return parts.length === 0 ? "nothing" : parts.join(", ");
}

/**
 * The honest preview line (ticket za93ov003x6rbqv2xy9detoo):
 * `filters: <dim=v, dim=v|v> · N events in window, M delivered, K filtered`.
 *
 * `N = count + filteredCount` is the since-window this read accounted for,
 * `M = count` is the page the server handed back, `K = filteredCount` is the
 * server's own drop count (the follower NEVER filters after the fact, so K is
 * the server's truth, not a client tally). `|` joins OR-values within a
 * dimension; `, ` separates dimensions.
 */
export function renderNotificationsFilterPreview(
  filter: NotificationFilter,
  answer: { count: number; filteredCount: number },
  /**
   * Where each dimension came from, when the caller knows. A dimension that
   * came from the SHIPPED default is left out of the one-liner (owner,
   * 2026-12-07): the default is what happens when you say nothing, so
   * announcing it every run is noise. `vibeflow notifications filter` still
   * shows it, labelled `shipped`, because that command exists to explain the
   * effective rule.
   */
  sources?: Partial<Record<string, NotificationFilterSource>>,
): string {
  const described = NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.filter(
    (dimension) => {
      const raw = filter[dimension];
      if (raw === undefined) return false;
      if (sources?.[dimension] === "shipped") return false;
      const values = typeof raw === "string" ? [raw] : raw;
      return values.some((value) => value.trim() !== "");
    },
  )
    .map((dimension) => {
      const raw = filter[dimension]!;
      const values = (typeof raw === "string" ? [raw] : raw).filter(
        (value) => value.trim() !== "",
      );
      return `${dimension}=${values.join("|")}`;
    })
    .join(", ");
  const windowSize = answer.count + answer.filteredCount;
  return `filters: ${described} · ${windowSize} events in window, ${answer.count} delivered, ${answer.filteredCount} filtered`;
}
