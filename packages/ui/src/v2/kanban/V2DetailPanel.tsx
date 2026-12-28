import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import {
  IconButton,
  PriorityChip,
  Select,
  StatusPill,
  Textarea,
} from "../primitives";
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
  V2Task,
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
  draft: V2TaskDraft | null;
  formError: string | null;
  savedTick: number;
  comments: readonly Comment[];
  files: readonly FileEntry[];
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
}

// Prototype C′ auto-save confirmation flash window.
const SAVED_FLASH_MS = 1600;

export function V2DetailPanel({
  mode,
  task,
  allTasks,
  users,
  currentUserId,
  draft,
  formError,
  savedTick,
  comments,
  files,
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
}: V2DetailPanelProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState(() => task?.title ?? "");
  const [descDraft, setDescDraft] = useState(() => task?.description ?? "");
  const [saved, setSaved] = useState(false);

  const isCreate = mode === "create";
  const isEdit = mode === "edit";
  const isView = mode === "view";
  const isForm = isCreate || isEdit;
  const open =
    mode !== "closed" && (isCreate || isEdit ? Boolean(draft) : Boolean(task));
  const statusOptions = useMemo(() => v2StatusOptions(), []);

  useEffect(() => {
    setMoveOpen(false);
    if (task) {
      setTitleDraft(task.title);
      setDescDraft(task.description ?? "");
    } else {
      setTitleDraft("");
      setDescDraft("");
    }
  }, [task?.id, mode]);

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

  const parentId = task ? v2ParentId(task) : null;
  const parentTask = parentId
    ? allTasks.find((item) => item.id === parentId) ?? null
    : null;
  const children = task
    ? allTasks.filter((item) => v2ParentId(item) === task.id)
    : [];
  const descendantIds = task ? new Set(v2DescendantIds(allTasks, task.id)) : new Set<string>();
  const parentCandidates = allTasks.filter(
    (candidate) =>
      candidate.id !== task?.id &&
      v2IsRoot(candidate) &&
      !descendantIds.has(candidate.id),
  );
  const subtaskDone = children.filter((child) => child.status === "done").length;
  const agentLabel = task ? task.agentPhase ?? task.agent : undefined;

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
    const previous = task.description ?? "";
    if (descDraft !== previous) {
      onPatch({ description: descDraft }, ["description"]);
    }
  };

  const headerView = task ? (
    <>
      <h2 className="v2-sr-only">Task details</h2>
      <div className="v2-dh-row">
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
        <IconButton
          label="Close task details"
          size="sm"
          onClick={onClose}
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
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        id="v2-detail-panel"
        className={open ? "v2-detail is-open" : "v2-detail"}
        role="complementary"
        aria-label={isCreate ? "New task" : "Task details"}
        aria-hidden={open ? undefined : "true"}
        tabIndex={-1}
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
              />
            </div>
          </>
        ) : null}
        {open && isView && task ? (
          <>
            <div className="v2-detail-head">{headerView}</div>
            <div className="v2-detail-body">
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
                onPatch={onPatch}
                onParentChange={(nextParent) =>
                  onParentChange(task.id, nextParent)
                }
              />
              <div className="v2-panel-sec">
                <h3 className="v2-sec-title">Description</h3>
                <Textarea
                  autoExpand
                  minHeight={84}
                  className="v2-detail-desc-input"
                  aria-label="Description"
                  placeholder="Add context, links, acceptance criteria…"
                  value={descDraft}
                  onChange={(event) => setDescDraft(event.currentTarget.value)}
                  onBlur={commitDescription}
                />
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
              <V2Files
                files={files}
                onUpload={(next) => onUploadFiles(task.id, next)}
                onDelete={(name) => onDeleteFile(task.id, name)}
              />
              <div className="v2-panel-sec">
                <h3 className="v2-sec-title">
                  Activity
                  <span className="v2-sec-count">{comments.length}</span>
                </h3>
                <V2Comments
                  comments={comments}
                  users={users}
                  currentUserId={currentUserId}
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
          requestAnimationFrame(() => moveBtnRef.current?.focus({ preventScroll: true }));
        }}
      />
    </>
  );
}
