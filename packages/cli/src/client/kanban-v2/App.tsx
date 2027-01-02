import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AgentFrontDoorChip,
  AgentStreamChat,
  FilePreviewModal,
  SendToAgentButton,
  SettingsModal,
  TeamPanel,
  applyInitialTheme,
  applyTheme,
  compareTaskOrder,
  computeReorder,
  diffTaskFields,
  formatBoardTitle,
  getThemeDefinition,
  markOnboarded,
  maxSortKey,
  openStreamChat,
  queuedTicketCount,
  setStoredTheme,
  shouldAutoOpenSettings,
  transformImageForUpload,
  useAgents,
  useFrontDoorAgent,
  useLiveSessions,
  verifyFoldedIntoStatusMove,
  type AppSettings,
  type Comment,
  type FileEntry,
  type Task,
  type TaskStatus,
} from "@vibeflow-tools/ui/kanban";
import { Button as V2Button } from "@vibeflow-tools/ui/v2";
import type {
  V2ActionEvent,
  V2KanbanHandlers,
  V2PanelSection,
  V2TaskChange,
  V2TaskDraft,
  V2Theme,
  V2User,
} from "@vibeflow-tools/ui/v2/kanban";
import { V2KanbanApp, v2StatusLabel } from "@vibeflow-tools/ui/v2/kanban";
import { ArrowLeft, ScrollText, Users } from "lucide-react";
import { api } from "../kanban/api.js";
import {
  ThemeSwitcher,
  readThemePreference,
  themeSwitcherTab,
  type ThemePreference,
} from "../kanban/components/ThemeSwitcher.js";
import { createLocalStreamTransport } from "../kanban/stream-transport.js";
import { WhatsNewModal } from "../kanban/WhatsNewModal.js";
import {
  fetchChangelogSections,
  markVersionSeen,
  readStoredVersion,
  shouldShowWhatsNew,
  type ChangelogSection,
} from "../kanban/whats-new.js";
import {
  adaptComments,
  adaptFiles,
  adaptTasks,
  buildV2Users,
  createPayloadFromDraft,
  snapshotRestorePatches,
  toApiPatch,
  type RawTask,
} from "./adapter.js";
import {
  V2_BOARD_PATH,
  parseV2DeepLink,
  v2TaskPanelUrl,
} from "./deep-link.js";
import {
  reportKanbanDesignSwitch,
  v2ToLegacyHref,
} from "../kanban/design-switch.js";

// SAFETY: server-injected globals (same contract as the v1 board).
const CLI_VERSION =
  (window as unknown as { __CLI_VERSION__?: string }).__CLI_VERSION__ ?? "";
const CURRENT_USER_ID =
  (window as unknown as { __VIBEFLOW_USER__?: string }).__VIBEFLOW_USER__ ||
  "local-viewer";
// The local board has no accounts: every subscriber row carries user "local"
// (packages/cli/src/server/server.ts), which is the viewer label send-to-agent
// scopes against.
const LOCAL_SUBSCRIBER_USER = "local";
// SAFETY: __VIBEFLOW_DEV__ is injected by the CLI dev shell.
const DEV_MODE =
  (window as unknown as { __VIBEFLOW_DEV__?: boolean }).__VIBEFLOW_DEV__ ===
  true;

const COLLAPSED_KEY_PREFIX = "vibeflow.v2.kanban.collapsed-subtasks";
const ALL_STATUSES: TaskStatus[] = [
  "backlog",
  "todo",
  "in-progress",
  "review",
  "done",
];

function collapsedKey(scope: string): string {
  return `${COLLAPSED_KEY_PREFIX}.${encodeURIComponent(scope || "local")}`;
}

function readCollapsedSubtasks(scope: string): string[] {
  try {
    const raw = localStorage.getItem(collapsedKey(scope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function saveCollapsedSubtasks(scope: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(collapsedKey(scope), JSON.stringify(ids));
  } catch {
    /* storage unavailable — preference falls back to in-memory */
  }
}

function themeFromPreference(preference: ThemePreference): V2Theme {
  if (preference === "system") {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }
  try {
    return getThemeDefinition(preference).base === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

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

function isRootTask(task: Task): boolean {
  return !(task.links ?? []).some((link) => link?.type === "parent");
}

export function App() {
  const [rawTasks, setRawTasks] = useState<RawTask[]>([]);
  const rawTasksRef = useRef<RawTask[]>([]);
  const prevRawTasksRef = useRef<RawTask[] | null>(null);
  const [changesByTask, setChangesByTask] = useState<
    Record<string, V2TaskChange[]>
  >({});
  const projectScopeRef = useRef("local");
  const [collapsedInitial, setCollapsedInitial] = useState<string[]>(() =>
    readCollapsedSubtasks("local"),
  );
  const [isLoading, setIsLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("Board");
  // Resolved `/api/project` name only — null until real metadata lands so the
  // header placeholder ("Board") never reaches the browser-tab title.
  const [resolvedProjectName, setResolvedProjectName] = useState<string | null>(
    null,
  );
  useEffect(() => {
    document.title = formatBoardTitle(resolvedProjectName, { dev: DEV_MODE });
  }, [resolvedProjectName]);
  const [gitUserName, setGitUserName] = useState("You");
  const gitUserNameRef = useRef("You");
  gitUserNameRef.current = gitUserName;

  const [wsConnected, setWsConnected] = useState(false);
  const [hadWsConnection, setHadWsConnection] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const wsRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [theme, setTheme] = useState<V2Theme>(() =>
    themeFromPreference(readThemePreference()),
  );
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const [commentsByTask, setCommentsByTask] = useState<
    Record<string, Comment[]>
  >({});
  const [filesByTask, setFilesByTask] = useState<Record<string, FileEntry[]>>(
    {},
  );
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const selectedTaskIdForPanelRef = useRef<string | null>(null);

  const [focusTaskSignal, setFocusTaskSignal] = useState<{
    taskId: string | null;
    section?: V2PanelSection;
    token: number;
  } | null>(null);
  const writeQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const enqueueWrite = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = writeQueueRef.current.then(fn, fn);
    writeQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  // Settings / first run / changelog / files / team / chat.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>({});
  const [visibleCols, setVisibleCols] = useState<TaskStatus[]>(ALL_STATUSES);
  const [panelFullscreen, setPanelFullscreen] = useState(false);
  const [filePreview, setFilePreview] = useState({
    open: false,
    name: "",
    url: "",
  });
  const [whatsNew, setWhatsNew] = useState<{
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
  const [teamOpen, setTeamOpen] = useState(false);
  const [streamChat, setStreamChat] = useState<{
    agent: string;
    chatId: string;
    since: number;
    input?: boolean;
  } | null>(null);
  const [chatRefusal, setChatRefusal] = useState<string | null>(null);

  const frontDoor = useFrontDoorAgent({ endpoint: "/api/v0/agents" });
  const agentsApi = useAgents({
    endpoint: "/api/v0/agents",
    enabled: teamOpen,
  });
  const liveSessions = useLiveSessions({
    endpoint: "/api/notifications/subscribers",
    enabled: teamOpen,
  });

  const chatTransport = useMemo(
    () =>
      streamChat === null
        ? null
        : createLocalStreamTransport({
            chatId: streamChat.chatId,
            since: streamChat.since,
          }),
    [streamChat],
  );
  const openAgentChatFor = useCallback(
    async (agentName: string) => {
      setChatRefusal(null);
      if (streamChat?.agent === agentName) return;
      const res = await openStreamChat("/api/stream", undefined, agentName);
      if (!res.ok || res.chatId === undefined) {
        setChatRefusal(
          res.message ??
            `${agentName} is not streaming — start its chat session first`,
        );
        return;
      }
      chatTransport?.close();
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
  const closeAgentChat = useCallback(() => {
    chatTransport?.close();
    setStreamChat(null);
  }, [chatTransport]);

  const streamAgentName = streamChat?.agent ?? null;
  const queuedForStream = useMemo(
    () =>
      streamAgentName === null
        ? 0
        : queuedTicketCount(
            rawTasks as unknown as Array<{ status: TaskStatus; agent?: string }>,
            streamAgentName,
          ),
    [rawTasks, streamAgentName],
  );

  const users: V2User[] = useMemo(
    () =>
      buildV2Users(gitUserName, [
        ...agentsApi.agents.map((agent) => agent.name),
        ...rawTasks
          .map((task) => task.agent)
          .filter((name): name is string => Boolean(name)),
      ]),
    [agentsApi.agents, gitUserName, rawTasks],
  );

  const v2Tasks = useMemo(
    () => adaptTasks(rawTasks, CURRENT_USER_ID),
    [rawTasks],
  );

  const loadTaskComments = useCallback(async (taskId: string) => {
    setCommentsLoading(true);
    setCommentsError(null);
    try {
      const data = await api.getComments(taskId);
      const adapted = adaptComments(
        data.comments ?? [],
        gitUserNameRef.current,
      );
      setCommentsByTask((prev) => ({ ...prev, [taskId]: adapted }));
    } catch {
      if (selectedTaskIdForPanelRef.current === taskId) {
        setCommentsError("Couldn't load activity.");
      }
    } finally {
      if (selectedTaskIdForPanelRef.current === taskId) {
        setCommentsLoading(false);
      }
    }
  }, []);

  const loadTaskFiles = useCallback(async (taskId: string) => {
    setFilesLoading(true);
    setFilesError(null);
    try {
      const data = await api.getFiles(taskId);
      const adapted = adaptFiles(data.files ?? []);
      setFilesByTask((prev) => ({ ...prev, [taskId]: adapted }));
    } catch {
      if (selectedTaskIdForPanelRef.current === taskId) {
        setFilesError("Couldn't load files.");
      }
    } finally {
      if (selectedTaskIdForPanelRef.current === taskId) {
        setFilesLoading(false);
      }
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const data = await api.getTasks();
      const raw = (data.tasks ?? []) as RawTask[];
      const previous = prevRawTasksRef.current;
      if (previous) {
        const prevById = new Map(previous.map((task) => [task.id, task]));
        const now = new Date().toISOString();
        const actor = gitUserNameRef.current;
        const observed: Array<{ taskId: string; change: V2TaskChange }> = [];
        for (const task of raw) {
          const prev = prevById.get(task.id);
          if (!prev) continue;
          const timestamp = task.updatedAt ?? task.updated ?? now;
          if (prev.status !== task.status) {
            observed.push({
              taskId: task.id,
              change: {
                field: "status",
                from: v2StatusLabel(prev.status),
                to: v2StatusLabel(task.status),
                actor,
                timestamp,
                toStatus: task.status,
                verified: task.verified,
              },
            });
          }
          const foldVerify = verifyFoldedIntoStatusMove(prev, task);
          for (const change of diffTaskFields(prev, task)) {
            if (change.field === "verify" && foldVerify) continue;
            observed.push({
              taskId: task.id,
              change: {
                ...change,
                actor,
                timestamp,
              },
            });
          }
        }
        if (observed.length > 0) {
          setChangesByTask((existing) => {
            const next = { ...existing };
            for (const { taskId, change } of observed) {
              const list = next[taskId] ?? [];
              next[taskId] = [
                ...list,
                {
                  ...change,
                  id: `local-${taskId}-${change.field}-${Date.now()}-${list.length}`,
                  source: "web" as const,
                },
              ].slice(-50);
            }
            return next;
          });
        }
      }
      prevRawTasksRef.current = raw;
      rawTasksRef.current = raw;
      setRawTasks(raw);
      setErrorBanner((current) =>
        current?.startsWith("Couldn't load") ? null : current,
      );
    } catch {
      setErrorBanner("Couldn't load tasks — check the board server is running.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const data = await api.getProject();
      if (data.name) {
        setProjectName(data.name);
        setResolvedProjectName(data.name);
      }
      if (data.gitUserName) setGitUserName(data.gitUserName);
      const scope = data.projectDir || data.name || "local";
      projectScopeRef.current = scope;
      setCollapsedInitial(readCollapsedSubtasks(scope));
    } catch {
      /* metadata optional */
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const data = (await api.getSettings()) as AppSettings & {
        panelFullscreen?: boolean;
      };
      setAppSettings(data);
      if (Array.isArray(data.visibleCols) && data.visibleCols.length > 0) {
        setVisibleCols(data.visibleCols);
      }
      if (typeof data.panelFullscreen === "boolean") {
        setPanelFullscreen(data.panelFullscreen);
      }
    } catch {
      /* defaults apply */
    }
  }, []);

  const openFilePreview = useCallback((name: string, url: string) => {
    let resolved: URL;
    try {
      resolved = new URL(url, window.location.origin);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return;
    setFilePreview({ open: true, name, url: resolved.href });
  }, []);

  const checkWhatsNew = useCallback(async () => {
    const stored = readStoredVersion();
    let version = CLI_VERSION;
    let sections: ChangelogSection[] | null = null;
    if (!version) {
      sections = await fetchChangelogSections();
      version = sections[0]?.version ?? "";
    }
    if (!version) return;
    if (!stored) {
      markVersionSeen(version);
      return;
    }
    if (!shouldShowWhatsNew(stored, version)) return;
    const resolved = sections ?? (await fetchChangelogSections());
    if (resolved.length === 0) {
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
  }, []);

  const openFullChangelog = useCallback(async () => {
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
  }, [whatsNew.sections, whatsNew.version]);

  const closeWhatsNew = useCallback(() => {
    if (whatsNew.version) markVersionSeen(whatsNew.version);
    setWhatsNew((prev) => ({ ...prev, open: false }));
  }, [whatsNew.version]);

  const connectWs = useCallback(() => {
    const wsScheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsScheme}//${window.location.host}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    ws.addEventListener("open", () => {
      setWsConnected(true);
      setHadWsConnection(true);
      void loadTasks();
    });
    ws.addEventListener("close", () => {
      setWsConnected(false);
      if (wsRetryRef.current) clearTimeout(wsRetryRef.current);
      wsRetryRef.current = setTimeout(connectWs, 2000);
    });
    ws.addEventListener("error", () => {
      /* close handles reconnect */
    });
    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type?: string;
          taskId?: string;
          changed?: string[];
        };
        const type = msg.type ?? "";
        if (
          type === "tasks-updated" ||
          type === "task-changed" ||
          type === "task-deleted" ||
          type.startsWith("task:")
        ) {
          void loadTasks();
          const openId = selectedTaskIdForPanelRef.current;
          if (
            openId &&
            (msg.taskId === undefined ||
              msg.taskId === openId ||
              type === "task-deleted")
          ) {
            if (msg.taskId === openId || msg.taskId === undefined) {
              const changed = msg.changed;
              if (!changed || changed.includes("comments")) {
                void loadTaskComments(openId);
              }
              if (!changed || changed.includes("files")) {
                void loadTaskFiles(openId);
              }
            }
          }
        }
      } catch {
        /* ignore malformed frames */
      }
    });
    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
    ws.addEventListener("close", () => clearInterval(ping));
  }, [loadTaskComments, loadTaskFiles, loadTasks]);

  useEffect(() => {
    applyInitialTheme();
    setTheme(themeFromPreference(readThemePreference()));
    void loadTasks();
    void loadMeta();
    void loadSettings();
    void checkWhatsNew();
    connectWs();
    return () => {
      if (wsRetryRef.current) clearTimeout(wsRetryRef.current);
      wsRef.current?.close();
    };
    // Mount-only bootstrap; callbacks are stable.
  }, []);

  // First-run settings auto-open on a fresh empty board — never over a load
  // failure (an unreachable server looks like 0 tasks but is not an empty board).
  useEffect(() => {
    if (errorBanner) return;
    if (
      shouldAutoOpenSettings(window.localStorage, {
        isLoading,
        taskCount: rawTasks.length,
        settingsOpen,
      })
    ) {
      markOnboarded(window.localStorage);
      setSettingsOpen(true);
    }
  }, [errorBanner, isLoading, rawTasks.length, settingsOpen]);

  // Initial deep link: path / query / hash, once tasks are loaded.
  const initialHandledRef = useRef(false);
  useEffect(() => {
    if (isLoading || initialHandledRef.current) return;
    initialHandledRef.current = true;
    const link = parseV2DeepLink(
      window.location.pathname,
      window.location.search,
      window.location.hash,
    );
    if (!link) return;
    const exists = rawTasksRef.current.some(
      (task) => task.id.toLowerCase() === link.taskId,
    );
    if (!exists) {
      window.history.replaceState(null, "", V2_BOARD_PATH);
      return;
    }
    setFocusTaskSignal({
      taskId: link.taskId,
      ...(link.tab !== "details" ? { section: link.tab } : {}),
      token: Date.now(),
    });
  }, [isLoading]);

  // Browser back/forward navigates the open task / board.
  useEffect(() => {
    const onPop = () => {
      const link = parseV2DeepLink(
        window.location.pathname,
        window.location.search,
        window.location.hash,
      );
      if (!link) {
        setFocusTaskSignal({ taskId: null, token: Date.now() });
        return;
      }
      if (
        !rawTasksRef.current.some(
          (task) => task.id.toLowerCase() === link.taskId,
        )
      ) {
        window.history.replaceState(null, "", V2_BOARD_PATH);
        setFocusTaskSignal({ taskId: null, token: Date.now() });
        return;
      }
      setFocusTaskSignal({
        taskId: link.taskId,
        ...(link.tab !== "details" ? { section: link.tab } : {}),
        token: Date.now(),
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshSelectedAfterChange = useCallback(
    async (taskId: string, opts?: { comments?: boolean; files?: boolean }) => {
      await loadTasks();
      if (selectedTaskIdForPanelRef.current === taskId) {
        if (opts?.comments !== false) await loadTaskComments(taskId);
        if (opts?.files !== false) await loadTaskFiles(taskId);
      }
    },
    [loadTaskComments, loadTaskFiles, loadTasks],
  );

  const handlers: V2KanbanHandlers = useMemo(() => {
    const updateTask = async (taskId: string, body: Record<string, unknown>) => {
      try {
        const result = await api.updateTask(
          taskId,
          body as Parameters<typeof api.updateTask>[1],
        );
        if (!result.success) throw new Error("Could not save changes");
        await refreshSelectedAfterChange(taskId);
      } catch (err) {
        await loadTasks();
        throw err;
      }
    };

    return {
      async onCreateTask(draft: V2TaskDraft) {
        try {
          const payload = createPayloadFromDraft(draft);
          const result = await api.createTask(
            payload as Parameters<typeof api.createTask>[0],
          );
          if (!result.success || !result.task) {
            throw new Error("Could not create the task");
          }
          let created = result.task as RawTask;
          if (draft.branchName.trim()) {
            const patched = await api.updateTask(created.id, {
              branchName: draft.branchName.trim(),
            });
            if (patched.success && patched.task) {
              created = patched.task as RawTask;
            }
          }
          await loadTasks();
          const fresh =
            rawTasksRef.current.find((task) => task.id === created.id) ?? created;
          return adaptTasks([fresh], CURRENT_USER_ID)[0];
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onUpdateTask(taskId, patch) {
        const body = toApiPatch(patch);
        if (!body) return;
        await updateTask(taskId, body);
      },
      async onMoveTask(event) {
        try {
          const all = rawTasksRef.current;
          const task = all.find((item) => item.id === event.taskId);
          if (!task) return;
          const colTasks = all
            .filter(
              (item) =>
                item.status === event.to &&
                item.id !== event.taskId &&
                isRootTask(item),
            )
            .sort(compareTaskOrder);
          let prevId: string | null = null;
          let afterId: string | null = null;
          let nextId = event.beforeId;
          if (nextId && !colTasks.some((item) => item.id === nextId)) {
            nextId = null;
          }
          if (nextId) {
            afterId = nextId;
            const idx = colTasks.findIndex((item) => item.id === nextId);
            prevId = idx > 0 ? colTasks[idx - 1].id : null;
          } else {
            prevId = colTasks[colTasks.length - 1]?.id ?? null;
            afterId = null;
          }
          const plan = computeReorder(
            colTasks,
            event.taskId,
            prevId,
            afterId,
            maxSortKey(all),
            all,
          );
          await api.updateTask(event.taskId, {
            status: event.to,
            sortKey: plan.newSortKey,
          });
          for (const patch of plan.normalizationPatches) {
            await api.updateTask(patch.id, { sortKey: patch.sortKey });
          }
          await refreshSelectedAfterChange(event.taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onNestTask(taskId, parentId) {
        try {
          const all = rawTasksRef.current;
          const task = all.find((item) => item.id === taskId);
          if (!task) return;
          const links = [
            ...(task.links ?? []).filter((link) => link.type !== "parent"),
            { type: "parent" as const, taskId: parentId },
          ];
          const res = await api.updateTask(taskId, { links });
          if (!res.success) throw new Error("Could not nest the task");
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onUnlinkTask(taskId) {
        try {
          const all = rawTasksRef.current;
          const task = all.find((item) => item.id === taskId);
          const parentLink = task?.links?.find((link) => link.type === "parent");
          const parent = parentLink
            ? all.find((item) => item.id === parentLink.taskId)
            : undefined;
          await api.detachTask(taskId);
          if (task && parent && parent.status !== task.status) {
            await api.updateTask(taskId, { status: parent.status });
          }
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onDeleteTask(taskId, options) {
        try {
          await api.deleteTask(
            taskId,
            options.unlinkChildren,
            options.deleteChildren,
          );
          setCommentsByTask((prev) => {
            const next = { ...prev };
            delete next[taskId];
            return next;
          });
          setFilesByTask((prev) => {
            const next = { ...prev };
            delete next[taskId];
            return next;
          });
          await loadTasks();
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onAddSubtask(parentId, task) {
        try {
          const payload = createPayloadFromDraft(
            {
              title: task.title,
              description: task.description ?? "",
              status: task.status,
              priority: task.priority ?? "Medium",
              type: task.type ?? "Task",
              tags: task.tags ?? [],
              assigneeId: task.assigneeId ?? "",
              parentId: "",
            },
            parentId,
          );
          const result = await api.createTask(
            payload as Parameters<typeof api.createTask>[0],
          );
          if (!result.success || !result.task) {
            throw new Error("Could not add the subtask");
          }
          await refreshSelectedAfterChange(parentId);
          const fresh =
            rawTasksRef.current.find((item) => item.id === result.task?.id) ??
            (result.task as RawTask);
          return adaptTasks([fresh], CURRENT_USER_ID)[0];
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onAddComment(taskId, comment) {
        try {
          await api.addComment(taskId, comment.text);
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onDeleteComment(taskId, commentId) {
        try {
          await api.deleteComment(taskId, commentId);
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onUploadFiles(taskId, _entries, originals) {
        try {
          const files = originals ?? [];
          for (const file of files) {
            if (file.type.startsWith("image/")) {
              const { file: transformed } = await transformImageForUpload(
                file,
                file.name,
              );
              await api.uploadFile(taskId, transformed);
            } else {
              await api.uploadFile(taskId, file);
            }
          }
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onDeleteFile(taskId, name) {
        try {
          await api.deleteFile(taskId, name);
          await refreshSelectedAfterChange(taskId);
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      async onUndoSnapshot(snapshot) {
        try {
          // Read current server truth inside the serialized write queue so an
          // undo clicked immediately after a move/nest/unlink sees the landed
          // write and restores the snapshot fields that actually differ.
          const data = await api.getTasks();
          const latest = (data.tasks ?? []) as RawTask[];
          rawTasksRef.current = latest;
          const patches = snapshotRestorePatches(snapshot, latest);
          for (const entry of patches) {
            await api.updateTask(
              entry.taskId,
              entry.patch as Parameters<typeof api.updateTask>[1],
            );
          }
          await loadTasks();
        } catch (err) {
          await loadTasks();
          throw err;
        }
      },
      onPreviewFile(taskId, file) {
        const base = window.location.origin;
        const url = file.linkedPath
          ? `${base}/api/tasks/${taskId}/files/${encodeURIComponent(file.name)}`
          : file.url.startsWith("http")
            ? file.url
            : `${base}${file.url}`;
        openFilePreview(file.name, url);
      },
      onError(message) {
        setErrorBanner(message);
      },
      onCollapsedSubtasksChange(ids) {
        saveCollapsedSubtasks(projectScopeRef.current, ids);
      },
    };
  }, [
    loadTaskComments,
    loadTaskFiles,
    loadTasks,
    openFilePreview,
    refreshSelectedAfterChange,
  ]);

  // Serialize persistence calls so fast move → undo (or create → edit) land in
  // click order instead of racing each other against the local store.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const queuedHandlers: V2KanbanHandlers = useMemo(() => {
    const queueKey = <K extends keyof V2KanbanHandlers>(key: K) => {
      const fn = handlersRef.current[key];
      if (typeof fn !== "function") return undefined;
      return ((...args: unknown[]) =>
        enqueueWrite(() =>
          Promise.resolve(
            (fn as (...inner: unknown[]) => unknown)(...args),
          ),
        )) as V2KanbanHandlers[K];
    };
    return {
      ...handlers,
      onCreateTask: queueKey("onCreateTask"),
      onUpdateTask: queueKey("onUpdateTask"),
      onMoveTask: queueKey("onMoveTask"),
      onNestTask: queueKey("onNestTask"),
      onUnlinkTask: queueKey("onUnlinkTask"),
      onAddSubtask: queueKey("onAddSubtask"),
      onAddComment: queueKey("onAddComment"),
      onDeleteComment: queueKey("onDeleteComment"),
      onUploadFiles: queueKey("onUploadFiles"),
      onDeleteFile: queueKey("onDeleteFile"),
      onDeleteTask: queueKey("onDeleteTask"),
      onUndoSnapshot: queueKey("onUndoSnapshot"),
    };
  }, [enqueueWrite, handlers]);

  const handleAction = useCallback(
    (event: V2ActionEvent) => {
      if (event.type === "open-task") {
        const id = event.taskId;
        selectedTaskIdForPanelRef.current = id;
        const existing = parseV2DeepLink(
          window.location.pathname,
          window.location.search,
        );
        if (!existing || existing.taskId !== id.toLowerCase()) {
          window.history.replaceState(null, "", v2TaskPanelUrl(id));
        }
        setCommentsError(null);
        setFilesError(null);
        void api
          .markOpened(id)
          .then(() => loadTasks())
          .catch(() => null);
        void loadTaskComments(id);
        void loadTaskFiles(id);
        return;
      }
      if (event.type === "close-task") {
        selectedTaskIdForPanelRef.current = null;
        setCommentsLoading(false);
        setFilesLoading(false);
        setCommentsError(null);
        setFilesError(null);
        if (
          window.location.pathname !== V2_BOARD_PATH ||
          window.location.search !== ""
        ) {
          window.history.replaceState(null, "", V2_BOARD_PATH);
        }
      }
    },
    [loadTaskComments, loadTaskFiles, loadTasks],
  );

  const handleThemeChange = useCallback((next: V2Theme) => {
    setTheme(next);
    setStoredTheme(next);
    applyTheme(next);
  }, []);

  const syncThemeFromPreference = useCallback(() => {
    setTheme(themeFromPreference(readThemePreference()));
  }, []);

  const savePanelFullscreen = useCallback(
    (next: boolean) => {
      setPanelFullscreen(next);
      setAppSettings((prev) => {
        const updated = { ...prev, panelFullscreen: next };
        void api.saveSettings(updated as Record<string, unknown>);
        return updated;
      });
    },
    [],
  );

  const removeTagFromAll = useCallback(
    async (tag: string) => {
      const removed = await api.removeTagFromAll(tag);
      await loadTasks();
      return removed;
    },
    [loadTasks],
  );

  const classicBoardHref = v2ToLegacyHref(
    typeof window !== "undefined" ? window.location.pathname : V2_BOARD_PATH,
    typeof window !== "undefined" ? window.location.search : "",
    typeof window !== "undefined" ? window.location.hash : "",
  );
  const handleClassicBoardClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
  ) => {
    reportKanbanDesignSwitch("v2", "legacy");
    const fresh = v2ToLegacyHref(
      window.location.pathname,
      window.location.search,
      window.location.hash,
    );
    const modified =
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0;
    if (
      !modified &&
      fresh !== event.currentTarget.getAttribute("href")
    ) {
      event.preventDefault();
      window.location.assign(fresh);
    }
  };

  const headerActions = (
    <>
      <a
        id="back-to-classic"
        className="v2-btn v2-btn-secondary v2-btn-sm v2-hdr-btn v2-design-switch-link"
        href={classicBoardHref}
        aria-label="Back to classic board"
        title="Back to classic board"
        onClick={handleClassicBoardClick}
      >
        <ArrowLeft aria-hidden="true" className="v2-ic v2-ic-sm" />
        <span className="v2-hdr-label">Back to classic</span>
      </a>
      {frontDoor ? (
        <AgentFrontDoorChip
          agent={frontDoor}
          onOpen={(agent) => void openAgentChatFor(agent.name)}
        />
      ) : null}
      <V2Button
        variant="secondary"
        size="sm"
        className="v2-hdr-btn"
        aria-label={`Team — ${agentsApi.agents.length} agent${agentsApi.agents.length === 1 ? "" : "s"} on this board`}
        title="Team — agents on this board"
        icon={<Users aria-hidden="true" className="v2-ic v2-ic-sm" />}
        onClick={() => setTeamOpen((open) => !open)}
      >
        <span className="v2-hdr-label">Team {agentsApi.agents.length}</span>
      </V2Button>
      <V2Button
        variant="secondary"
        size="sm"
        className="v2-hdr-btn"
        aria-label="View changelog"
        title="View changelog"
        icon={<ScrollText aria-hidden="true" className="v2-ic v2-ic-sm" />}
        onClick={() => void openFullChangelog()}
      >
        <span className="v2-hdr-label">Changelog</span>
      </V2Button>
    </>
  );

  const showLostConnection = hadWsConnection && !wsConnected;
  return (
    <>
      <div className="v2-host-root">
        <V2KanbanApp
          className="v2-host-app"
          boardName={projectName}
          tasks={v2Tasks}
          users={users}
          comments={commentsByTask}
          files={filesByTask}
          changes={changesByTask}
          commentsLoading={commentsLoading}
          commentsError={commentsError}
          filesLoading={filesLoading}
          filesError={filesError}
          currentUserId={gitUserName}
          live={wsConnected}
          theme={theme}
          defaultAssigneeId=""
          visibleCols={visibleCols}
          initialCollapsedSubtasks={collapsedInitial}
          focusTask={focusTaskSignal ?? undefined}
          panelFullscreen={panelFullscreen}
          onPanelFullscreenChange={savePanelFullscreen}
          error={errorBanner}
          onDismissError={() => setErrorBanner(null)}
          onRemoveTagFromAll={removeTagFromAll}
          handlers={queuedHandlers}
          onAction={handleAction}
          onThemeChange={handleThemeChange}
          onSettings={() => setSettingsOpen(true)}
          extraHeaderActions={headerActions}
          headerAction={(task) => (
            <SendToAgentButton
              endpoint="/api/notifications"
              subscribersEndpoint="/api/notifications/subscribers"
              taskId={task.id}
              title={task.title}
              currentUser={LOCAL_SUBSCRIBER_USER}
              size={26}
            />
          )}
          loading={isLoading}
        />
        {streamChat && chatTransport ? (
          <AgentStreamChat
            agent={streamChat.agent}
            chatId={streamChat.chatId}
            transport={chatTransport}
            onClose={closeAgentChat}
            inputAllowed={streamChat.input !== false}
            queuedTickets={queuedForStream}
          />
        ) : null}
      </div>

      {teamOpen ? (
        <TeamPanel
          agents={agentsApi.agents}
          orchestrator={agentsApi.orchestrator}
          loading={agentsApi.loading}
          refusal={agentsApi.refusal}
          onPromote={agentsApi.promote}
          onRemove={agentsApi.remove}
          onToggleNotify={agentsApi.setNotify}
          onSetModel={agentsApi.setModel}
          onSetNotificationFilter={agentsApi.setNotificationFilter}
          onOpenChat={(agentName) => void openAgentChatFor(agentName)}
          sessions={liveSessions.sessions}
          onClearRefusal={agentsApi.clearRefusal}
          onClose={() => setTeamOpen(false)}
          adSlot={<LocalTeamAd />}
        />
      ) : null}

      <SettingsModal
        open={settingsOpen}
        visibleCols={visibleCols}
        settings={appSettings}
        appearance={(slot) => <ThemeSwitcher slot={slot} />}
        appearanceTab={themeSwitcherTab}
        onClose={() => {
          setSettingsOpen(false);
          syncThemeFromPreference();
        }}
        onSave={(cols, newSettings) => {
          setVisibleCols(cols);
          const updated = { ...appSettings, ...newSettings, visibleCols: cols };
          setAppSettings(updated);
          void api.saveSettings(updated as Record<string, unknown>);
          syncThemeFromPreference();
        }}
      />

      <FilePreviewModal
        open={filePreview.open}
        name={filePreview.name}
        url={filePreview.url}
        onClose={() => setFilePreview((prev) => ({ ...prev, open: false }))}
      />

      <WhatsNewModal
        open={whatsNew.open}
        sections={whatsNew.sections}
        version={whatsNew.version}
        startMode={whatsNew.startMode}
        sinceVersion={whatsNew.sinceVersion}
        onClose={closeWhatsNew}
      />

      {showLostConnection ? (
        <div className="vf2 v2-conn-lost" data-vf2-theme={theme}>
          <div className="v2-conn-lost-card" role="alert">
            <strong>Connection Lost</strong>
            <span>
              Real-time connection to the server was interrupted. Reconnecting
              in the background…
            </span>
          </div>
        </div>
      ) : null}

      {chatRefusal !== null ? (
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
      ) : null}
    </>
  );
}
