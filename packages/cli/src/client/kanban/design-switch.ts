/**
 * Classic/v2 board switch helpers for the local CLI board.
 *
 * One place owns the URL mapping in both directions and the privacy-safe
 * telemetry call. The mapping preserves the query string (for example `?board=`)
 * and any non-task hash, converts path task deep links to the equivalent
 * route on the other design, and drops a duplicate `#task-<id>` hash when the
 * path already names the same task (legacy would otherwise let the hash
 * override the path tab).
 */

export type KanbanDesign = "legacy" | "v2";

export const KANBAN_DESIGN_SWITCH_ENDPOINT = "/api/client-kanban-switch";

const LEGACY_TASK_ID_RE = /^[a-f0-9]{30}$/i;

type LegacyPanelTab = "details" | "activity" | "files";

const LEGACY_TAB_ALIASES: Record<string, LegacyPanelTab> = {
  details: "details",
  activity: "activity",
  comments: "activity",
  files: "files",
};

function canonicalTab(raw: string | undefined): LegacyPanelTab {
  return (raw ? LEGACY_TAB_ALIASES[raw.toLowerCase()] : undefined) ?? "details";
}

function splitSearch(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}

function joinSearch(params: URLSearchParams): string {
  const value = params.toString();
  return value ? `?${value}` : "";
}

/** Parse `/kanban/<30-hex-id>[/<tab>]` (canonical local deep link). */
function parseLegacyTaskPath(pathname: string): {
  taskId: string;
  tab: LegacyPanelTab;
} | null {
  const segs = pathname.split("/").filter((segment) => segment.length > 0);
  if (segs[0] !== "kanban" || segs.length < 2 || segs.length > 3) return null;
  const taskId = segs[1] ?? "";
  if (!LEGACY_TASK_ID_RE.test(taskId)) return null;
  return {
    taskId: taskId.toLowerCase(),
    tab: canonicalTab(segs[2]),
  };
}

/** Parse `/v2/kanban/<id>[/<tab>]` (local v2 path deep link). */
function parseV2TaskPath(pathname: string): {
  taskId: string;
  tab: LegacyPanelTab;
} | null {
  const segs = pathname.split("/").filter((segment) => segment.length > 0);
  if (segs[0] !== "v2" || segs[1] !== "kanban") return null;
  const taskId = segs[2] ?? "";
  if (!LEGACY_TASK_ID_RE.test(taskId) || segs.length > 4) return null;
  return {
    taskId: taskId.toLowerCase(),
    tab: canonicalTab(segs[3]),
  };
}

/** Legacy `/kanban` URL -> new `/v2/kanban` URL, preserving board/query/task. */
export function legacyToV2Href(
  pathname: string,
  search = "",
  hash = "",
): string {
  const task = parseLegacyTaskPath(pathname);
  let nextPath = "/v2/kanban";
  let nextHash = hash;
  if (task) {
    nextPath += `/${task.taskId}${task.tab === "details" ? "" : `/${task.tab}`}`;
    if (hash.toLowerCase() === `#task-${task.taskId}`) nextHash = "";
  }
  return `${nextPath}${search}${nextHash}`;
}

/** New `/v2/kanban` URL -> legacy `/kanban` URL, preserving board/query/task. */
export function v2ToLegacyHref(
  pathname: string,
  search = "",
  hash = "",
): string {
  let task = parseV2TaskPath(pathname);
  const params = splitSearch(search);
  if (!task) {
    const queryTask = (
      params.get("task") ??
      params.get("taskId") ??
      ""
    ).toLowerCase();
    if (LEGACY_TASK_ID_RE.test(queryTask)) {
      task = {
        taskId: queryTask,
        tab: canonicalTab(params.get("tab") ?? undefined),
      };
    }
  }
  if (task) {
    params.delete("task");
    params.delete("taskId");
    params.delete("tab");
  }
  let nextPath = "/kanban";
  let nextHash = hash;
  if (task) {
    nextPath += `/${task.taskId}${task.tab === "details" ? "" : `/${task.tab}`}`;
    if (hash.toLowerCase() === `#task-${task.taskId}`) nextHash = "";
  }
  return `${nextPath}${joinSearch(params)}${nextHash}`;
}

/**
 * Fire-and-forget switch telemetry. The local endpoint enforces the existing
 * CLI telemetry opt-out/privacy policy and drops everything except the fixed
 * `from`/`to` pair. Failures never block the navigation.
 */
export function reportKanbanDesignSwitch(
  from: KanbanDesign,
  to: KanbanDesign,
): void {
  void (async () => {
    try {
      await fetch(KANBAN_DESIGN_SWITCH_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
        keepalive: true,
      });
    } catch {
      /* telemetry must never break the switch */
    }
  })();
}
