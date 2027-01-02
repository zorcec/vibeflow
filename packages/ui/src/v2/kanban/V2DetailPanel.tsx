import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronDown,
  Copy,
  Maximize2,
  Minimize2,
  Trash2,
  X,
} from "lucide-react";
import {
  Button,
  Dialog,
  IconButton,
  PriorityChip,
  Select,
  StatusPill,
  Textarea,
} from "../primitives";
import { MarkdownPreview } from "../../kanban/index";
import { V2AgentLiveStrip } from "./V2AgentLiveStrip";
import { V2Comments } from "./V2Comments";
import { V2Files } from "./V2Files";
import { V2MetaGrid } from "./V2MetaGrid";
import { V2MoveMenu } from "./V2MoveMenu";
import { V2SubtaskList } from "./V2SubtaskList";
import { V2TaskForm } from "./V2TaskForm";
import type {
  Comment,
  FileEntry,
  TaskStatus,
  V2PanelMode,
  V2PanelSection,
  V2Task,
  V2TaskChange,
  V2TaskDraft,
  V2User,
} from "./types";
import {
  v2DescendantIds,
  v2IsRoot,
  v2ParentId,
  v2StatusLabel,
  v2StatusOptions,
  v2StatusTone,
  v2TaskCode,
  v2TypeLabel,
} from "./utils";

export interface V2DetailPanelProps {
  mode: V2PanelMode;
  task: V2Task | null;
  allTasks: readonly V2Task[];
  users: readonly V2User[];
  currentUserId: string;
  viewerName?: string;
  draft: V2TaskDraft | null;
  formError: string | null;
  savedTick: number;
  comments: readonly Comment[];
  files: readonly FileEntry[];
  /** Status/field change rows for the selected task's Activity feed. */
  changes?: readonly V2TaskChange[];
  /** Unique board tag pool offered as tag suggestions. */
  allTags?: readonly string[];
  commentsLoading?: boolean;
  commentsError?: string | null;
  filesLoading?: boolean;
  filesError?: string | null;
  backLabel?: string;
  onGoBack?: () => void;
  onClose: () => void;
  onEdit: () => void;
  onCancelForm: () => void;
  onDraftChange: (draft: V2TaskDraft | ((prev: V2TaskDraft) => V2TaskDraft)) => void;
  onSubmitForm: () => void;
  onPatch: (patch: Partial<V2Task>, fields: string[]) => void;
  onParentChange: (taskId: string, parentId: string | null) => void;
  onOpenTask: (taskId: string) => void;
  onMoveTask: (taskId: string, status: TaskStatus) => void;
  onAddSubtask: (parentId: string, title: string) => void;
  onChangeChildStatus: (childId: string, status: TaskStatus) => void;
  onUnlinkChild: (childId: string) => void;
  onAddComment: (taskId: string, text: string) => void;
  onDeleteComment: (taskId: string, commentId: string) => void;
  onUploadFiles: (taskId: string, files: File[]) => void;
  onDeleteFile: (taskId: string, name: string) => void;
  onDelete?: (taskId: string) => void;
  onCopyId?: (taskId: string) => void;
  onPreviewFile?: (taskId: string, file: FileEntry) => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  focusSection?: V2PanelSection | null;
  focusToken?: number;
  registerCloseRequest?: (handler: (() => void) | null) => void;
  /** Host action rendered in the view header before Close (e.g. SendToAgentButton). */
  headerAction?: React.ReactNode;
}

// Prototype C′ auto-save confirmation flash window.
const SAVED_FLASH_MS = 1600;
const PASTE_HINT_KEY = "vibeflow-paste-hint-dismissed";

function PasteHintBanner() {
  const [visible, setVisible] = useState(() => {
    try {
      return !localStorage.getItem(PASTE_HINT_KEY);
    } catch {
      return true;
    }
  });
  if (!visible) return null;
  return (
    <div className="v2-paste-hint" role="note">
      <span>
        <strong>Tip:</strong> Paste screenshots or files anywhere in this panel
        to attach them.
      </span>
      <button
        type="button"
        aria-label="Dismiss paste hint"
        title="Dismiss"
        onClick={() => {
          try {
            localStorage.setItem(PASTE_HINT_KEY, "1");
          } catch {
            /* storage unavailable */
          }
          setVisible(false);
        }}
      >
        <X aria-hidden="true" className="v2-ic v2-ic-xs" />
      </button>
    </div>
  );
}

export function V2DetailPanel({
  mode,
  task,
  allTasks,
  users,
  currentUserId,
  viewerName,
  draft,
  formError,
  savedTick,
  comments,
  files,
  changes,
  allTags = [],
  commentsLoading = false,
  commentsError = null,
  filesLoading = false,
  filesError = null,
  backLabel,
  onGoBack,
  onClose,
  onEdit,
  onCancelForm,
  onDraftChange,
  onSubmitForm,
  onPatch,
  onParentChange,
  onOpenTask,
  onMoveTask,
  onAddSubtask,
  onChangeChildStatus,
  onUnlinkChild,
  onAddComment,
  onDeleteComment,
  onUploadFiles,
  onDeleteFile,
  onDelete,
  onCopyId,
  onPreviewFile,
  fullscreen = false,
  onToggleFullscreen,
  focusSection = null,
  focusToken = 0,
  registerCloseRequest,
  headerAction,
}: V2DetailPanelProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);
  const activityRef = useRef<HTMLDivElement | null>(null);
  const filesRef = useRef<HTMLDivElement | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState(() => task?.title ?? "");
  const [descDraft, setDescDraft] = useState(() => task?.description ?? "");
  const [descEditing, setDescEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [showUnsentConfirm, setShowUnsentConfirm] = useState(false);

  const isCreate = mode === "create";
  const isEdit = mode === "edit";
  const isView = mode === "view";
  const isForm = isCreate || isEdit;
  const open =
    mode !== "closed" && (isCreate || isEdit ? Boolean(draft) : Boolean(task));
  const statusOptions = useMemo(() => v2StatusOptions(), []);

  useEffect(() => {
    setMoveOpen(false);
    setDescEditing(false);
    if (task) {
      setTitleDraft(task.title);
      setDescDraft(task.description ?? "");
    } else {
      setTitleDraft("");
      setDescDraft("");
    }
  }, [task?.id, mode, task?.description]);

  useEffect(() => {
    setCommentDraft("");
    setShowUnsentConfirm(false);
  }, [task?.id]);

  useEffect(() => {
    if (savedTick === 0) return;
    setSaved(true);
    const timer = setTimeout(() => {
      setSaved(false);
    }, SAVED_FLASH_MS);
    return () => clearTimeout(timer);
  }, [savedTick]);

  useEffect(() => {
    if (!open || mode !== "view") return;
    const panel = panelRef.current;
    if (!panel) return;
    if (document.activeElement && panel.contains(document.activeElement)) return;
    panel.focus({ preventScroll: true });
  }, [open, mode, task?.id]);

  // Section focus from deep links / activity buttons. Re-run when comments /
  // files arrive so async-loaded content can actually scroll into view.
  const focusKeyRef = useRef("");
  useEffect(() => {
    if (!open || mode !== "view" || !task || !focusSection) return;
    const focusKey = `${focusToken}:${task.id}:${focusSection}:${comments.length}:${files.length}`;
    if (focusKeyRef.current === focusKey) return;
    focusKeyRef.current = focusKey;
    const target =
      focusSection === "activity"
        ? (activityRef.current?.querySelector(".v2-comment-list")
            ?.lastElementChild ?? activityRef.current)
        : focusSection === "files"
          ? filesRef.current
          : null;
    if (!target) return;
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => {
      target.scrollIntoView({
        block: focusSection === "activity" ? "nearest" : "start",
        behavior: reduce ? "auto" : "smooth",
      });
    });
  }, [
    open,
    mode,
    task?.id,
    focusSection,
    focusToken,
    comments.length,
    files.length,
  ]);

  // Document-level paste listener: screenshots/files attach to the open task.
  useEffect(() => {
    if (!open || mode !== "view" || !task) return;
    const taskId = task.id;
    function onPaste(event: ClipboardEvent) {
      const data = event.clipboardData;
      if (!data) return;
      const items = Array.from(data.items ?? []);
      const fileItems = items.filter((item) => item.kind === "file");
      if (fileItems.length === 0) return;
      const target = event.target as HTMLElement | null;
      const isTextInput =
        !!target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.isContentEditable);
      if (isTextInput && fileItems.length === 0) return;
      event.preventDefault();
      const pasted: File[] = [];
      for (const item of fileItems) {
        const file = item.getAsFile();
        if (!file) continue;
        if (file.type.startsWith("image/")) {
          const ts = new Date()
            .toISOString()
            .replace(/[:.]/g, "-")
            .slice(0, 19);
          const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "png";
          pasted.push(
            new File([file], `paste-${ts}.${ext}`, {
              type: file.type,
              lastModified: Date.now(),
            }),
          );
        } else {
          pasted.push(file);
        }
      }
      if (pasted.length > 0) {
        onUploadFiles(taskId, pasted);
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [open, mode, task?.id, onUploadFiles]);

  const parentId = task ? v2ParentId(task) : null;
  const parentTask = parentId
    ? allTasks.find((item) => item.id === parentId) ?? null
    : null;
  const children = task
    ? allTasks.filter((item) => v2ParentId(item) === task.id)
    : [];
  const descendantIds = task
    ? new Set(v2DescendantIds(allTasks, task.id))
    : new Set<string>();
  const parentCandidates = allTasks.filter(
    (candidate) =>
      candidate.id !== task?.id &&
      v2IsRoot(candidate) &&
      !descendantIds.has(candidate.id),
  );
  const subtaskDone = children.filter((child) => child.status === "done").length;
  const agentLabel = task ? task.agentPhase ?? task.agent : undefined;
  const viewer =
    viewerName ??
    users.find((user) => user.id === currentUserId)?.name ??
    currentUserId;

  const taskLookup = useCallback(
    (id: string) => {
      const hit = allTasks.find((item) => item.id.toLowerCase() === id.toLowerCase());
      return hit ? { title: hit.title, status: hit.status } : undefined;
    },
    [allTasks],
  );

  const commitTitle = () => {
    if (!task) return;
    const next = titleDraft.trim();
    if (!next) {
      setTitleDraft(task.title);
      return;
    }
    if (next !== task.title) {
      onPatch({ title: next }, ["title"]);
      setTitleDraft(next);
    }
  };

  const commitDescription = () => {
    if (!task) return;
    setDescEditing(false);
    const previous = task.description ?? "";
    if (descDraft !== previous) {
      onPatch({ description: descDraft }, ["description"]);
    }
  };

  const requestClose = () => {
    if (isView && task && commentDraft.trim().length > 0) {
      setShowUnsentConfirm(true);
      return;
    }
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useEffect(() => {
    if (!registerCloseRequest) return;
    const handler = () => requestCloseRef.current();
    registerCloseRequest(handler);
    return () => registerCloseRequest(null);
  }, [registerCloseRequest]);

  const scrollToActivity = () => {
    activityRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const handlePanelClickCapture = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const link = target?.closest?.("a[data-task-ref]") as HTMLAnchorElement | null;
    if (!link) return;
    const refId = link.getAttribute("data-task-ref");
    if (!refId) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenTask(refId);
  };

  const headerView = task ? (
    <>
      <h2 className="v2-sr-only">Task details</h2>
      <div className="v2-dh-row">
        {onGoBack ? (
          <button
            type="button"
            className="v2-panel-back"
            aria-label={backLabel ? `Back to ${backLabel}` : "Back"}
            title={backLabel ? `Back to: ${backLabel}` : "Go back"}
            onClick={onGoBack}
          >
            <ArrowLeft aria-hidden="true" className="v2-ic v2-ic-sm" />
          </button>
        ) : null}
        <Select
          variant="pill"
          tone={v2StatusTone(task.status)}
          value={task.status}
          options={statusOptions}
          onValueChange={(value) =>
            onPatch({ status: value as TaskStatus }, ["status"])
          }
          aria-label="Status"
          title="Change status"
        />
        <span className="v2-task-code">{v2TaskCode(task)}</span>
        {task.needsAttention === true ? (
          <button
            type="button"
            className="v2-card-attention"
            aria-label="Needs attention — jump to activity"
            title="Needs attention — jump to activity"
            onClick={scrollToActivity}
          >
            <Bell aria-hidden="true" className="v2-ic v2-ic-sm" />
          </button>
        ) : null}
        <span className="v2-spacer" />
        <button
          ref={moveBtnRef}
          type="button"
          className="v2-panel-move"
          aria-haspopup="menu"
          aria-expanded={moveOpen}
          onClick={() => setMoveOpen((value) => !value)}
        >
          Move
          <ChevronDown aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
        {onCopyId ? (
          <IconButton
            label="Copy task ID"
            title="Copy task ID"
            size="sm"
            onClick={() => onCopyId(task.id)}
          >
            <Copy aria-hidden="true" className="v2-ic v2-ic-sm" />
          </IconButton>
        ) : null}
        {onToggleFullscreen ? (
          <IconButton
            label={fullscreen ? "Restore panel" : "Expand to fullscreen"}
            title={fullscreen ? "Restore panel" : "Expand to fullscreen"}
            size="sm"
            onClick={onToggleFullscreen}
          >
            {fullscreen ? (
              <Minimize2 aria-hidden="true" className="v2-ic v2-ic-sm" />
            ) : (
              <Maximize2 aria-hidden="true" className="v2-ic v2-ic-sm" />
            )}
          </IconButton>
        ) : null}
        {onDelete ? (
          <IconButton
            label="Delete task"
            title="Delete task"
            size="sm"
            className="v2-icon-danger"
            onClick={() => onDelete(task.id)}
          >
            <Trash2 aria-hidden="true" className="v2-ic v2-ic-sm" />
          </IconButton>
        ) : null}
        {headerAction}
        <IconButton
          label="Close task details"
          size="sm"
          onClick={requestClose}
        >
          <X aria-hidden="true" className="v2-ic" />
        </IconButton>
      </div>
      <Textarea
        autoExpand
        minHeight={34}
        rows={1}
        className="v2-detail-title-input"
        aria-label="Task title"
        spellCheck={false}
        value={titleDraft}
        onChange={(event) => setTitleDraft(event.currentTarget.value)}
        onBlur={commitTitle}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      <div className="v2-detail-chips">
        <PriorityChip priority={task.priority} />
        <span className="v2-type-chip">{v2TypeLabel(task.type)}</span>
        {(task.tags ?? []).map((tag) => (
          <span key={tag} className="v2-tag">
            {tag}
          </span>
        ))}
        {task.verified === true ? (
          <span className="v2-verified">
            <Check aria-hidden="true" className="v2-ic" />
            Verified
          </span>
        ) : null}
        <button
          type="button"
          className="v2-sec-action"
          onClick={onEdit}
        >
          Edit
        </button>
      </div>
      <span
        className={saved ? "v2-save-note is-saved" : "v2-save-note"}
        role="status"
        aria-live="polite"
      >
        {saved ? "Saved ✓" : "Changes save automatically"}
      </span>
    </>
  ) : null;

  const headerForm = (
    <>
      <div className="v2-dh-row">
        <StatusPill
          tone={
            isCreate
              ? "accent"
              : v2StatusTone(draft?.status ?? task?.status ?? "todo")
          }
        >
          {isCreate
            ? "New task"
            : v2StatusLabel(draft?.status ?? task?.status ?? "todo")}
        </StatusPill>
        {task ? <span className="v2-task-code">{v2TaskCode(task)}</span> : null}
        <span className="v2-spacer" />
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X aria-hidden="true" className="v2-ic" />
        </IconButton>
      </div>
      <h2 className="v2-detail-title">
        {isCreate ? "Add a task" : "Edit task"}
      </h2>
      <div className="v2-detail-sub">
        {isCreate
          ? "Fill in the full task here — the board updates as soon as you create it."
          : "Update the fields, then save the changes."}
      </div>
    </>
  );

  return (
    <>
      <div
        className={open ? "v2-backdrop is-on" : "v2-backdrop"}
        aria-hidden="true"
        onClick={() => requestCloseRef.current()}
      />
      <aside
        ref={panelRef}
        id="v2-detail-panel"
        data-role="detail-panel"
        className={
          open
            ? fullscreen
              ? "v2-detail is-open is-fullscreen"
              : "v2-detail is-open"
            : fullscreen
              ? "v2-detail is-fullscreen"
              : "v2-detail"
        }
        role="complementary"
        aria-label={isCreate ? "New task" : "Task details"}
        aria-hidden={open ? undefined : "true"}
        tabIndex={-1}
        onClickCapture={handlePanelClickCapture}
      >
        <div className="v2-sheet-grab" aria-hidden="true">
          <i />
        </div>
        {open && isForm && draft ? (
          <>
            <div className="v2-detail-head">{headerForm}</div>
            <div className="v2-detail-body">
              <V2TaskForm
                mode={isCreate ? "create" : "edit"}
                draft={draft}
                onChange={onDraftChange}
                onSubmit={onSubmitForm}
                onCancel={onCancelForm}
                error={formError}
                users={users}
                parentCandidates={parentCandidates}
                allTags={allTags}
              />
            </div>
          </>
        ) : null}
        {open && isView && task ? (
          <>
            <div className="v2-detail-head">{headerView}</div>
            <div className="v2-detail-body">
              <PasteHintBanner />
              {parentTask ? (
                <button
                  type="button"
                  className="v2-parent-link"
                  onClick={() => onOpenTask(parentTask.id)}
                >
                  ↳ Parent · <span>{v2TaskCode(parentTask)} {parentTask.title}</span>
                </button>
              ) : null}
              {agentLabel ? <V2AgentLiveStrip agent={agentLabel} /> : null}
              <V2MetaGrid
                key={task.id}
                task={task}
                users={users}
                parentCandidates={parentCandidates}
                subtaskProgress={{ done: subtaskDone, total: children.length }}
                fileCount={files.length}
                allTags={allTags}
                onPatch={onPatch}
                onParentChange={(nextParent) =>
                  onParentChange(task.id, nextParent)
                }
              />
              <div className="v2-panel-sec">
                <h3 className="v2-sec-title">
                  Description
                  {!descEditing ? (
                    <button
                      type="button"
                      className="v2-sec-action"
                      onClick={() => setDescEditing(true)}
                    >
                      Edit
                    </button>
                  ) : null}
                </h3>
                {descEditing ? (
                  <Textarea
                    autoExpand
                    minHeight={84}
                    className="v2-detail-desc-input"
                    aria-label="Description"
                    placeholder="Add context, links, acceptance criteria…"
                    value={descDraft}
                    onChange={(event) =>
                      setDescDraft(event.currentTarget.value)
                    }
                    onBlur={commitDescription}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setDescDraft(task.description ?? "");
                        setDescEditing(false);
                      } else if (
                        event.key === "Enter" &&
                        (event.metaKey || event.ctrlKey)
                      ) {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                  />
                ) : (
                  <div
                    className="v2-desc-preview"
                    title="Click to edit description"
                    onClick={(event) => {
                      const target = event.target as HTMLElement | null;
                      if (target?.closest?.("a")) return;
                      setDescEditing(true);
                    }}
                  >
                    {task.description?.trim() ? (
                      <MarkdownPreview
                        markdown={task.description}
                        className="v2-desc-md"
                        taskLookup={taskLookup}
                        taskIds={allTasks.map((item) => item.id)}
                      />
                    ) : (
                      <span className="v2-desc-placeholder">
                        No description yet — click to add one.
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="v2-panel-sec">
                <h3 className="v2-sec-title">
                  Subtasks
                  <span className="v2-sec-count">
                    {children.length > 0
                      ? `${subtaskDone}/${children.length}`
                      : "0"}
                  </span>
                </h3>
                <V2SubtaskList
                  parent={task}
                  children={children}
                  users={users}
                  onOpenTask={onOpenTask}
                  onChangeStatus={onChangeChildStatus}
                  onUnlink={onUnlinkChild}
                  onAdd={(title) => onAddSubtask(task.id, title)}
                />
              </div>
              <div ref={filesRef}>
                <V2Files
                  files={files}
                  loading={filesLoading}
                  error={filesError}
                  onUpload={(next) => onUploadFiles(task.id, next)}
                  onDelete={(name) => onDeleteFile(task.id, name)}
                  onPreview={
                    onPreviewFile
                      ? (file) => onPreviewFile(task.id, file)
                      : undefined
                  }
                />
              </div>
              <div ref={activityRef} className="v2-panel-sec">
                <h3 className="v2-sec-title">
                  Activity
                  <span className="v2-sec-count">{comments.length}</span>
                </h3>
                <V2Comments
                  comments={comments}
                  users={users}
                  tasks={allTasks}
                  currentUserId={currentUserId}
                  viewerName={viewer}
                  draft={commentDraft}
                  onDraftChange={setCommentDraft}
                  loading={commentsLoading}
                  error={commentsError}
                  taskId={task.id}
                  taskCreatedAt={task.createdAt}
                  taskAuthorName={task.author}
                  taskLookup={taskLookup}
                  attentionReasonId={task.attentionReasonId}
                  changes={changes}
                  onAdd={(text) => onAddComment(task.id, text)}
                  onDelete={(commentId) => onDeleteComment(task.id, commentId)}
                />
              </div>
            </div>
          </>
        ) : null}
      </aside>
      <V2MoveMenu
        open={moveOpen && isView && Boolean(task)}
        anchor={moveBtnRef.current}
        task={task}
        onClose={() => setMoveOpen(false)}
        onMove={(status) => {
          if (task) onMoveTask(task.id, status);
          setMoveOpen(false);
          requestAnimationFrame(() =>
            moveBtnRef.current?.focus({ preventScroll: true }),
          );
        }}
      />
      <Dialog
        open={showUnsentConfirm}
        onOpenChange={(next) => {
          if (!next) setShowUnsentConfirm(false);
        }}
        title="Send comment?"
        description="You have an unsent comment. Do you want to send it before closing?"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowUnsentConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setShowUnsentConfirm(false);
                setCommentDraft("");
                onClose();
              }}
            >
              Discard &amp; Close
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const text = commentDraft.trim();
                setShowUnsentConfirm(false);
                if (text && task) onAddComment(task.id, text);
                setCommentDraft("");
                onClose();
              }}
            >
              Send &amp; Close
            </Button>
          </>
        }
      >
        <p className="v2-dialog-copy">
          {task ? `${v2TaskCode(task)} · ${task.title}` : ""}
        </p>
      </Dialog>
    </>
  );
}
