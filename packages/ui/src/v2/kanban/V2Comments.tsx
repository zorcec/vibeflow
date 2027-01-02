import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ArrowDown, Bot, Eye, EyeOff, Trash2 } from "lucide-react";
import { Avatar } from "../primitives";
import { MarkdownPreview, type MentionQuery } from "../../kanban/index";
import { resolveAttribution } from "../../kanban/attribution";
import {
  applyTaskRefQuery,
  applyUserMentionQuery,
  buildUserMentionDirectory,
  filterTaskRefCandidates,
  filterUserMentionCandidates,
  findTaskRefQuery,
  findUserMentionQuery,
  type TaskRefQuery,
} from "./mention-picker";
import type { Comment, V2Task, V2TaskChange, V2User } from "./types";
import { v2FormatRelative, v2TaskCode, v2UserFor } from "./utils";

export interface V2CommentsProps {
  comments: readonly Comment[];
  users: readonly V2User[];
  currentUserId: string;
  onAdd: (text: string) => void;
  onDelete: (commentId: string) => void;
  /** Controlled composer draft (lets the panel offer send-on-close). */
  draft?: string;
  onDraftChange?: (text: string) => void;
  loading?: boolean;
  error?: string | null;
  taskId?: string;
  taskCreatedAt?: string;
  taskAuthorName?: string;
  viewerName?: string;
  taskLookup?: (id: string) => { title: string; status: string } | undefined;
  /** Task index for the `#` picker (threaded from the detail panel). */
  tasks?: readonly V2Task[];
  /** Id of the comment carrying the needs-attention reason (amber tint). */
  attentionReasonId?: string;
  /** Status/field change rows for this task (from the host change logs). */
  changes?: readonly V2TaskChange[];
}

type PickerState =
  | { kind: "user"; query: MentionQuery; active: number }
  | { kind: "task"; query: TaskRefQuery; active: number };

type PickerOption =
  | {
      kind: "user";
      key: string;
      handle: string;
      token: string;
      detail: string;
      hover: string;
    }
  | {
      kind: "task";
      key: string;
      task: V2Task;
      token: string;
      detail: string;
      hover: string;
    };

const EMPTY_TASKS: readonly V2Task[] = [];
const EMPTY_CHANGES: readonly V2TaskChange[] = [];
const SHOW_UPDATES_KEY = "vibeflow-show-updates";
const CHANGE_VALUE_LIMIT = 28;

type FeedEntry =
  | { kind: "created"; key: string; sortKey: string }
  | { kind: "change"; key: string; sortKey: string; change: V2TaskChange; index: number }
  | { kind: "comment"; key: string; sortKey: string; comment: Comment; index: number };

function trimChangeValue(value: string): string {
  return value.length > CHANGE_VALUE_LIMIT
    ? `${value.slice(0, CHANGE_VALUE_LIMIT)}…`
    : value;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function V2Comments({
  comments,
  users,
  currentUserId,
  onAdd,
  onDelete,
  draft,
  onDraftChange,
  loading = false,
  error = null,
  taskId,
  taskCreatedAt,
  taskAuthorName,
  viewerName,
  taskLookup,
  tasks,
  attentionReasonId,
  changes = EMPTY_CHANGES,
}: V2CommentsProps) {
  const [internalText, setInternalText] = useState("");
  const [showUpdates, setShowUpdates] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SHOW_UPDATES_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [menuPosition, setMenuPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const scrollAfterAdd = useRef(false);
  const pickerMenuId = useId();
  const currentUser = v2UserFor(users, { assigneeId: currentUserId });
  const viewer = viewerName ?? currentUser.name;
  const text = draft !== undefined ? draft : internalText;
  const setText = (value: string) => {
    if (draft === undefined) setInternalText(value);
    onDraftChange?.(value);
  };
  const count = comments.length;
  const taskList = tasks ?? EMPTY_TASKS;

  const feedEntries = useMemo<FeedEntry[]>(() => {
    const entries: FeedEntry[] = [];
    if (taskCreatedAt) {
      entries.push({ kind: "created", key: "created", sortKey: taskCreatedAt });
    }
    changes.forEach((change, index) => {
      if (change.field === "attention") return;
      entries.push({
        kind: "change",
        key: `change:${change.id ?? `${change.timestamp}:${change.field}:${index}`}`,
        sortKey: change.timestamp,
        change,
        index,
      });
    });
    comments.forEach((comment, index) => {
      entries.push({
        kind: "comment",
        key: `comment:${comment.id}`,
        sortKey: comment.createdAt,
        comment,
        index,
      });
    });
    const rank = { created: 0, change: 1, comment: 2 } as const;
    return entries.sort((a, b) => {
      const byTime = a.sortKey.localeCompare(b.sortKey);
      if (byTime !== 0) return byTime;
      if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind];
      return (("index" in a ? a.index : 0) - ("index" in b ? b.index : 0));
    });
  }, [comments, changes, taskCreatedAt]);

  const systemEntryCount = useMemo(() => {
    let total = taskCreatedAt ? 1 : 0;
    for (const comment of comments) {
      if (comment.type === "system") total += 1;
    }
    for (const change of changes) {
      if (change.field !== "attention") total += 1;
    }
    return total;
  }, [comments, changes, taskCreatedAt]);

  const visibleEntries = showUpdates
    ? feedEntries
    : feedEntries.filter(
        (entry) =>
          entry.kind === "comment" && entry.comment.type !== "system",
      );

  const userDirectory = useMemo(
    () => buildUserMentionDirectory(users),
    [users],
  );

  const lookupTask = useCallback(
    (id: string) => {
      const fromHost = taskLookup?.(id);
      if (fromHost) return fromHost;
      const needle = id.toLowerCase();
      const hit = taskList.find((task) => {
        if (!task?.id) return false;
        return (
          task.id.toLowerCase() === needle ||
          (task.code ?? v2TaskCode(task)).toLowerCase() === needle
        );
      });
      return hit
        ? { title: hit.title ?? `Task ${id}`, status: hit.status ?? "unknown" }
        : undefined;
    },
    [taskLookup, taskList],
  );

  const taskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const task of taskList) {
      if (task?.id) ids.add(task.id);
    }
    return [...ids];
  }, [taskList]);

  const mentionLookup = useCallback(
    (handle: string) => userDirectory.byHandle.get(handle.toLowerCase())?.name,
    [userDirectory],
  );

  const pickerOptions = useMemo<PickerOption[]>(() => {
    if (!picker) return [];
    if (picker.kind === "user") {
      return filterUserMentionCandidates(
        userDirectory,
        picker.query.query,
      ).map((candidate) => {
        const user = userDirectory.byHandle.get(candidate.name.toLowerCase());
        const fullName = user?.name ?? candidate.name;
        return {
          kind: "user" as const,
          key: `user:${candidate.name}`,
          handle: candidate.name,
          token: `@${candidate.name}`,
          detail:
            fullName.toLowerCase() === candidate.name.toLowerCase()
              ? ""
              : fullName,
          hover: fullName,
        };
      });
    }
    return filterTaskRefCandidates(taskList, picker.query.query).map((task) => ({
      kind: "task" as const,
      key: `task:${task.id}`,
      task,
      token: `#${v2TaskCode(task)}`,
      detail: task.title ?? "",
      hover: task.title ?? task.id,
    }));
  }, [picker, userDirectory, taskList]);

  useEffect(() => {
    if (draft === undefined) setInternalText("");
  }, [taskId]);

  useEffect(() => {
    setPicker(null);
  }, [taskId]);

  useEffect(() => {
    if (!scrollAfterAdd.current) return;
    scrollAfterAdd.current = false;
    listRef.current?.lastElementChild?.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [count]);

  const toggleShowUpdates = () => {
    setShowUpdates((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_UPDATES_KEY, String(next));
      } catch {
        /* storage may be unavailable */
      }
      return next;
    });
  };

  useLayoutEffect(() => {
    if (!picker) {
      setMenuPosition(null);
      return;
    }
    const measure = () => {
      const input = inputRef.current;
      if (!input) return;
      const rect = input.getBoundingClientRect();
      const menuHeight = menuRef.current?.offsetHeight ?? 0;
      const width = Math.max(180, Math.min(340, rect.width));
      const left = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - width - 8),
      );
      const above = rect.top - menuHeight - 6;
      const below = rect.bottom + 6;
      const top =
        above >= 8
          ? above
          : Math.max(
              8,
              Math.min(below, window.innerHeight - menuHeight - 8),
            );
      setMenuPosition((prev) =>
        prev && prev.left === left && prev.top === top && prev.width === width
          ? prev
          : { left, top, width },
      );
    };
    measure();
    const menu = menuRef.current;
    const observer =
      typeof ResizeObserver !== "undefined" && menu
        ? new ResizeObserver(measure)
        : null;
    if (observer && menu) observer.observe(menu);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [picker?.kind, picker?.query.query, pickerOptions.length]);

  const updatePicker = (nextValue: string, cursor: number) => {
    const mentionQuery =
      userDirectory.candidates.length > 0
        ? findUserMentionQuery(nextValue, cursor)
        : null;
    const taskQuery =
      taskList.length > 0 ? findTaskRefQuery(nextValue, cursor) : null;
    let next: PickerState | null = null;
    if (mentionQuery && (!taskQuery || mentionQuery.start > taskQuery.start)) {
      if (filterUserMentionCandidates(userDirectory, mentionQuery.query).length > 0) {
        next = { kind: "user", query: mentionQuery, active: 0 };
      }
    } else if (
      taskQuery &&
      filterTaskRefCandidates(taskList, taskQuery.query).length > 0
    ) {
      next = { kind: "task", query: taskQuery, active: 0 };
    }
    setPicker(next);
  };

  const selectPickerOption = (index: number) => {
    const activePicker = picker;
    const option = pickerOptions[index];
    if (!activePicker || !option) return;
    const cursor = inputRef.current?.selectionStart ?? text.length;
    let result: { value: string; caret: number };
    if (option.kind === "user" && activePicker.kind === "user") {
      result = applyUserMentionQuery(
        text,
        activePicker.query,
        cursor,
        option.handle,
      );
    } else if (option.kind === "task" && activePicker.kind === "task") {
      result = applyTaskRefQuery(
        text,
        activePicker.query,
        cursor,
        option.task.id,
      );
    } else {
      return;
    }
    setText(result.value);
    setPicker(null);
    requestAnimationFrame(() => {
      const node = inputRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(result.caret, result.caret);
    });
  };

  const submit = () => {
    const next = text.trim();
    if (!next) return;
    scrollAfterAdd.current = true;
    setPicker(null);
    onAdd(next);
    setText("");
  };

  const portalHost =
    typeof document !== "undefined"
      ? ((rootRef.current?.closest(".vf2") as HTMLElement | null) ??
        document.body)
      : null;
  const menuOpen =
    Boolean(picker) && pickerOptions.length > 0 && Boolean(portalHost);

  const renderChangeRow = (entry: Extract<FeedEntry, { kind: "change" }>) => {
    const change = entry.change;
    const attribution = resolveAttribution({
      author: change.actor,
      agent: change.agent,
    });
    const displayName =
      attribution.kind === "api"
        ? "API"
        : attribution.human ?? (attribution.isAgent ? "Agent" : change.actor);
    return (
      <div
        key={entry.key}
        className="v2-activity-row v2-activity-change"
        data-role="v2-activity-change"
        data-change-field={change.field}
        title={
          change.from.length > CHANGE_VALUE_LIMIT ||
          change.to.length > CHANGE_VALUE_LIMIT
            ? `${change.from} → ${change.to}`
            : undefined
        }
      >
        <span aria-hidden="true" className="v2-activity-glyph">
          ✎
        </span>
        <span className="v2-activity-text">
          <span className="v2-change-actor">
            {displayName}
            {attribution.isAgent ? (
              <Bot
                aria-label="Agent action"
                className="v2-ic v2-ic-xs v2-agent-glyph"
              />
            ) : null}
          </span>{" "}
          <span className="v2-change-copy">
            changed <strong>{change.field}</strong>
          </span>
          <span className="v2-change-pills">
            <span className="v2-change-from" data-role="v2-change-from">
              {trimChangeValue(change.from)}
            </span>
            <span aria-hidden="true">→</span>
            <span className="v2-change-to" data-role="v2-change-to">
              {trimChangeValue(change.to)}
            </span>
          </span>
        </span>
        <span className="v2-activity-time">
          {v2FormatRelative(change.timestamp)}
        </span>
      </div>
    );
  };

  const renderCommentRow = (
    entry: Extract<FeedEntry, { kind: "comment" }>,
  ) => {
    const comment = entry.comment;
    const isSystem = comment.type === "system";
    const attribution = resolveAttribution({
      author: comment.author,
      authorName: comment.authorName,
      viewer,
    });
    const displayName =
      attribution.kind === "api"
        ? "API"
        : attribution.human ??
          (attribution.isAgent ? "Agent" : "Unknown");
    const user = v2UserFor(users, {
      assigneeId: comment.author,
      authorName: displayName,
    });
    const own =
      comment.isOwnComment === true ||
      comment.author === currentUserId ||
      (comment.author === "user" && currentUserId === "user");
    if (isSystem) {
      return (
        <div
          key={entry.key}
          className="v2-activity-row"
          data-role="v2-activity-system"
        >
          <span aria-hidden="true" className="v2-activity-glyph">
            •
          </span>
          <span className="v2-activity-text">
            <MarkdownPreview
              markdown={comment.text}
              className="v2-activity-md"
              taskLookup={lookupTask}
              taskIds={taskIds}
              mentionLookup={mentionLookup}
            />
          </span>
          <span className="v2-activity-time">
            {v2FormatRelative(comment.createdAt)}
          </span>
        </div>
      );
    }
    const isAttentionReason =
      typeof attentionReasonId === "string" &&
      attentionReasonId.length > 0 &&
      comment.id === attentionReasonId;
    return (
      <div
        key={entry.key}
        className="v2-comment"
        data-comment-id={comment.id}
        data-attention={isAttentionReason ? "reason" : undefined}
        title={
          isAttentionReason
            ? "Needs attention — this comment carries the flag reason"
            : undefined
        }
      >
        <Avatar
          name={displayName}
          initials={user.initials}
          tone={user.tone}
          decorative
        />
        <div className="v2-comment-body">
          <div className="v2-comment-head">
            <span className="v2-comment-name">
              {displayName}
              {attribution.isAgent ? (
                <Bot
                  aria-label="Agent action"
                  className="v2-ic v2-ic-xs v2-agent-glyph"
                />
              ) : null}
            </span>
            <span className="v2-comment-time">
              {v2FormatRelative(comment.createdAt)}
            </span>
            {own ? (
              <button
                type="button"
                className="v2-comment-delete"
                aria-label={`Delete comment by ${displayName}`}
                title="Delete comment"
                onClick={() => onDelete(comment.id)}
              >
                <Trash2 aria-hidden="true" className="v2-ic v2-ic-xs" />
              </button>
            ) : null}
          </div>
          <MarkdownPreview
            markdown={comment.text}
            className="v2-comment-text"
            taskLookup={lookupTask}
            taskIds={taskIds}
            mentionLookup={mentionLookup}
          />
        </div>
      </div>
    );
  };

  return (
    <div data-role="v2-comments" ref={rootRef}>
      {systemEntryCount > 0 ? (
        <div className="v2-activity-head" data-role="v2-activity-head">
          <span className="v2-activity-hidden-note">
            {!showUpdates
              ? `${systemEntryCount} system event${systemEntryCount !== 1 ? "s" : ""} hidden`
              : ""}
          </span>
          <button
            type="button"
            id="v2-toggle-updates"
            className="v2-activity-toggle"
            data-role="v2-activity-toggle"
            aria-pressed={showUpdates}
            aria-label={
              showUpdates
                ? "Hide system events"
                : `Show ${systemEntryCount} system event${systemEntryCount !== 1 ? "s" : ""}`
            }
            title={
              showUpdates
                ? "Hide system events"
                : `Show ${systemEntryCount} system event${systemEntryCount !== 1 ? "s" : ""}`
            }
            onClick={toggleShowUpdates}
          >
            {showUpdates ? (
              <Eye aria-hidden="true" className="v2-ic v2-ic-sm" />
            ) : (
              <EyeOff aria-hidden="true" className="v2-ic v2-ic-sm" />
            )}
          </button>
        </div>
      ) : null}
      <div className="v2-comment-list" ref={listRef}>
        {loading && count === 0 ? (
          <div className="v2-empty-note">Loading activity…</div>
        ) : error ? (
          <div className="v2-form-error" role="alert">
            {error}
          </div>
        ) : (
          <>
            {visibleEntries.map((entry) => {
              if (entry.kind === "created") {
                return (
                  <div
                    key={entry.key}
                    className="v2-activity-row"
                    data-role="v2-activity-created"
                  >
                    <span aria-hidden="true" className="v2-activity-glyph">
                      ✦
                    </span>
                    <span className="v2-activity-text">
                      Task created
                      {taskAuthorName ? ` by ${taskAuthorName}` : ""}
                    </span>
                    <span className="v2-activity-time">
                      {v2FormatRelative(entry.sortKey)}
                    </span>
                  </div>
                );
              }
              if (entry.kind === "change") return renderChangeRow(entry);
              return renderCommentRow(entry);
            })}
            {count === 0 ? (
              <div className="v2-empty-note">No comments yet.</div>
            ) : null}
          </>
        )}
      </div>
      <form
        className="v2-comment-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Avatar
          name={currentUser.name}
          initials={currentUser.initials}
          tone={currentUser.tone}
          size="md"
          decorative
        />
        <input
          ref={inputRef}
          value={text}
          placeholder="Write a comment…"
          aria-label="Write a comment"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? pickerMenuId : undefined}
          aria-activedescendant={
            menuOpen && picker
              ? `${pickerMenuId}-opt-${picker.active}`
              : undefined
          }
          onChange={(event) => {
            const next = event.currentTarget.value;
            setText(next);
            updatePicker(next, event.currentTarget.selectionStart ?? next.length);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey)
            ) {
              event.preventDefault();
              submit();
              return;
            }
            if (!picker || pickerOptions.length === 0) return;
            switch (event.key) {
              case "ArrowDown":
                event.preventDefault();
                setPicker((prev) =>
                  prev
                    ? {
                        ...prev,
                        active: (prev.active + 1) % pickerOptions.length,
                      }
                    : prev,
                );
                break;
              case "ArrowUp":
                event.preventDefault();
                setPicker((prev) =>
                  prev
                    ? {
                        ...prev,
                        active:
                          (prev.active - 1 + pickerOptions.length) %
                          pickerOptions.length,
                      }
                    : prev,
                );
                break;
              case "Enter":
                event.preventDefault();
                selectPickerOption(picker.active);
                break;
              case "Escape":
                event.preventDefault();
                event.stopPropagation();
                setPicker(null);
                break;
              case "Tab":
                setPicker(null);
                break;
              default:
                break;
            }
          }}
          onBlur={() => {
            setPicker(null);
          }}
        />
        <button
          type="submit"
          className="v2-send-btn"
          aria-label="Send comment"
          disabled={!text.trim()}
        >
          <ArrowDown aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
      </form>
      {menuOpen && picker && portalHost
        ? createPortal(
            <div
              ref={menuRef}
              id={pickerMenuId}
              role="listbox"
              aria-label={
                picker.kind === "user" ? "Mention a user" : "Reference a task"
              }
              data-role="v2-mention-picker"
              data-picker-kind={picker.kind}
              data-mention-suggest={picker.kind === "user" ? "true" : undefined}
              data-task-ref-suggest={
                picker.kind === "task" ? "true" : undefined
              }
              className="v2-menu v2-mention-menu"
              style={{
                left: menuPosition?.left ?? -9999,
                top: menuPosition?.top ?? -9999,
                width: menuPosition?.width ?? 280,
                visibility: menuPosition ? "visible" : "hidden",
              }}
            >
              {pickerOptions.map((option, index) => (
                <button
                  key={option.key}
                  id={`${pickerMenuId}-opt-${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === picker.active}
                  data-v2-picker-item={option.key}
                  className="v2-menu-item v2-mention-item"
                  title={option.hover}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    selectPickerOption(index);
                  }}
                  onMouseEnter={() => {
                    setPicker((prev) =>
                      prev ? { ...prev, active: index } : prev,
                    );
                  }}
                >
                  <span className="v2-mention-token">{option.token}</span>
                  {option.detail ? (
                    <span className="v2-mention-detail">{option.detail}</span>
                  ) : null}
                </button>
              ))}
            </div>,
            portalHost,
          )
        : null}
    </div>
  );
}
