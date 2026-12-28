import React, { useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  Bell,
  Check,
  GripVertical,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
} from "lucide-react";
import { cn } from "../../primitives";
import {
  Avatar,
  PriorityChip,
  ProgressMetric,
} from "../primitives";
import { V2CardSubtasks } from "./V2CardSubtasks";
import type { V2Task, V2User } from "./types";
import {
  v2FormatRelative,
  v2PriorityLabel,
  v2TaskCode,
  v2TypeLabel,
  v2UserFor,
  type V2Progress,
} from "./utils";

export interface V2TaskCardProps {
  task: V2Task;
  users: readonly V2User[];
  childTasks: readonly V2Task[];
  progress: V2Progress;
  fileCount: number;
  selected: boolean;
  subtasksExpanded: boolean;
  source?: boolean;
  nestTarget?: boolean;
  nestLabel?: string;
  onOpen: (taskId: string) => void;
  onOpenChild: (taskId: string) => void;
  onOpenActivity?: (taskId: string) => void;
  onToggleSubtasks: (taskId: string) => void;
  onOpenMenu: (taskId: string, anchor: HTMLElement) => void;
  onRequestUnlinkChild?: (childId: string) => void;
  onGripPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  onCardPointerDown: (taskId: string, event: ReactPointerEvent) => void;
  onKeyboardDrag: (taskId: string) => boolean | void;
}

export const V2TaskCard = React.memo(function V2TaskCard({
  task,
  users,
  childTasks,
  progress,
  fileCount,
  selected,
  subtasksExpanded,
  source = false,
  nestTarget = false,
  nestLabel,
  onOpen,
  onOpenChild,
  onOpenActivity,
  onToggleSubtasks,
  onOpenMenu,
  onRequestUnlinkChild,
  onGripPointerDown,
  onCardPointerDown,
  onKeyboardDrag,
}: V2TaskCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const user = v2UserFor(users, task);
  const code = v2TaskCode(task);
  const isDone = task.status === "done";
  const priority = v2PriorityLabel(task.priority);
  const typeLabel = v2TypeLabel(task.type);
  const agentLabel = task.agentPhase ?? task.agent;
  const tags = task.tags ?? [];
  const verified = task.verified === true;
  const commentCount = task.commentCount ?? 0;
  const needsAttention = task.needsAttention === true;
  const label = `${code}: ${task.title}. ${priority}, ${typeLabel}. Assigned to ${user.name}.${verified ? " Verified." : ""}${task.unread ? " Unread." : ""}${needsAttention ? " Needs attention." : ""}`;

  const stopButton = (event: React.MouseEvent) => {
    event.stopPropagation();
  };

  const cardProps = {
    ref: cardRef,
    role: "listitem",
    tabIndex: 0,
    "data-v2-card-id": task.id,
    "data-priority": priority,
    "data-v2-nest-label": nestTarget ? nestLabel : undefined,
    "aria-label": label,
    className: cn(
      "v2-task-card",
      isDone && "is-done",
      selected && "is-selected",
      source && "is-source",
      nestTarget && "is-nest-target",
    ),
    onClick: (event: React.MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("button")) return;
      onOpen(task.id);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onOpen(task.id);
      } else if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        const anchor = moreRef.current ?? cardRef.current;
        if (anchor) onOpenMenu(task.id, anchor);
      }
    },
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      onCardPointerDown(task.id, event);
    },
  } as const;

  if (isDone) {
    return (
      <div {...cardProps}>
        {task.unread ? (
          <span className="v2-unread-dot" title="Unread" aria-label="Unread" />
        ) : null}
        <span className="v2-done-check" aria-hidden="true">
          <Check className="v2-ic" />
        </span>
        <span className="v2-done-main">
          <span className="v2-task-code">{code}</span>
          <span className="v2-done-title" title={task.title}>
            {task.title}
          </span>
        </span>
        {childTasks.length > 0 ? (
          <span
            className="v2-done-kids"
            title={`${childTasks.length} subtask${childTasks.length > 1 ? "s" : ""} · open card to see them`}
          >
            ↳ {childTasks.length}
          </span>
        ) : null}
        {needsAttention ? (
          <button
            type="button"
            className="v2-card-attention"
            aria-label={`Needs attention — open ${code} activity`}
            title="Needs attention — open activity feed"
            onPointerDown={stopButton}
            onClick={(event) => {
              event.stopPropagation();
              (onOpenActivity ?? onOpen)(task.id);
            }}
          >
            <Bell aria-hidden="true" className="v2-ic v2-ic-sm" />
          </button>
        ) : null}
        <span className="v2-done-age">
          {v2FormatRelative(task.updatedAt)}
        </span>
        <Avatar
          name={user.name}
          initials={user.initials}
          tone={user.tone}
          size="sm"
          decorative
        />
        <button
          type="button"
          className="v2-card-grip"
          aria-label={`Drag ${code} to another lane`}
          title="Drag to move"
          onPointerDown={(event) => onGripPointerDown(task.id, event)}
          onKeyDown={(event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              const started = onKeyboardDrag(task.id);
              if (started !== false) event.stopPropagation();
            }
          }}
          onClick={stopButton}
        >
          <GripVertical aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
      </div>
    );
  }

  return (
    <div {...cardProps}>
      <div className="v2-card-top">
        {task.unread ? (
          <span className="v2-unread-dot" title="Unread" aria-label="Unread" />
        ) : null}
        <PriorityChip priority={task.priority} />
        <span className="v2-task-code">{code}</span>
        {agentLabel ? (
          <span
            className="v2-agent-chip"
            title={`An agent is ${agentLabel} this task`}
          >
            <i aria-hidden="true" />
            Agent {agentLabel}
          </span>
        ) : null}
        <span className="v2-spacer" />
        <button
          type="button"
          className="v2-card-grip"
          aria-label={`Drag ${code} to another lane`}
          title="Drag to move"
          onPointerDown={(event) => onGripPointerDown(task.id, event)}
          onKeyDown={(event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              const started = onKeyboardDrag(task.id);
              if (started !== false) event.stopPropagation();
            }
          }}
          onClick={stopButton}
        >
          <GripVertical aria-hidden="true" className="v2-ic v2-ic-sm" />
        </button>
        <button
          ref={moreRef}
          type="button"
          className="v2-card-more"
          aria-label={`Actions for ${code}`}
          aria-haspopup="menu"
          onClick={(event) => {
            event.stopPropagation();
            onOpenMenu(task.id, event.currentTarget);
          }}
          onPointerDown={stopButton}
        >
          <MoreHorizontal aria-hidden="true" className="v2-ic" />
        </button>
      </div>
      <h3 className="v2-card-title" title={task.title}>
        {task.title}
      </h3>
      <div className="v2-card-foot">
        <div className="v2-card-tags">
          {tags.length > 0 ? (
            <>
              <span className="v2-tag">{tags[0]}</span>
              {tags.length > 1 ? (
                <span className="v2-tag v2-tag-more">+{tags.length - 1}</span>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="v2-card-metrics">
          {needsAttention ? (
            <button
              type="button"
              className="v2-card-attention"
              aria-label={`Needs attention — open ${code} activity`}
              title="Needs attention — open activity feed"
              onPointerDown={stopButton}
              onClick={(event) => {
                event.stopPropagation();
                (onOpenActivity ?? onOpen)(task.id);
              }}
            >
              <Bell aria-hidden="true" className="v2-ic v2-ic-sm" />
            </button>
          ) : null}
          {commentCount > 0 ? (
            <button
              type="button"
              className="v2-card-comment-btn"
              aria-label={`${commentCount} comment${commentCount === 1 ? "" : "s"} — open ${code} activity`}
              title={`${commentCount} comment${commentCount === 1 ? "" : "s"}`}
              onPointerDown={stopButton}
              onClick={(event) => {
                event.stopPropagation();
                (onOpenActivity ?? onOpen)(task.id);
              }}
            >
              <MessageSquare aria-hidden="true" className="v2-ic v2-ic-sm" />
              <span className="v2-progress-num">{commentCount}</span>
            </button>
          ) : null}
          <ProgressMetric
            done={progress.done}
            total={progress.total}
            className="is-prog"
          />
          {fileCount > 0 ? (
            <span
              className="v2-progress-metric is-files"
              role="img"
              aria-label={`${fileCount} file${fileCount > 1 ? "s" : ""}`}
              title={`${fileCount} file${fileCount > 1 ? "s" : ""}`}
            >
              <Paperclip aria-hidden="true" className="v2-ic v2-ic-sm" />
              <span className="v2-progress-num">{fileCount}</span>
            </span>
          ) : (
            <span
              className="v2-progress-metric is-files"
              aria-hidden="true"
            />
          )}
          <span
            className="v2-verify-slot"
            title={verified ? "Verified" : undefined}
          >
            {verified ? (
              <Check aria-hidden="true" className="v2-ic" />
            ) : null}
          </span>
          <Avatar
            name={user.name}
            initials={user.initials}
            tone={user.tone}
            size="sm"
            decorative
          />
        </div>
      </div>
      {childTasks.length > 0 ? (
        <V2CardSubtasks
          task={task}
          children={childTasks}
          expanded={subtasksExpanded}
          onToggle={onToggleSubtasks}
          onOpenChild={onOpenChild}
          onRequestUnlinkChild={onRequestUnlinkChild}
        />
      ) : null}
    </div>
  );
});
