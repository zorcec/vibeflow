import React from "react";
import { createPortal } from "react-dom";
import type {
  Task,
  TaskStatus,
  PanelState,
  AppSettings,
} from "@vibeflow-tools/ui/kanban";
import {
  KanbanHeader as Header,
  KanbanBoard,
  COLUMNS,
  DetailPanel,
  FilterBar,
  SettingsModal,
  FilePreviewModal,
  computeReorder,
  compareTaskOrder,
  computeTreeReorder,
  maxSortKey,
  formatBoardTitle,
  HeaderActionButton,
  getDescendants,
  applyInitialTheme,
  mergeTaskFromPayload,
  commentListSignature,
  diffTaskFields,
  verifyFoldedIntoStatusMove,
  filterTasksByQuery,
  matchesTaskTypeFilter,
  shouldAutoOpenSettings,
  markOnboarded,
  useDebouncedValue,
} from "@vibeflow-tools/ui/kanban";
import type { FilterState } from "@vibeflow-tools/ui/kanban";
import { KANBAN_FONT_STACK } from "@vibeflow-tools/ui/kanban";
import { api } from "./api.js";
import {
  parseKanbanDeepLink,
  panelHistoryKey,
  taskPanelUrl,
} from "./deep-link.js";
import { captureAndStoreBaseline } from "../shared/baseline-capture.js";
import { WhatsNewModal } from "./WhatsNewModal.js";
import { ThemeSwitcher, themeSwitcherTab } from "./components/ThemeSwitcher.js";
import { DeleteConfirmDialog } from "@vibeflow-tools/ui/kanban";
import {
  AGENT_CHAT_DOCK_WIDTH,
  AgentStreamChat,
  openStreamChat,
  queuedTicketCount,
  TeamPanel,
  useAgents,
  useFrontDoorAgent,
  useLiveSessions,
} from "@vibeflow-tools/ui/kanban";
import type { ChatTransport } from "@vibeflow-tools/ui/kanban";
import { createLocalStreamTransport } from "./stream-transport.js";
import {
  fetchChangelogSections,
  markVersionSeen,
  readStoredVersion,
  shouldShowWhatsNew,
  type ChangelogSection,
} from "./whats-new.js";
import {
  legacyToV2Href,
  reportKanbanDesignSwitch,
} from "./design-switch.js";

// SAFETY: __SAAS_MODE__ is injected by the CLI build to switch UI behavior.
const SAAS_MODE =
  (window as unknown as { __SAAS_MODE__?: boolean }).__SAAS_MODE__ ?? false;
// SAFETY: __BOARD_URL__ is injected by the CLI build to point to the target page.
const BOARD_URL =
  (window as unknown as { __BOARD_URL__?: string }).__BOARD_URL__ ?? "";
// SAFETY: __VIBEFLOW_DEV__ is injected by the CLI dev shell.
const DEV_MODE =
  (window as unknown as { __VIBEFLOW_DEV__?: boolean }).__VIBEFLOW_DEV__ === true;
// SAFETY: __BOARD_NAME__ is injected by the CLI server into the kanban HTML.
const BOARD_NAME =
  (window as unknown as { __BOARD_NAME__?: string }).__BOARD_NAME__ ?? "";
// SAFETY: __IS_ADMIN__ is injected by the CLI server into the kanban HTML.
const IS_ADMIN =
  (window as unknown as { __IS_ADMIN__?: boolean }).__IS_ADMIN__ ?? false;
// SAFETY: __CLI_VERSION__ is injected by the CLI server into the kanban HTML.
const CLI_VERSION =
  (window as unknown as { __CLI_VERSION__?: string }).__CLI_VERSION__ ?? "";
// SAFETY: __VIBEFLOW_USER__ is injected by the CLI server into the kanban HTML
// (process.env.USER ?? USERNAME) so per-user task state matches the CLI writer.
// Ticket 47df2128: the static website demo mounts this same App with no server
// injection — fall back to a stable anonymous id so the children chip (and the
// unread dot) keeps working instead of hitting the empty-id silent no-op below.
const CURRENT_USER_ID =
  (window as unknown as { __VIBEFLOW_USER__?: string }).__VIBEFLOW_USER__ ||
  "local-viewer";
// The local board has no accounts: every subscriber row carries user "local"
// (packages/cli/src/server/server.ts), which is the viewer label send-to-agent
// scopes against.
const LOCAL_SUBSCRIBER_USER = "local";

function LegacyDesignSwitchBanner({ href }: { href: string }) {
  const [dismissed, setDismissed] = React.useState(false);
  if (dismissed) return null;
  return (
    <div
      id="design-switch-banner"
      className="kb-design-switch-banner"
      role="region"
      aria-label="New board design"
    >
      <div className="kb-design-switch-banner-text">
        <strong className="kb-design-switch-banner-title">
          New board design available
        </strong>
        <span className="kb-design-switch-banner-copy">
          Try the redesigned board with a cleaner layout.
        </span>
      </div>
      <a
        id="design-switch-banner-link"
        className="kb-design-switch-banner-link"
        href={href}
        onClick={() => reportKanbanDesignSwitch("legacy", "v2")}
      >
        Try the new board
      </a>
      <button
        id="design-switch-banner-dismiss"
        type="button"
        className="kb-design-switch-banner-dismiss"
        aria-label="Dismiss new board notice"
        title="Dismiss"
        onClick={() => setDismissed(true)}
      >
        ×
      </button>
    </div>
  );
}

function OnlineModeOverlay({ onClose }: { onClose?: () => void }) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(5, 8, 18, 0.72)",
        backdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        fontFamily: KANBAN_FONT_STACK,
      }}
    >
      <div
        style={{
          background: "#101827",
          border: "1px solid rgba(255,255,255,0.07)",
          borderRadius: 24,
          maxWidth: 380,
          width: "100%",
          boxShadow:
            "0 0 0 1px rgba(59,130,246,0.07), 0 40px 80px rgba(0,0,0,0.75)",
          overflow: "hidden",
          position: "relative",
        }}
      >
        {/* Top accent line */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: "20%",
            right: "20%",
            height: 1,
            background:
              "linear-gradient(90deg, transparent, rgba(59,130,246,0.5), transparent)",
          }}
        />

        {/* Hero */}
        <div
          style={{
            padding: "36px 36px 20px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
          }}
        >
          {/* Brand icon */}
          <div
            style={{
              position: "relative",
              width: 52,
              height: 52,
              marginBottom: 22,
            }}
          >
            <svg
              width="52"
              height="52"
              viewBox="0 0 18 18"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect width="18" height="18" rx="4" fill="#2563eb" />
              <rect
                x="2.5"
                y="5"
                width="2"
                height="8"
                rx="1"
                fill="white"
                opacity="0.7"
              />
              <rect x="6.5" y="2" width="2" height="14" rx="1" fill="white" />
              <rect
                x="10.5"
                y="6"
                width="2"
                height="6"
                rx="1"
                fill="white"
                opacity="0.7"
              />
              <rect
                x="14.5"
                y="4"
                width="2"
                height="10"
                rx="1"
                fill="white"
                opacity="0.85"
              />
            </svg>
          </div>

          <h1
            style={{
              fontSize: 18,
              fontWeight: 700,
              color: "#f1f5f9",
              letterSpacing: "-0.3px",
              margin: "0 0 7px",
            }}
          >
            Online Mode Active
          </h1>
          <p
            style={{
              fontSize: 12,
              color: "rgba(255,255,255,0.36)",
              lineHeight: 1.5,
              margin: 0,
            }}
          >
            Connected to{" "}
            <strong
              style={{ color: "rgba(255,255,255,0.55)", fontWeight: 500 }}
            >
              {BOARD_NAME || "Vibeflow Online"}
            </strong>
          </p>
        </div>

        {/* Actions */}
        <div
          style={{
            padding: "20px 24px 28px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {BOARD_URL && (
            <a
              href={BOARD_URL}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 9,
                padding: 14,
                background: "#2563eb",
                border: "none",
                borderRadius: 12,
                color: "#fff",
                fontSize: 14,
                fontWeight: 600,
                cursor: "pointer",
                textDecoration: "none",
                letterSpacing: "-0.1px",
                transition: "background 0.15s, transform 0.1s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "#3b82f6";
                e.currentTarget.style.transform = "translateY(-1px)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "#2563eb";
                e.currentTarget.style.transform = "none";
              }}
            >
              Open Web App →
            </a>
          )}

        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 24px 20px",
          }}
        >
          {IS_ADMIN && onClose && (
            <button
              onClick={onClose}
              style={{
                fontSize: 11,
                color: "rgba(255,255,255,0.2)",
                background: "none",
                border: "none",
                cursor: "pointer",
                textDecoration: "underline",
                textUnderlineOffset: 2,
                transition: "color 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "rgba(255,255,255,0.45)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "rgba(255,255,255,0.2)";
              }}
            >
              Dismiss (admin)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "Todo",
  "in-progress": "In Progress",
  review: "Review",
  done: "Done",
};

interface StatusEntry {
  taskId: string;
  field: string;
  from: string;
  to: string;
  /** Tags only (59f91dc0): actual added/removed tags recorded at diff time. */
  added?: string[];
  removed?: string[];
  actor: string;
  timestamp: string;
  source?: "cli" | "web";
  /** Status key the transition landed in — the verdict lane gate reads it. */
  toStatus?: TaskStatus;
  /** Task's tri-state verdict at transition time; absent = carried none. */
  verified?: boolean;
}

function buildTaskSummary(
  tasks: Task[],
  _visibleCols: TaskStatus[],
  search: string,
): string {
  // 46e05c7b: same shared predicate the board/list filter on, so the
  // header "N of M tasks" count can never disagree with the board list.
  const filtered = filterTasksByQuery(tasks, search);
  if (search) return `${filtered.length} of ${tasks.length} tasks`;
  const open = filtered.filter((t) => t.status !== "done").length;
  const wip = filtered.filter((t) => t.status === "in-progress").length;
  const rev = filtered.filter((t) => t.status === "review").length;
  return `${open} open · ${wip} in-progress · ${rev} in review`;
}

export function App() {
  return <BoardApp />;
}

/**
 * The LOCAL board's footer slot in the shared Team panel (ticket qns74pma).
 *
 * The panel is the SAME component on both boards; the only per-host difference
 * is this slot. A local board runs one orchestrator + one worker, so a full team
 * is the online board's job — one line, no hype, one link, and no modal: the
 * panel is exactly where the cap gets questioned, so it is where it is answered.
 */
function LocalTeamAd(): React.ReactElement {
  return (
    <p
      style={{
        margin: "10px 0 0",
        fontSize: 10.5,
        lineHeight: 1.5,
        color: "var(--t-text-faint)",
      }}
    >
      one orchestrator + one worker here; the online board runs a full team —{" "}
      <a
        href="https://app.vibeflow.tools"
        target="_blank"
        rel="noreferrer"
        style={{ color: "var(--t-agent)" }}
      >
        app.vibeflow.tools
      </a>
    </p>
  );
}

function BoardApp() {
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [overlayDismissed, setOverlayDismissed] = React.useState(false);
  const [panelState, setPanelState] = React.useState<PanelState>({
    open: false,
    task: null,
    tab: "details",
  });
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  // The Team panel (ADR-0009; ticket qns74pma) — the SAME shared component the
  // hosted board renders, over the same `/api/v0/agents` endpoint. The only
  // local-only part is the footer slot: this board advertises the online one.
  const [teamOpen, setTeamOpen] = React.useState(false);
  const [whatsNew, setWhatsNew] = React.useState<{
    open: boolean;
    startMode: "whatsnew" | "full";
    sections: ChangelogSection[];
    version: string;
    sinceVersion: string | null;
  }>({
    open: false,
    startMode: "whatsnew",
    sections: [],
    version: "",
    sinceVersion: null,
  });
  const [filePreview, setFilePreview] = React.useState({
    open: false,
    name: "",
    url: "",
  });
  const [panelWidth, setPanelWidth] = React.useState(420);
  // Agent streaming chat (child 5): board-scoped, opened by clicking an agent —
  // the Team panel's chat button or the header's front-door chip — never from a
  // task panel. `null` = closed.
  const [streamChat, setStreamChat] = React.useState<{
    agent: string;
    chatId: string;
    since: number;
    /** Absent = yes (older board); false = the agent opted out of input. */
    input?: boolean;
  } | null>(null);
  const [chatRefusal, setChatRefusal] = React.useState<string | null>(null);
  const [panelFullscreen, setPanelFullscreen] = React.useState(false);
  const [isResizingPanel, setIsResizingPanel] = React.useState(false);
  // 46e05c7b: the input echoes instantly (searchInput) while the board,
  // list, and header count filter on the debounced value — one re-render
  // per typing pause instead of one per keystroke (see SEARCH_DEBOUNCE_MS).
  const [searchInput, setSearchInput] = React.useState("");
  const searchQuery = useDebouncedValue(searchInput);
  const [visibleCols, setVisibleCols] = React.useState<TaskStatus[]>(
    COLUMNS.map((c) => c.id),
  );
  const [filterState, setFilterState] = React.useState<FilterState>({
    status: "all",
    component: null,
    type: null,
    user: null,
    tags: [],
  });
  const [projectName, setProjectName] = React.useState("Proto Board");
  // Resolved `/api/project` name only — null until real metadata lands so the
  // header placeholder ("Proto Board") never reaches the browser-tab title.
  const [resolvedProjectName, setResolvedProjectName] = React.useState<
    string | null
  >(null);
  React.useEffect(() => {
    document.title = formatBoardTitle(resolvedProjectName, { dev: DEV_MODE });
  }, [resolvedProjectName]);
  const [wsConnected, setWsConnected] = React.useState(false);
  const [hadWsConnection, setHadWsConnection] = React.useState(false);
  const [gitUserName, setGitUserName] = React.useState("You");
  const [githubUrl, setGithubUrl] = React.useState<string | null>(null);
  const [appSettings, setAppSettings] = React.useState<AppSettings>({});
  const wsRef = React.useRef<WebSocket | null>(null);
  const wsRetryRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRetryAttemptRef = React.useRef<number>(0);
  const consumedHashTaskRef = React.useRef<string | null>(null);
  // Last path-based deep link (`<task-id>:<tab>`) the panel was synced
  // from or to. Guards the URL-open effect below so routine task-list
  // updates never yank the tab out from under an already-open panel;
  // browser navigation (popstate/hashchange) resets it to null.
  const consumedPathRef = React.useRef<string | null>(null);
  // Current panel tab for the URL-open effect (it closes over the first
  // render through `tasks`, so state would read stale without the ref).
  const panelTabRef = React.useRef<PanelState["tab"]>("details");
  React.useEffect(() => {
    panelTabRef.current = panelState.tab;
  }, [panelState.tab]);
  // Navigation history for task-ref jumping (supports browser back + UI back button).
  const [navHistory, setNavHistory] = React.useState<Task[]>([]);
  const suppressHistoryPushRef = React.useRef(false);
  // Keep a ref to latest tasks that WS handlers can read without stale closure.
  const tasksRef = React.useRef<Task[]>([]);
  // Delete confirmation dialog state
  const [deleteConfirm, setDeleteConfirm] = React.useState<{
    taskId: string;
    taskTitle: string;
    childCount: number;
  } | null>(null);
  // In-session log of status changes for the detail panel activity tab.
  const [statusChangeLog, setStatusChangeLog] = React.useState<StatusEntry[]>(
    [],
  );
  // Version counters the open detail panel watches to refetch its
  // comments/files without a reload (949e7c0a: file add/remove traces
  // must appear live). Bumped from the WS handler below, not from local
  // actions — those refetch through their own call sites.
  const [fileVersion, setFileVersion] = React.useState(0);
  const [commentVersion, setCommentVersion] = React.useState(0);
  // Latest open-panel task id for the WS handler (connectWs closes over
  // the first render, so state would read stale without the ref).
  const panelTaskIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    panelTaskIdRef.current = panelState.task?.id ?? null;
  }, [panelState.task?.id]);
  // Coalesced panel refetch requests (ticket d4c533f9): a burst of WS
  // frames within one tick (file op + its system trace, watcher echo)
  // must produce ONE refetch round, not one per frame. Parts accumulate
  // in the ref; the scheduled flush bumps each requested version once.
  const pendingPanelPartsRef = React.useRef<{ comments: boolean; files: boolean }>({
    comments: false,
    files: false,
  });
  const panelFlushTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const requestPanelRefresh = React.useCallback(
    (parts: ReadonlyArray<string>) => {
      let wanted = false;
      for (const part of parts) {
        if (part === "comments") {
          pendingPanelPartsRef.current.comments = true;
          wanted = true;
        } else if (part === "files") {
          pendingPanelPartsRef.current.files = true;
          wanted = true;
        }
        // "task" (screenshot set/clear) needs no panel fetch: the board
        // list reload below already carries the new task fields.
      }
      if (!wanted || panelFlushTimerRef.current) return;
      panelFlushTimerRef.current = setTimeout(() => {
        panelFlushTimerRef.current = null;
        const pending = pendingPanelPartsRef.current;
        pendingPanelPartsRef.current = { comments: false, files: false };
        if (pending.comments) setCommentVersion((v) => v + 1);
        if (pending.files) setFileVersion((v) => v + 1);
      }, 0);
    },
    [],
  );

  // Load initial data
  React.useEffect(() => {
    void loadTasks();
    void loadMeta();
    void loadAppSettings();
    void loadGithubUrl();
    void checkWhatsNew();
    connectWs();
    return () => {
      if (wsRetryRef.current) clearTimeout(wsRetryRef.current);
      wsRef.current?.close();
    };
  }, []);

  React.useEffect(() => {
    applyInitialTheme();
  }, []);

  // First-run tour (ticket eajggnmjdyq226kzfn7yk3mw): a fresh board with
  // no tasks opens settings automatically so the review-gate defaults
  // (verification verdict + comment on review) are seen, not silent. The
  // flag is written on the auto-open itself — later visits never re-open.
  // No local-vs-online sections exist in this (public) settings modal;
  // that split lives in the private repo, so it is noted, not built, here.
  React.useEffect(() => {
    if (
      shouldAutoOpenSettings(window.localStorage, {
        isLoading,
        taskCount: tasks.length,
        settingsOpen,
      })
    ) {
      markOnboarded(window.localStorage);
      setSettingsOpen(true);
    }
    // Keyed on the load finishing + task count + open state: after the
    // first auto-open the flag is set, so later runs stay closed.
  }, [isLoading, tasks.length, settingsOpen]);

  // Deep links into a task: path-based `/kanban/<task-id>[/<tab>]`
  // (canonical, shareable — `/activity` opens the Activity tab, `/files`
  // the Files tab, `/details` or no suffix the Details tab) plus the
  // legacy `#task-<id>` hash from markdown references in
  // comments/descriptions. The path wins when both name a task.
  // Only full 30-char hex task IDs are supported (short 8-char prefixes removed).
  // Navigation history is maintained for the back button.
  React.useEffect(() => {
    function applyTaskTarget(task: Task, tab: PanelState["tab"]) {
      // Push current task to nav history (unless we're going back)
      if (suppressHistoryPushRef.current) {
        setPanelState((prev) => ({ ...prev, open: true, task, tab }));
      } else {
        setPanelState((prev) => {
          if (prev.task && prev.task.id !== task.id) {
            setNavHistory((h) => [...h, prev.task!]);
          }
          return { ...prev, open: true, task, tab };
        });
      }
      suppressHistoryPushRef.current = false;
    }

    function openTaskFromUrl() {
      // A `#task-<id>` reference link is an EXPLICIT in-page navigation and must
      // outrank the path deep link. The panel keeps the address bar in sync with
      // whatever is open (`/kanban/<id>`), so clicking a ref while a task is
      // open used to fall through to the path branch and re-apply the CURRENT
      // task — the click appeared to do nothing (measured: the panel title never
      // left "Task Alpha"). Consuming the hash first restores ref navigation;
      // the sync effect then rewrites the path to the new task.
      const hashMatch = window.location.hash.match(/^#task-([a-f0-9]{30})$/i);
      if (hashMatch) {
        const refId = hashMatch[1].toLowerCase();
        if (consumedHashTaskRef.current !== refId) {
          const refTask = tasks.find((t) => t.id.toLowerCase() === refId);
          if (refTask) {
            consumedHashTaskRef.current = refId;
            applyTaskTarget(refTask, "details");
            // Drop the hash once consumed. Leaving `#task-X` in the URL
            // alongside `/kanban/Y` gives the address bar two disagreeing
            // sources of truth, and the back stack then re-reads the stale
            // hash on the next navigation (measured: multi-level jumping
            // A -> B -> A mis-sequenced its history). The path stays the
            // single source, which the sync effect keeps current.
            window.history.replaceState(
              null,
              "",
              taskPanelUrl(refTask.id, "details"),
            );
            return;
          }
        }
      }

      // Canonical path link: /kanban/<id>[/<tab>].
      const deep = parseKanbanDeepLink(window.location.pathname);
      if (deep) {
        const key = panelHistoryKey(deep.taskId, deep.tab);
        if (consumedPathRef.current === key) return;
        const task = tasks.find((t) => t.id.toLowerCase() === deep.taskId);
        if (!task) return;
        // An already-open task owns its tab — in-panel tab switches write
        // the URL through the sync effect below. Only browser navigation
        // (which resets the consumed marker) may retarget its tab.
        if (
          consumedPathRef.current !== null &&
          panelTaskIdRef.current?.toLowerCase() === deep.taskId &&
          panelTabRef.current !== deep.tab
        )
          return;
        consumedPathRef.current = key;
        consumedHashTaskRef.current = null;
        applyTaskTarget(task, deep.tab);
        return;
      }
      // Legacy hash link (no path target on this page).
      const m = window.location.hash.match(/^#task-([a-f0-9]{30})$/i);
      if (!m) {
        consumedHashTaskRef.current = null;
        return;
      }
      const refId = m[1].toLowerCase();
      if (consumedHashTaskRef.current === refId) return;
      const task = tasks.find((t) => t.id.toLowerCase() === refId);
      if (!task) return;
      consumedHashTaskRef.current = refId;
      applyTaskTarget(task, "details");
    }

    openTaskFromUrl();
    const onUrlChange = () => {
      // Browser back/forward is a new navigation intent: a plain board URL
      // closes the panel, a task URL opens it.
      consumedPathRef.current = null;
      consumedHashTaskRef.current = null;
      if (
        !parseKanbanDeepLink(window.location.pathname) &&
        !window.location.hash
      ) {
        setPanelState((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }
      openTaskFromUrl();
    };
    window.addEventListener("popstate", onUrlChange);
    window.addEventListener("hashchange", onUrlChange);
    return () => {
      window.removeEventListener("popstate", onUrlChange);
      window.removeEventListener("hashchange", onUrlChange);
    };
  }, [tasks]);

  // Keep the address bar in sync with the open panel so a task URL is
  // shareable and a reload reopens the same task + tab. replaceState, not
  // pushState: opening cards never added history entries before (the hash
  // was read-only), so browser Back still leaves the board as it used to.
  React.useEffect(() => {
    if (panelState.open && panelState.task) {
      const want = taskPanelUrl(panelState.task.id, panelState.tab);
      if (window.location.pathname !== want) {
        consumedPathRef.current = panelHistoryKey(
          panelState.task.id,
          panelState.tab,
        );
        window.history.replaceState(null, "", want);
      }
      return;
    }
    // Panel closed: canonical board URL — but never clobber a deep link
    // that has not been consumed yet (initial load before tasks arrive).
    if (
      parseKanbanDeepLink(window.location.pathname) &&
      !consumedPathRef.current
    )
      return;
    if (
      window.location.pathname !== "/kanban" &&
      window.location.pathname !== "/kanban/"
    ) {
      window.history.replaceState(null, "", "/kanban");
    }
  }, [panelState.open, panelState.task?.id, panelState.tab]);

  // Keyboard shortcuts
  // Sync open panel task with live task updates (e.g. tag additions, status changes)
  React.useEffect(() => {
    if (!panelState.open || !panelState.task) return;
    const updated = tasks.find((t) => t.id === panelState.task!.id);
    if (!updated) return;
    const current = panelState.task;
    const changed = (Object.keys(updated) as (keyof typeof updated)[]).some(
      (k) => updated[k] !== current[k],
    );
    if (changed) setPanelState((prev) => ({ ...prev, task: updated }));
  }, [tasks, panelState.open, panelState.task?.id]);

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        (e.target as HTMLElement)?.isContentEditable;
      if (e.key === "Escape") {
        if (filePreview.open) {
          setFilePreview((p) => ({ ...p, open: false }));
          return;
        }
        if (panelState.open) {
          setPanelState((p) => ({ ...p, open: false }));
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
      }
      if (inInput) return;
      if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        (
          document.getElementById(
            "header-shortcuts-hint",
          ) as HTMLButtonElement | null
        )?.click();
      }
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === "n" || e.key === "N")
      ) {
        e.preventDefault();
        openPanel(null, "details");
      }
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === "f" || e.key === "F")
      ) {
        e.preventDefault();
        const searchInput = document.getElementById(
          "global-search",
        ) as HTMLInputElement | null;
        searchInput?.focus();
        searchInput?.select();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filePreview.open, panelState.open, settingsOpen]);

  function appendStatusChange(
    taskId: string,
    fromStatus: TaskStatus,
    toStatus: TaskStatus,
    actor: string,
    source?: "cli" | "web",
    verified?: boolean,
  ) {
    const timestamp = new Date().toISOString();
    const from = STATUS_LABELS[fromStatus] ?? fromStatus;
    const to = STATUS_LABELS[toStatus] ?? toStatus;
    const recent = Date.now() - 3000;
    setStatusChangeLog((prev) => {
      const duplicate = prev.some(
        (e) =>
          e.taskId === taskId &&
          e.to === to &&
          new Date(e.timestamp).getTime() > recent,
      );
      if (duplicate) return prev;
      return [
        ...prev,
        {
          taskId,
          field: "status",
          from,
          to,
          actor,
          timestamp,
          source,
          toStatus,
          verified,
        },
      ].slice(-500);
    });
  }

  // Own-patch recency gate (3647a471): our REST PATCH echoes back through
  // WS (direct broadcast + file watcher with source:"cli") within ~1s.
  // DetailPanel already recorded these fields locally, so the echo must not
  // append a second row. Peers never appear here — only our own patchTask.
  const lastOwnPatchRef = React.useRef<{ taskId: string; at: number } | null>(
    null,
  );

  // Remote field-change entries for the detail-pane feed (3647a471): the
  // same minimal shape DetailPanel records locally (field/from/to via the
  // shared diffTaskFields), so a peer or agent/MCP write reads exactly like
  // a UI write. Dedupe is actor-agnostic on task+field+to within 3s — the
  // same tradeoff the status path above already accepts.
  function appendFieldChange(
    taskId: string,
    field: string,
    from: string,
    to: string,
    actor: string,
    source?: "cli" | "web",
    tagDiff?: { added: string[]; removed: string[] },
  ) {
    if (from === to) return;
    const timestamp = new Date().toISOString();
    const recent = Date.now() - 3000;
    const own = lastOwnPatchRef.current;
    if (own && own.taskId === taskId && Date.now() - own.at < 3000) return;
    setStatusChangeLog((prev) => {
      const duplicate = prev.some(
        (e) =>
          e.taskId === taskId &&
          e.field === field &&
          e.to.toLowerCase() === to.toLowerCase() &&
          new Date(e.timestamp).getTime() > recent,
      );
      if (duplicate) return prev;
      return [
        ...prev,
        {
          taskId,
          field,
          from,
          to,
          // 59f91dc0: tags carry the actual diff recorded at the source.
          ...(tagDiff
            ? { added: tagDiff.added, removed: tagDiff.removed }
            : {}),
          actor,
          timestamp,
          source,
        },
      ].slice(-500);
    });
  }

  async function loadTasks() {
    try {
      const data = await api.getTasks();
      tasksRef.current = data.tasks ?? [];
      setTasks(data.tasks ?? []);
    } catch {
      /* keep the previous list — polling/WS fallback retries the load */
    } finally {
      setIsLoading(false);
    }
  }

  const upsertTaskFromWs = React.useCallback(
    (
      incoming: Record<string, unknown>,
      actor?: string,
      source?: "cli" | "web",
    ) => {
      const id = String(incoming.id ?? "");
      if (!id) return;
      const newStatus = incoming.status
        ? (String(incoming.status) as TaskStatus)
        : undefined;

      // Cascade done: when the server sends cascadedDescendants (parent moved
      // to done), update children's status in the same state batch.
      const cascadedDescendants = Array.isArray(incoming.cascadedDescendants)
        ? (incoming.cascadedDescendants as Array<Record<string, unknown>>)
        : [];

      // Detect status change from remote WS event before updating state
      const prevTask = tasksRef.current.find((t) => t.id === id);
      // 3647a471: non-status details fields diff the same way, through the
      // shared differ so the wording matches the local entries exactly.
      // (The differ never emits status — appendStatusChange above owns it
      // with its verdict/toStatus styling — and folds branch into it.)
      if (prevTask) {
        const existing = tasksRef.current.find((t) => t.id === id);
        const mapped = mergeTaskFromPayload(incoming, existing);
        // be6d45fa: a save that moves into a verdict lane while setting
        // the verdict reads as ONE event — the status entry below owns
        // the Pass/Fail card, so the companion `verify` row is skipped.
        // Every other shape keeps its row (the shared predicate pins the
        // gate); in particular a standalone `--set-verify` with no move
        // still records its `verify` row.
        const foldVerify = verifyFoldedIntoStatusMove(prevTask, mapped);
        for (const change of diffTaskFields(prevTask, mapped)) {
          if (change.field === "verify" && foldVerify) continue;
          appendFieldChange(
            id,
            change.field,
            change.from,
            change.to,
            actor ?? "Someone",
            source,
            // 59f91dc0: tags carry the actual added/removed arrays the
            // shared differ recorded (comma-safe); other fields pass none.
            change.field === "tags" && change.added && change.removed
              ? { added: change.added, removed: change.removed }
              : undefined,
          );
        }
      }
      if (newStatus && prevTask && prevTask.status !== newStatus) {
        appendStatusChange(
          id,
          prevTask.status,
          newStatus,
          actor ?? "Someone",
          source,
          // Carry the verdict the task holds at this transition so the
          // activity feed can style verify entries (80df86ed); absent when
          // the task carries no verdict.
          typeof incoming.verified === "boolean"
            ? incoming.verified
            : undefined,
        );
      }
      // Needs-attention reason (0752d55c, round 2): a CLI/MCP
      // `--set-attention --comment` writes the flag AND the reason comment
      // straight to the task file, so the file-watcher frame carries both
      // but no `changed` parts — the diff above records the tinted flag row
      // while the open panel would never refetch the reason itself. When
      // the embedded comment list differs for the open task, refetch
      // comments through the normal coalesced path (local board only —
      // the online surface owns its own panel refresh).
      if (prevTask && prevTask.id === panelTaskIdRef.current) {
        const before = commentListSignature(prevTask);
        const after = commentListSignature(incoming);
        if (before !== after) requestPanelRefresh(["comments"]);
      }

      setTasks((prev) => {
        const existing = prev.find((t) => t.id === id);
        const mapped = mergeTaskFromPayload(incoming, existing);

        const next = prev.filter((t) => t.id !== id);
        next.push(mapped);
        next.sort((a, b) => {
          const aDate = new Date(a.updatedAt ?? a.createdAt ?? "").getTime();
          const bDate = new Date(b.updatedAt ?? b.createdAt ?? "").getTime();
          if (aDate === bDate) return a.id.localeCompare(b.id);
          return bDate - aDate;
        });
        tasksRef.current = next;
        return next;
      });

      // Cascade done: when the server sends cascadedDescendants (parent moved
      // to done), update children's status in the same state batch.
      if (cascadedDescendants.length > 0) {
        setTasks((prev) => {
          const next = prev.map((t) => {
            const cascade = cascadedDescendants.find((d) => d.id === t.id);
            if (cascade && cascade.status) {
              return { ...t, status: String(cascade.status) as TaskStatus };
            }
            return t;
          });
          tasksRef.current = next;
          return next;
        });
      }
      // appendStatusChange is stable (useCallback with empty deps); intentional empty dep array
    },
    [],
  );

  async function loadMeta() {
    try {
      const data = await api.getProject();
      if (data.name) {
        setProjectName(data.name);
        setResolvedProjectName(data.name);
      }
      if (data.gitUserName) setGitUserName(data.gitUserName);
    } catch {
      /* metadata is optional — display defaults stand */
    }
  }

  async function loadGithubUrl() {
    try {
      const data = (await fetch("/api/github-url").then((r) => r.json())) as {
        githubUrl: string | null;
      };
      setGithubUrl(data.githubUrl ?? null);
    } catch {
      /* optional feature — no URL simply hides the repo link */
    }
  }

  // Open the "What's New" modal once per CLI version after an update.
  async function checkWhatsNew() {
    const stored = readStoredVersion();
    let version = CLI_VERSION;
    let sections: ChangelogSection[] | null = null;
    if (!version) {
      // Dev/test builds have no injected version — the served changelog's
      // newest entry is the running CLI version by construction.
      sections = await fetchChangelogSections();
      version = sections[0]?.version ?? "";
    }
    if (!version) return; // cannot determine current version
    if (!stored) {
      // First visit: baseline to the current version, nothing to announce.
      markVersionSeen(version);
      return;
    }
    if (!shouldShowWhatsNew(stored, version)) return;
    const resolved = sections ?? (await fetchChangelogSections());
    if (resolved.length === 0) {
      // Nothing renderable — record the version so we do not refetch every load.
      markVersionSeen(version);
      return;
    }
    setWhatsNew({
      open: true,
      startMode: "whatsnew",
      sections: resolved,
      version,
      sinceVersion: stored,
    });
  }

  async function openFullChangelog() {
    const sections = whatsNew.sections.length
      ? whatsNew.sections
      : await fetchChangelogSections();
    const version = CLI_VERSION || sections[0]?.version || whatsNew.version;
    setWhatsNew({
      open: true,
      startMode: "full",
      sections,
      version,
      sinceVersion: null,
    });
  }

  function closeWhatsNew() {
    if (whatsNew.version) markVersionSeen(whatsNew.version);
    setWhatsNew((p) => ({ ...p, open: false }));
  }

  async function loadAppSettings() {
    try {
      const settingsData = await api.getSettings();
      const settings = settingsData as AppSettings;
      setAppSettings(settings);
      if (settings.visibleCols?.length) setVisibleCols(settings.visibleCols);
      if (settings.panelWidth && settings.panelWidth >= 280) {
        // A width saved on a wider screen must still load on a narrower one.
        setPanelWidth(Math.min(settings.panelWidth, window.innerWidth));
      }
      if (typeof settings.panelFullscreen === "boolean") {
        setPanelFullscreen(settings.panelFullscreen);
      }
    } catch {
      /* built-in defaults apply when saved settings are unavailable */
    }
  }

  function connectWs() {
    const wsScheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsScheme}//${window.location.host}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    ws.addEventListener("open", () => {
      setWsConnected(true);
      setHadWsConnection(true);
      wsRetryAttemptRef.current = 0;
      void loadTasks();
    });
    ws.addEventListener("close", () => {
      setWsConnected(false);
      // Owner decision (2026-10-23): there is NO polling fallback. A dropped
      // socket must not become a database drumbeat — the board re-reads ONCE
      // on reconnect ("open" above) and every change in between arrives by
      // pub/sub. Reconnect backs off exponentially (2s..30s, jittered) so a
      // server that is down or refusing the upgrade is not hammered by every
      // open board tab forever.
      if (wsRetryRef.current) clearTimeout(wsRetryRef.current);
      // Owner decision (2026-10-23): a flat 2s retry is correct here — there
      // is no polling fallback, so this timer is the ONLY thing that brings a
      // dropped board back. Do not back it off: a socket that flaps after a
      // deploy would otherwise take minutes to recover, and the reconnect
      // itself costs one board read (see "open" above), not a loop.
      wsRetryRef.current = setTimeout(connectWs, 2000);
    });
    ws.addEventListener("error", () => {
      // On error, let 'close' handle reconnection
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data as string);
        if (msg.type === "tasks-updated" || msg.type?.startsWith("task:")) {
          void loadTasks();
          // The open panel's comments/files live behind their own fetches.
          // Refetch ONLY the parts the frame names: the old bump-both
          // fallback turned every frame of a burst into a full refetch
          // round (ticket d4c533f9). Absence of `changed` means no panel
          // refetch is needed — the board list reload above is enough.
          if (
            typeof msg.taskId === "string" &&
            msg.taskId === panelTaskIdRef.current &&
            Array.isArray(msg.changed)
          ) {
            requestPanelRefresh(msg.changed as string[]);
          }
          return;
        }
        if (msg.type === "task-changed" && msg.task) {
          const task = msg.task as Record<string, unknown>;
          const actor =
            typeof task.alteredBy === "string"
              ? task.alteredBy
              : typeof task.author === "string"
                ? task.author
                : "Someone";
          const source = msg.source === "cli" ? ("cli" as const) : undefined;
          upsertTaskFromWs(task, actor, source);
          return;
        }
        if (msg.type === "task-deleted" && msg.taskId) {
          const taskId = String(msg.taskId);
          setTasks((prev) => {
            const next = prev.filter((t) => t.id !== taskId);
            tasksRef.current = next;
            return next;
          });
        }
      } catch {
        /* ignore malformed WS frames — keep the connection alive */
      }
    });
    // Keep-alive ping
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: "ping" }));
    }, 20000);
    ws.addEventListener("close", () => clearInterval(pingInterval));
    ws.addEventListener("error", () => {});
  }

  /** Replace a stored task with a server response through the shared merge
   * helper (hardening for the latent PATCH/drag response path; the WS path
   * already routes through it). A whole-object swap would silently drop any
   * field the response omits — `verified` first among them: absence is the
   * MEANINGFUL "no verdict" state, so falling back to the stored value would
   * leave a stale badge after a `cannot` clear or a claim reset. It would also
   * blank server-computed fields the PATCH response omits (commentCount,
   * fileCount), since the merge helper preserves those from `existing`.
   * See mergeTaskFromPayload in packages/ui/src/kanban/task-merge.ts. */
  function applyTaskResponse(task: Task) {
    // SAFETY: Task is an interface without an index signature, so TS rejects a
    // direct assignment to Record<string, unknown>; every Task field is
    // JSON-representable and mergeTaskFromPayload reads it with the same
    // runtime guards it applies to raw WS frames.
    const incoming = task as unknown as Record<string, unknown>;
    setTasks((prev) => {
      const existing = prev.find((t) => t.id === String(incoming.id));
      const mapped = mergeTaskFromPayload(incoming, existing);
      const next = prev.map((t) => (t.id === mapped.id ? mapped : t));
      tasksRef.current = next;
      return next;
    });
  }

  // The shared FilterBar owns confirmation, busy state and errors. Refresh
  // only after success; don't optimistically strip tags from the board.
  async function handleRemoveTagFromAll(tag: string): Promise<number> {
    const removed = await api.removeTagFromAll(tag);
    void loadTasks();
    return removed;
  }

  async function patchTask(id: string, updates: Partial<Task>) {
    const previous = tasksRef.current.find((t) => t.id === id);
    // 3647a471: mark our own write so its WS echo (REST broadcast + file
    // watcher) cannot append a second field row next to DetailPanel's
    // local entry. Only field-carrying patches arm the gate — drag
    // reorders (sortKey) and expand toggles must not swallow peer edits.
    if (
      previous &&
      diffTaskFields(previous, { ...previous, ...updates }).length > 0
    ) {
      lastOwnPatchRef.current = { taskId: id, at: Date.now() };
    }
    setTasks((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, ...updates } : t));
      tasksRef.current = next;
      return next;
    });
    if (
      updates.status &&
      previous?.status &&
      updates.status !== previous.status
    ) {
      const carriedVerdict =
        typeof updates.verified === "boolean"
          ? updates.verified
          : typeof previous.verified === "boolean"
            ? previous.verified
            : undefined;
      appendStatusChange(
        id,
        previous.status,
        updates.status,
        gitUserName,
        undefined,
        carriedVerdict,
      );
    }
    try {
      const data = await api.updateTask(id, updates);
      if (data.task) applyTaskResponse(data.task);
    } catch {
      void loadTasks();
    }
  }

  /** Persist the current user's card expand/collapse choice. Optimistic so the
   * inline tree reacts immediately; the server echoes the same value back. */
  async function setTaskExpanded(taskId: string, expanded: boolean) {
    if (!CURRENT_USER_ID) return;
    const previous = tasksRef.current.find((t) => t.id === taskId);
    const snapshot = previous?.expandedBy ?? [];
    const nextExpandedBy = expanded
      ? [...new Set([...snapshot, CURRENT_USER_ID])]
      : snapshot.filter((id) => id !== CURRENT_USER_ID);
    setTasks((prev) => {
      const next = prev.map((t) =>
        t.id === taskId ? { ...t, expandedBy: nextExpandedBy } : t,
      );
      tasksRef.current = next;
      return next;
    });
    try {
      await api.setTaskExpanded(taskId, expanded);
    } catch {
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === taskId ? { ...t, expandedBy: snapshot } : t,
        );
        tasksRef.current = next;
        return next;
      });
    }
  }

  /** Link draggedId as a child of parentId — optimistic PATCH. */
  async function linkChild(draggedId: string, parentId: string) {
    const task = tasksRef.current.find((t) => t.id === draggedId);
    const existingLinks = task?.links ?? [];
    const newLink = { taskId: parentId, type: "parent" as const };
    // Snapshot for revert on failure
    const snapshot = [...existingLinks];
    // Optimistic: set links locally immediately
    setTasks((prev) => {
      const next = prev.map((t) =>
        t.id === draggedId ? { ...t, links: [...existingLinks, newLink] } : t,
      );
      tasksRef.current = next;
      return next;
    });
    try {
      const data = await api.updateTask(draggedId, {
        links: [...existingLinks, newLink],
      });
      if (data.task) applyTaskResponse(data.task);
    } catch (err) {
      console.warn(
        `[Vibeflow] Failed to link child: ${err instanceof Error ? err.message : String(err)}`,
      );
      // Revert optimistic update
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === draggedId ? { ...t, links: snapshot } : t,
        );
        tasksRef.current = next;
        return next;
      });
    }
  }

  /** Tree sibling reorder — resolve the drop against the rendered sibling
   * order with the shared computeTreeReorder plan, then persist the dragged
   * key plus every normalization patch the plan returns. */
  async function handleTreeReorder(
    draggedId: string,
    targetId: string,
    position: "before" | "after",
    parentId: string,
  ) {
    if (!draggedId || !targetId || !parentId) return;
    if (draggedId === targetId) return;
    const plan = computeTreeReorder(
      tasksRef.current,
      draggedId,
      parentId,
      targetId,
      position,
    );
    if (!plan) return;
    await patchTask(draggedId, { sortKey: plan.newSortKey });
    // Persist the re-keyed keyless siblings too: compareTaskOrder sorts a
    // keyless task after every keyed one, so persisting only the dragged key
    // lands it before those siblings on the next read.
    for (const patch of plan.normalizationPatches)
      await patchTask(patch.id, { sortKey: patch.sortKey });
  }

  /** Tree reparent — replace the parent link and assign an order sortKey with
   * snapshot revert on failure (mirrors linkChild). The key comes from the
   * same shared computeTreeReorder plan as a same-parent reorder, plus its
   * normalization patches for keyless siblings. */
  async function handleTreeReparent(
    draggedId: string,
    newParentId: string,
    targetId?: string,
    position?: "before" | "after",
  ) {
    if (!draggedId || !newParentId) return;
    if (draggedId === newParentId) return;
    const task = tasksRef.current.find((t) => t.id === draggedId);
    const existingLinks = task?.links ?? [];
    const snapshot = [...existingLinks];
    const previousSortKey = task?.sortKey;
    const newLink = { taskId: newParentId, type: "parent" as const };
    const nextLinks = [
      ...existingLinks.filter((l) => l?.type !== "parent"),
      newLink,
    ];
    // Order among the new siblings: around the drop target, else append-last.
    const plan = computeTreeReorder(
      tasksRef.current,
      draggedId,
      newParentId,
      targetId ?? null,
      position ?? "after",
    );
    if (!plan) return;
    const { newSortKey, normalizationPatches } = plan;
    // Snapshot the pre-drop keys of any keyless siblings so a failed PATCH can
    // revert them together with the dragged task.
    const patchSnapshot = new Map(
      normalizationPatches.map((p) => [
        p.id,
        tasksRef.current.find((t) => t.id === p.id)?.sortKey,
      ]),
    );
    setTasks((prev) => {
      const keys = new Map(
        normalizationPatches.map((p) => [p.id, p.sortKey] as const),
      );
      const next = prev.map((t) => {
        if (t.id === draggedId)
          return { ...t, links: nextLinks, sortKey: newSortKey };
        return keys.has(t.id) ? { ...t, sortKey: keys.get(t.id) } : t;
      });
      tasksRef.current = next;
      return next;
    });
    try {
      const data = await api.updateTask(draggedId, {
        links: nextLinks,
        sortKey: newSortKey,
      });
      if (data.task) applyTaskResponse(data.task);
      for (const patch of normalizationPatches)
        await patchTask(patch.id, { sortKey: patch.sortKey });
    } catch (err) {
      console.warn(
        `[Vibeflow] Failed to reparent: ${err instanceof Error ? err.message : String(err)}`,
      );
      setTasks((prev) => {
        const next = prev.map((t) => {
          if (t.id === draggedId)
            return { ...t, links: snapshot, sortKey: previousSortKey };
          return patchSnapshot.has(t.id)
            ? { ...t, sortKey: patchSnapshot.get(t.id) }
            : t;
        });
        tasksRef.current = next;
        return next;
      });
    }
  }

  /** Column drop of a parented task (drag-out): strip the parent link and
   * move status + sortKey in one full-replace PATCH — the links array
   * replace IS the unlink primitive, no server change needed. */
  async function handleColumnDrop(taskId: string, status: TaskStatus) {
    const task = tasksRef.current.find((t) => t.id === taskId);
    const links = task?.links ?? [];
    const hasParent = links.some((l) => l?.type === "parent");
    const colTasks = tasksRef.current
      .filter((t) => t?.status === status && t.id !== taskId)
      .sort(compareTaskOrder);
    // Append after the last column task. computeReorder also returns the
    // normalization patches that give keyless siblings real keys, so a
    // drag-out onto a mostly-keyless column still lands at the bottom: writing
    // only the new key would sort it before every keyless task on the next read
    // (see handleReorder).
    const { newSortKey, normalizationPatches } = computeReorder(
      colTasks,
      taskId,
      colTasks[colTasks.length - 1]?.id ?? null,
      null,
      maxSortKey(tasksRef.current),
      tasksRef.current,
    );
    // A parentless task dropped on the column background used to PATCH only
    // {status}. That discarded the drop position entirely: a same-column drop
    // sent the status it already had, which is a literal no-op (no key write,
    // no order change, no broadcast) and looked like the drop never happened.
    // The append key is persisted for parentless tasks too.
    if (hasParent) {
      const nextLinks = links.filter((l) => l?.type !== "parent");
      await patchTask(taskId, {
        status,
        links: nextLinks,
        sortKey: newSortKey,
      });
    } else {
      await patchTask(taskId, { status, sortKey: newSortKey });
    }
    for (const patch of normalizationPatches)
      await patchTask(patch.id, { sortKey: patch.sortKey });
  }

  async function handleReorder(
    taskId: string,
    newStatus: TaskStatus,
    beforeId: string | null,
    afterId: string | null,
    explicitSortKey?: string,
  ) {
    // Drag-out to root: onReorder positions among the column's standalone
    // cards, so a parented task dropped here leaves its parent behind — the
    // exact inverse of create-child (status/sortKey move AND parent unlink).
    // Without the unlink the card renders in the new lane while staying
    // attached to the old parent's tree (ticket kpz9cb70bwl01618euozs368).
    const draggedTask = tasksRef.current.find((t) => t.id === taskId);
    const draggedLinks = draggedTask?.links ?? [];
    const dragOutLinks = draggedLinks.some((l) => l?.type === "parent")
      ? draggedLinks.filter((l) => l?.type !== "parent")
      : null;
    const colTasks = tasksRef.current
      .filter((t) => t.status === newStatus)
      .sort(compareTaskOrder);

    const result = computeReorder(
      colTasks,
      taskId,
      beforeId,
      afterId,
      maxSortKey(tasksRef.current),
      tasksRef.current,
    );
    const newSortKey = explicitSortKey ?? result.newSortKey;
    const normalizationPatches = result.normalizationPatches;

    // Apply optimistic updates for all affected tasks at once
    setTasks((prev) => {
      const patches = new Map<string, Partial<Task>>();
      for (const { id, sortKey } of normalizationPatches)
        patches.set(id, { sortKey });
      patches.set(taskId, {
        status: newStatus,
        sortKey: newSortKey,
        ...(dragOutLinks ? { links: dragOutLinks } : null),
      });

      // Cascade done status: when a parent is moved to done, all
      // descendants are also marked done so the subtree completes together.
      if (newStatus === "done") {
        const descIds = getDescendants(prev, taskId);
        for (const descId of descIds) {
          patches.set(descId, { status: "done" });
        }
      }

      const next = prev.map((t) =>
        patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t,
      );
      tasksRef.current = next;
      return next;
    });

    // Persist the dragged task AND every normalization patch. compareTaskOrder
    // sorts any keyed task before every keyless one, so writing only the
    // dragged key would re-key its keyless siblings in local state only and
    // drop them after the dragged card on the next read — the drop position is
    // silently discarded. The cascade-done path below needs no extra writes:
    // the server marks descendants done off the dragged task's status.
    try {
      await api.updateTask(taskId, {
        status: newStatus,
        sortKey: newSortKey,
        ...(dragOutLinks ? { links: dragOutLinks } : null),
      });
      for (const patch of normalizationPatches)
        await api.updateTask(patch.id, { sortKey: patch.sortKey });
    } catch {
      // A partial failure (dragged task written, some patches not) self-heals
      // by re-reading server truth, which also reconciles the optimistic
      // cascade-done state — no snapshot revert needed here.
      void loadTasks();
    }
  }

  async function deleteTaskById(
    id: string,
    opts?: boolean | { unlinkChildren?: boolean; deleteChildren?: boolean },
  ) {
    const unlinkChildren =
      typeof opts === "boolean" ? opts : (opts?.unlinkChildren ?? false);
    const deleteChildren =
      typeof opts === "object" ? (opts?.deleteChildren ?? false) : false;
    setTasks((prev) => {
      // Optimistically drop the parent plus the whole known subtree so
      // recursively deleted cards vanish immediately; any mismatch with
      // the server is reconciled by the loadTasks fallback below.
      const remove = new Set<string>([id]);
      if (deleteChildren) {
        const queue = [id];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const t of prev) {
            if (
              !remove.has(t.id) &&
              t.links?.some((l) => l.type === "parent" && l.taskId === cur)
            ) {
              remove.add(t.id);
              queue.push(t.id);
            }
          }
        }
      }
      const next = prev.filter((t) => !remove.has(t.id));
      tasksRef.current = next;
      return next;
    });
    try {
      await api.deleteTask(id, unlinkChildren, deleteChildren);
    } catch {
      void loadTasks();
    }
  }

  /** Unlink a child task from its parent — only removes the parent link, never deletes. */
  async function detachTaskById(id: string) {
    const task = tasksRef.current.find((t) => t.id === id);
    const parentLink = task?.links?.find((l) => l.type === "parent");
    const formerParentId = parentLink?.taskId;
    const directChildIds = tasksRef.current
      .filter((t) =>
        t.links?.some((l) => l.type === "parent" && l.taskId === id),
      )
      .map((t) => t.id);

    // Optimistic state update: remove the detached task, re-parent its direct
    // children to the former parent (or remove parent link if no former parent).
    setTasks((prev) =>
      prev
        .filter((t) => t.id !== id)
        .map((t) => {
          if (!directChildIds.includes(t.id)) return t;
          const newLinks = (t.links ?? []).filter(
            (l) => !(l.type === "parent" && l.taskId === id),
          );
          if (formerParentId) {
            newLinks.push({ type: "parent", taskId: formerParentId });
          }
          return { ...t, links: newLinks };
        }),
    );

    try {
      await api.detachTask(id);
    } catch {
      void loadTasks();
    }
  }

  async function createTask(draft: Partial<Task>): Promise<string | undefined> {
    try {
      const result = await api.createTask(
        draft as Parameters<typeof api.createTask>[0],
      );
      await loadTasks();
      // Capture baseline for the annotated element (fire-and-forget)
      if (result?.task?.id && draft.selector) {
        void captureAndStoreBaseline(result.task.id, draft.selector);
      }
      return result?.task?.id;
    } catch {
      /* request failed — caller treats a missing id as a no-op */
    }
  }

  function openPanel(
    task: Task | null,
    tab: PanelState["tab"] = "details",
    addColumnId?: TaskStatus,
  ) {
    // Direct panel opens (clicking a card) reset navigation history since
    // the user is starting a new navigation context.
    setNavHistory([]);
    consumedPathRef.current = task ? panelHistoryKey(task.id, tab) : null;
    setPanelState({ open: true, task, tab, addColumnId });
    // Opening a card marks it read for the current user (persistent read state),
    // mirroring `tasks --get`. The server broadcasts the updated task back.
    if (task?.id) void api.markOpened(task.id);
  }

  /** Distance kept between the card and the edge of the visible board band. */
  const BOARD_EDGE_PAD_PX = 8;
  /** Narrowest the board may be squeezed to. Below this the panel is covering
   *  the board anyway (a phone-width viewport leaves no room for both), and a
   *  0-width board would only make the board's own scrollbar misbehave. */
  const MIN_BOARD_BAND_PX = 280;

  // Window width drives how much of the board the panel leaves visible, and a
  // window resize while the panel is open is exactly when a card can slip under
  // it — so the value the inset and the scroll effect read has to be live.
  const [viewportWidth, setViewportWidth] = React.useState(
    () => window.innerWidth,
  );
  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  /** Board inset while the panel is open — the panel's live width, clamped so
   *  the board always keeps a band of its own. */
  const boardRightInset =
    panelState.open && !panelFullscreen
      ? Math.max(0, Math.min(panelWidth, viewportWidth - MIN_BOARD_BAND_PX))
      : 0;

  function togglePanelFullscreen() {
    setPanelFullscreen((prev) => {
      const next = !prev;
      void api.saveSettings({ ...appSettings, panelFullscreen: next });
      setAppSettings((s) => ({ ...s, panelFullscreen: next }));
      return next;
    });
  }

  /** Net horizontal offset this effect has added to the board while the panel
   *  is open. Closing the panel takes it back off, so a scroll the user made
   *  themselves keeps its relative position instead of being undone. */
  const boardScrollRestoreRef = React.useRef(0);

  // The detail panel is an absolutely positioned overlay: it is drawn on top of
  // the board, and the board is inset by the panel's *live* width while the
  // panel is open (`rightInset`), so the board's box is exactly the band the
  // user can see. Without moving the board, a card in a right-hand lane is
  // covered by the panel the moment it is clicked — and the board could not be
  // scrolled to it either (at 1440x900 its scroll range was only 64px), so the
  // card read as "gone" until the panel was closed. Bringing the clicked card
  // into the visible band is what keeps the board truthful about where the task
  // is (aa9cf784).
  React.useEffect(() => {
    const board = document.getElementById("kanban-board");
    if (!board) return;

    const taskId = panelState.open ? (panelState.task?.id ?? null) : null;
    if (!taskId) {
      // Closing the panel widens the board back to full width, which clamps its
      // scroll range — so undo the offset we added rather than restoring an
      // absolute position the browser has already clamped past.
      const applied = boardScrollRestoreRef.current;
      boardScrollRestoreRef.current = 0;
      if (applied !== 0) board.scrollLeft -= applied;
      return;
    }

    const card = board.querySelector<HTMLElement>(
      `[data-task-id="${taskId}"]`,
    );
    if (!card) return;
    const cardRect = card.getBoundingClientRect();
    const boardRect = board.getBoundingClientRect();
    // The board's own box IS the visible band (the panel is inset out of it), so
    // the geometry does not depend on the panel's slide-in animation.
    const bandLeft = boardRect.left + BOARD_EDGE_PAD_PX;
    const bandRight = boardRect.right - BOARD_EDGE_PAD_PX;
    if (bandRight - bandLeft < cardRect.width) return;
    const delta =
      cardRect.right > bandRight
        ? cardRect.right - bandRight
        : cardRect.left < bandLeft
          ? cardRect.left - bandLeft
          : 0;
    if (delta === 0) return; // already visible — the wide viewport case
    const before = board.scrollLeft;
    board.scrollLeft = before + delta;
    // Record what actually landed — the browser clamps to the scroll range.
    boardScrollRestoreRef.current += board.scrollLeft - before;
  }, [
    panelState.open,
    panelState.task?.id,
    panelWidth,
    panelFullscreen,
    viewportWidth,
  ]);

  /** Navigate to a task from inside the detail panel (relation clicks, child clicks).
   *  Pushes the current task to nav history so the back button works. */
  // Tab-targeted navigation (round 2): the attention bell forwards
  // `"comments"` through onOpenTask so the panel opens on the reason.
  function navigateToTask(nextTask: Task, tab: PanelState["tab"] = "details") {
    consumedPathRef.current = panelHistoryKey(nextTask.id, tab);
    setPanelState((prev) => {
      if (prev.task && prev.task.id !== nextTask.id) {
        setNavHistory((h) => [...h, prev.task!]);
      }
      return { ...prev, open: true, task: nextTask, tab };
    });
  }

  /** Navigate back through the task-ref history stack. */
  function goBack() {
    setNavHistory((prev) => {
      if (prev.length === 0) return prev;
      const prevTask = prev[prev.length - 1];
      const newHistory = prev.slice(0, -1);
      // Point the address bar at the previous task (path form) and suppress
      // history push to avoid a duplicate entry in the nav stack.
      // replaceState keeps browser Back leaving the board as before.
      suppressHistoryPushRef.current = true;
      consumedHashTaskRef.current = null;
      consumedPathRef.current = panelHistoryKey(prevTask.id, "details");
      window.history.replaceState(null, "", taskPanelUrl(prevTask.id));
      // Also directly update panel state in case events aren't immediate.
      setPanelState((p) => ({
        ...p,
        open: true,
        task: prevTask,
        tab: "details",
      }));
      return newHistory;
    });
  }

  function openFilePreview(name: string, url: string) {
    // Only allow same-origin previews: resolve the URL against the page origin and require
    // it to stay there, so a crafted file entry cannot drive window.open off-site. A string
    // prefix check is not sufficient — browsers normalise backslashes and strip tabs and
    // newlines, so "/\\evil.com" and a tab-split "//evil.com" pass a prefix test but still
    // resolve off-origin, and ``javascript:`` never starts with "/" at all.
    let resolved: URL;
    try {
      resolved = new URL(url, window.location.origin);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return;
    // HTML previews in the modal's fully sandboxed iframe, like every other
    // previewable type — never a new tab (ticket ra4b0ckvwcbzza3m8qvwrhkk:
    // a blob/new-tab page saved under the URL's id instead of the file's
    // name; the modal's named Download link is the only download). The
    // origin guard above still gates the fetch the modal performs.
    setFilePreview({ open: true, name, url });
  }

  const taskSummary = buildTaskSummary(tasks, visibleCols, searchQuery);
  const baseUrl = window.location.origin;

  const allTags = React.useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => (t.tags ?? []).forEach((tag) => set.add(tag)));
    return Array.from(set).sort();
  }, [tasks]);

  // Status changes filtered for the currently open task — fed to DetailPanel activity tab.
  const panelStatusChanges = React.useMemo(() => {
    const panelTaskId = panelState.task?.id;
    if (!panelTaskId) return [];
    return statusChangeLog
      .filter((e) => e.taskId === panelTaskId)
      .map(
        ({
          field,
          from,
          to,
          added,
          removed,
          actor,
          timestamp,
          source,
          toStatus,
          verified,
        }) => ({
          field,
          from,
          to,
          added,
          removed,
          actor,
          timestamp,
          source,
          toStatus,
          verified,
        }),
      );
  }, [panelState.task?.id, statusChangeLog]);

  const filteredTasks = React.useMemo(() => {
    let result = tasks;
    if (filterState.status !== "all") {
      result = result.filter((t) => t.status === filterState.status);
    }
    if (filterState.component) {
      result = result.filter((t) => t.component === filterState.component);
    }
    // Ticket zbew735s: match on the CANONICAL type so tasks stored under a
    // legacy alias (Feature/Enhancement → Task) stay findable under their
    // canonical type's filter instead of being silently hidden.
    if (filterState.type) {
      result = result.filter((t) =>
        matchesTaskTypeFilter(t.type, filterState.type),
      );
    }
    if (filterState.user) {
      result = result.filter((t) => t.author === filterState.user);
    }
    if (filterState.tags && filterState.tags.length > 0) {
      result = result.filter((t) =>
        filterState.tags!.every((tag) => (t.tags ?? []).includes(tag)),
      );
    }
    return result;
  }, [tasks, filterState]);

  const showLostConnectionOverlay = hadWsConnection && !wsConnected;

  /**
   * The click. `POST /api/stream/agents/<agent>/chats` is idempotent, so a
   * second click on the same agent returns the live chat instead of opening a
   * second session. A refusal (the agent is not streaming, the board is busy)
   * is surfaced next to the board — never as an empty panel.
   */
  // One transport per open chat; closing the panel closes the stream (which is
  // what ends the agent's session — the window, not a memory).
  const chatTransport: ChatTransport | null = React.useMemo(
    () =>
      streamChat === null
        ? null
        : createLocalStreamTransport({ chatId: streamChat.chatId, since: streamChat.since }),
    [streamChat],
  );

  /** Open the 1-1 chat for a NAMED agent — the one entry point the Team panel's
   *  chat button and the front-door chip share, so the two cannot diverge. */
  const openAgentChatFor = React.useCallback(
    async (agentName: string) => {
      setChatRefusal(null);
      if (streamChat?.agent === agentName) return;
      const res = await openStreamChat("/api/stream", undefined, agentName);
      if (!res.ok || res.chatId === undefined) {
        setChatRefusal(
          res.message ?? `${agentName} is not streaming — start its chat session first`,
        );
        return;
      }
      // A chat is a window and closing it ends the session. Replacing the
      // state drops the old transport from the memo, so close it FIRST — an
      // abandoned socket would keep that agent's session alive
      // (ticket vu3fc89swv7ms0h52xf62hwk).
      chatTransport?.close();
      // The roster floats over the right edge — exactly where the chat docks
      // now — so opening a chat dismisses it instead of covering the chat
      // (ticket vu3fc89swv7ms0h52xf62hwk). A refused open leaves it open.
      setTeamOpen(false);
      setStreamChat({
        agent: agentName,
        chatId: res.chatId,
        since: res.since ?? 0,
        ...(res.input !== undefined ? { input: res.input } : {}),
      });
    },
    [streamChat, chatTransport],
  );
  // The board's front door (ADR-0008 item 5) — one shared hook, no polling, and
  // null whenever the board has not chosen one. A board with no front door
  // renders no header chip at all: the roster is the Team panel's job (ticket
  // g0m65q4f79wpmvoj9dbooyte deleted the Watching badge that used to stand in).
  const frontDoor = useFrontDoorAgent({ endpoint: "/api/v0/agents" });
  // The panel's data: the SAME endpoint the front-door chip reads, with no
  // headers (the local server has no auth) — so the header's count, the chip
  // and the roster in the panel can never disagree.
  const agentsApi = useAgents({ endpoint: "/api/v0/agents", enabled: teamOpen });
  // The board's LIVE SESSIONS — sockets the registry has no row for (ticket
  // o7o4oj8sn3djgfr0j3wavbuq). Read from the roster the deleted Watching badge
  // used, and ONLY while the panel is open: a closed panel makes no request, so
  // the board's "no traffic while nothing is happening" property survives. The
  // local server has no auth, so no headers — the hosted board passes its scope
  // header to the same hook with its own `/api/v0` endpoint.
  const liveSessions = useLiveSessions({
    endpoint: "/api/notifications/subscribers",
    enabled: teamOpen,
  });

  /**
   * "Queued N tickets" (P2-2, hpgyflru9hi11qvlin9g3nx6) — counted from the task
   * list this board already holds, ONCE per data read.
   *
   * Memoised on `[tasks, agent]` on purpose: deriving it while rendering would
   * recount on every streamed token and WS patch (the panel would blink), and a
   * fetch would be a second source of truth for a fact the board already knows.
   */
  const streamAgentName = streamChat?.agent ?? null;
  const queuedForStream = React.useMemo(
    () => (streamAgentName === null ? 0 : queuedTicketCount(tasks, streamAgentName)),
    [tasks, streamAgentName],
  );

  const closeAgentChat = React.useCallback(() => {
    chatTransport?.close();
    setStreamChat(null);
  }, [chatTransport]);

  const currentLegacyPath =
    panelState.open && panelState.task
      ? taskPanelUrl(panelState.task.id, panelState.tab)
      : typeof window !== "undefined" &&
          parseKanbanDeepLink(window.location.pathname)
        ? window.location.pathname
        : "/kanban";
  const v2BoardHref = legacyToV2Href(
    currentLegacyPath,
    typeof window !== "undefined" ? window.location.search : "",
    typeof window !== "undefined" ? window.location.hash : "",
  );

  return (
    <>
      {SAAS_MODE && !overlayDismissed && (
        <OnlineModeOverlay
          onClose={IS_ADMIN ? () => setOverlayDismissed(true) : undefined}
        />
      )}
      <Header
        projectName={projectName}
        missingProjectIconStyle="vibeflow"
        searchQuery={searchInput}
        filterTags={filterState.tags}
        allTags={allTags}
        onToggleTag={(tag) => {
          const current = filterState.tags ?? [];
          const next = current.includes(tag)
            ? current.filter((t) => t !== tag)
            : [...current, tag];
          setFilterState((prev) => ({ ...prev, tags: next }));
        }}
        isLoading={isLoading}
        taskSummary={taskSummary}
        onSearchChange={setSearchInput}
        onSettings={() => setSettingsOpen(true)}
        // The front-door chip (ticket cgor65lmpv31cib1ef9zce5m): the local
        // board's same-origin registry. No headers — the local server has no
        // auth. No front door ⇒ no chip: the Watching badge that filled that
        // gap is gone (ticket g0m65q4f79wpmvoj9dbooyte), and the roster lives in
        // the Team panel beside it.
        {...(frontDoor ? { frontDoor } : {})}
        onOpenFrontDoor={(agent) => void openAgentChatFor(agent.name)}
        extraActions={
          <>
            <HeaderActionButton
              id="btn-team-panel"
              title="Team — agents on this board"
              onClick={() => setTeamOpen((open) => !open)}
              label={`Team ${agentsApi.agents.length}`}
            />
            <HeaderActionButton
              id="changelog-btn"
            title="View changelog"
              onClick={() => void openFullChangelog()}
              label="Changelog"
            />
          </>
        }
      />

      <LegacyDesignSwitchBanner href={v2BoardHref} />

      <FilterBar
        onRemoveTagFromAll={handleRemoveTagFromAll}
        tasks={tasks}
        filter={filterState}
        onFilter={setFilterState}
      />

      <div
        className="flex flex-1 overflow-hidden"
        style={{ minHeight: 0, position: "relative" }}
      >
        {/* Owner order 2026-11-21 (ticket 6e927e14908f0cc28c89106657b0bd):
            kanban is the only view at every width — list/compact and the
            view toggle are gone, so the board is rendered unconditionally. */}
        <KanbanBoard
          tasks={filteredTasks}
          visibleCols={visibleCols}
          searchQuery={searchQuery}
          isLoading={isLoading}
          onOpenPanel={(task, tab, colId) => openPanel(task, tab, colId)}
          onDrop={handleColumnDrop}
          onReorder={handleReorder}
          onLinkChild={linkChild}
          onTreeReorder={handleTreeReorder}
          onTreeReparent={handleTreeReparent}
          currentUserId={CURRENT_USER_ID}
          onToggleExpanded={(taskId, expanded) =>
            void setTaskExpanded(taskId, expanded)
          }
          onDetach={detachTaskById}
          rightInset={boardRightInset}
          // Mock #5a: ONE board-scoped activity read (`?limit=200`) feeding
          // every card's line. Mock #5b: the card's send→agent roster +
          // message route — both host decisions, exactly like the panel's
          // `activity`/`chat` props.
          sendToAgent={{
            endpoint: "/api/notifications",
            subscribersEndpoint: "/api/notifications/subscribers",
            // Sends go to THIS viewer's agents only (owner, 2026-12-07).
            currentUser: LOCAL_SUBSCRIBER_USER,
          }}
        />

        {panelState.open && (
          <div
            id="detail-panel-container"
            style={{
              width: panelFullscreen ? undefined : Math.min(panelWidth, viewportWidth),
              maxWidth: "100vw",
              // With a chat docked open on the right, the overlay panel sits to
              // its LEFT instead of painting over it (ticket
              // vu3fc89swv7ms0h52xf62hwk). Fullscreen keeps covering the board.
              ...(streamChat !== null && !panelFullscreen
                ? { right: AGENT_CHAT_DOCK_WIDTH }
                : {}),
              zIndex: panelFullscreen ? 40 : isResizingPanel ? 30 : 10,
            }}
            className={
              isResizingPanel
                ? "resizing"
                : panelFullscreen
                  ? "fullscreen"
                  : ""
            }
          >
            <div
              id="detail-panel-resize-handle"
              onMouseDown={(e) => {
                e.preventDefault();
                setIsResizingPanel(true);
                document.body.classList.add("vibeflow-resizing-panel");
                const startX = e.clientX;
                const startWidth = panelWidth;
                const onMove = (ev: MouseEvent) => {
                  const next = startWidth - (ev.clientX - startX);
                  setPanelWidth(
                    Math.max(360, Math.min(window.innerWidth, next)),
                  );
                };
                const onUp = (ev: MouseEvent) => {
                  setIsResizingPanel(false);
                  document.body.classList.remove("vibeflow-resizing-panel");
                  const finalWidth = Math.max(
                    360,
                    Math.min(
                      window.innerWidth,
                      startWidth - (ev.clientX - startX),
                    ),
                  );
                  void api.saveSettings({
                    ...appSettings,
                    panelWidth: finalWidth,
                  });
                  setAppSettings((prev) => ({
                    ...prev,
                    panelWidth: finalWidth,
                  }));
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                };
                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
            />
            <DetailPanel
              open={panelState.open}
              task={panelState.task}
              tab={panelState.tab}
              addColumnId={panelState.addColumnId}
              gitUserName={gitUserName}
              githubUrl={githubUrl}
              baseUrl={baseUrl}
              isResizing={isResizingPanel}
              fullscreen={panelFullscreen}
              onToggleFullscreen={togglePanelFullscreen}
              api={api}
              onClose={() => {
                setNavHistory([]);
                setPanelState((p) => ({ ...p, open: false }));
              }}
              onCreate={(draft) => createTask(draft)}
              onDelete={async (id) => {
                const task = tasksRef.current.find((t) => t.id === id);
                const childCount = tasksRef.current.filter((t) =>
                  t.links?.some((l) => l.type === "parent" && l.taskId === id),
                ).length;
                if (childCount > 0) {
                  setDeleteConfirm({
                    taskId: id,
                    taskTitle: task?.title ?? id,
                    childCount,
                  });
                } else {
                  await deleteTaskById(id);
                  setPanelState((p) => ({ ...p, open: false }));
                }
              }}
              onPatch={patchTask}
              onTreeReorder={handleTreeReorder}
              onTreeReparent={handleTreeReparent}
              onDetach={detachTaskById}
              onFilePreview={openFilePreview}
              onGoBack={navHistory.length > 0 ? goBack : undefined}
              navBackLabel={
                navHistory.length > 0
                  ? navHistory[navHistory.length - 1].title
                  : undefined
              }
              externalLocalChanges={panelStatusChanges}
              commentVersion={commentVersion}
              fileVersion={fileVersion}
              allTasks={tasks}
              // activity log removed (ticket lcfgtothlqahufqj9orx34if)
              chat={{
                endpoint: "/api/notifications",
                subscribersEndpoint: "/api/notifications/subscribers",
                currentUser: LOCAL_SUBSCRIBER_USER,
              }}
              onOpenTask={navigateToTask}
              onTabChange={(tab) => {
                if (panelState.task) {
                  consumedPathRef.current = panelHistoryKey(
                    panelState.task.id,
                    tab,
                  );
                }
                setPanelState((p) => ({ ...p, tab }));
              }}
              createBranch={appSettings.createBranch}
            />
          </div>
        )}

        {/* The chat is a DOCK on the right of the board (owner feedback, ticket
            vu3fc89swv7ms0h52xf62hwk): a flex sibling INSIDE the board row, so
            it inherits the row's bounded height and the transcript scrolls
            instead of growing past the viewport and being clipped. */}
        {streamChat !== null && chatTransport !== null && (
          <AgentStreamChat
            agent={streamChat.agent}
            chatId={streamChat.chatId}
            transport={chatTransport}
            onClose={closeAgentChat}
            inputAllowed={streamChat.input !== false}
            queuedTickets={queuedForStream}
          />
        )}
      </div>

      {teamOpen && (
        <TeamPanel
          agents={agentsApi.agents}
          orchestrator={agentsApi.orchestrator}
          loading={agentsApi.loading}
          refusal={agentsApi.refusal}
          onPromote={agentsApi.promote}
          onRemove={agentsApi.remove}
          onToggleNotify={agentsApi.setNotify}
          onSetModel={agentsApi.setModel}
          // The board rung of the follower's filter ladder — one wire field on
          // both boards; the server's read-back is what the editor shows.
          onSetNotificationFilter={agentsApi.setNotificationFilter}
          // The panel's chat button opens the SAME 1-1 chat the Watching row
          // does — one entry point, so the two cannot diverge.
          onOpenChat={(agentName) => void openAgentChatFor(agentName)}
          // A socket with no row is still chatable, and it is the ONE job the
          // deleted Watching badge still had (ticket o7o4oj8sn3djgfr0j3wavbuq).
          // Nothing is written: the panel only compares what it was handed.
          sessions={liveSessions.sessions}
          onClearRefusal={agentsApi.clearRefusal}
          onClose={() => setTeamOpen(false)}
          adSlot={<LocalTeamAd />}
        />
      )}

      {showLostConnectionOverlay &&
        createPortal(
          <div
            id="ws-lost-overlay"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              zIndex: 99999,
              background: "rgba(2, 6, 23, 0.88)",
              backdropFilter: "blur(4px)",
              WebkitBackdropFilter: "blur(4px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
              pointerEvents: "all",
              cursor: "not-allowed",
            }}
          >
            <div
              style={{
                width: "min(420px, 92vw)",
                borderRadius: 14,
                border: "1px solid var(--p-border-s)",
                background: "var(--p-card)",
                boxShadow: "0 16px 40px rgba(2,6,23,0.7)",
                padding: "20px 22px",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                cursor: "default",
                pointerEvents: "auto",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--p-text-m)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{
                    animation: "spin 1.1s linear infinite",
                    flexShrink: 0,
                  }}
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--p-text)",
                  }}
                >
                  Connection Lost
                </span>
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--p-text-m)",
                  lineHeight: 1.6,
                }}
              >
                Real-time connection to the server was interrupted. Reconnecting
                in the background&hellip;
              </div>
            </div>
          </div>,
          document.body,
        )}

      <SettingsModal
        open={settingsOpen}
        visibleCols={visibleCols}
        settings={appSettings}
        appearance={(slot) => <ThemeSwitcher slot={slot} />}
        appearanceTab={themeSwitcherTab}
        onClose={() => setSettingsOpen(false)}
        onSave={(cols, newSettings) => {
          setVisibleCols(cols);
          const updated = { ...appSettings, ...newSettings, visibleCols: cols };
          setAppSettings(updated);
          void api.saveSettings(updated as Record<string, unknown>);
        }}
      />

      <FilePreviewModal
        open={filePreview.open}
        name={filePreview.name}
        url={filePreview.url}
        onClose={() => setFilePreview((p) => ({ ...p, open: false }))}
      />

      <WhatsNewModal
        open={whatsNew.open}
        sections={whatsNew.sections}
        version={whatsNew.version}
        startMode={whatsNew.startMode}
        sinceVersion={whatsNew.sinceVersion}
        onClose={closeWhatsNew}
      />

      <DeleteConfirmDialog
        open={deleteConfirm !== null}
        taskTitle={deleteConfirm?.taskTitle ?? ""}
        childCount={deleteConfirm?.childCount ?? 0}
        onCancel={() => setDeleteConfirm(null)}
        onDelete={async (mode) => {
          if (!deleteConfirm) return;
          const id = deleteConfirm.taskId;
          setDeleteConfirm(null);
          if (mode === "recursive")
            await deleteTaskById(id, { deleteChildren: true });
          else await deleteTaskById(id);
          setPanelState((p) => ({ ...p, open: false }));
        }}
      />

      {chatRefusal !== null && (
        <div
          role="status"
          id="agent-stream-refusal"
          style={{
            position: "fixed",
            bottom: 16,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 60,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 12px",
            borderRadius: 10,
            border: "1px solid var(--t-border)",
            background: "var(--t-surface, var(--t-bg))",
            color: "var(--t-text)",
            fontSize: 12,
            boxShadow: "var(--t-shadow-lg)",
          }}
        >
          <span>{chatRefusal}</span>
          <button
            type="button"
            onClick={() => setChatRefusal(null)}
            aria-label="Dismiss"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--t-text-muted)",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
