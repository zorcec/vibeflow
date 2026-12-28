/**
 * Deep-link parsing for the v2 local board route `/v2/kanban`.
 *
 * Supported forms:
 * - `/v2/kanban/<task-id>[/<tab>]` (tab: details | activity | files)
 * - `/v2/kanban?task=<task-id>[&tab=<tab>]`
 * - legacy `#task-<task-id>` hash
 *
 * Task ids are the local store's 8- or 30-char hex ids. Unknown segments fall
 * back to the board so a stale link never blanks the route.
 */
import type { V2PanelSection } from "@vibeflow-tools/ui/v2/kanban";

const TAB_TO_SLUG: Record<V2PanelSection, string> = {
  details: "details",
  activity: "activity",
  files: "files",
};

const SLUG_TO_TAB: Record<string, V2PanelSection> = {
  details: "details",
  activity: "activity",
  comments: "activity",
  files: "files",
};

const TASK_ID_RE = /^(?:[a-f0-9]{8}|[a-f0-9]{30})$/i;

export interface V2DeepLink {
  taskId: string;
  tab: V2PanelSection;
}

export function parseV2DeepLink(
  pathname: string,
  search = "",
  hash = "",
): V2DeepLink | null {
  const segs = pathname.split("/").filter((segment) => segment.length > 0);
  if (segs[0] === "v2" && segs[1] === "kanban") {
    const rawId = segs[2] ?? "";
    if (TASK_ID_RE.test(rawId) && segs.length <= 4) {
      const rawTab = (segs[3] ?? "").toLowerCase();
      return {
        taskId: rawId.toLowerCase(),
        tab: rawTab ? SLUG_TO_TAB[rawTab] ?? "details" : "details",
      };
    }
  }
  const params = new URLSearchParams(search);
  const queryId = params.get("task") ?? params.get("taskId") ?? "";
  if (queryId && TASK_ID_RE.test(queryId)) {
    const rawTab = (params.get("tab") ?? "").toLowerCase();
    return {
      taskId: queryId.toLowerCase(),
      tab: rawTab ? SLUG_TO_TAB[rawTab] ?? "details" : "details",
    };
  }
  const hashMatch = /^#task-([a-f0-9]{8}|[a-f0-9]{30})$/i.exec(hash);
  if (hashMatch) {
    return { taskId: hashMatch[1].toLowerCase(), tab: "details" };
  }
  return null;
}

export function v2TaskPanelUrl(
  taskId: string,
  tab: V2PanelSection = "details",
): string {
  return tab === "details"
    ? `/v2/kanban/${taskId}`
    : `/v2/kanban/${taskId}/${TAB_TO_SLUG[tab]}`;
}

export const V2_BOARD_PATH = "/v2/kanban";
