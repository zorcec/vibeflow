import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, Bot, Trash2 } from "lucide-react";
import { Avatar } from "../primitives";
import { MarkdownPreview } from "../../kanban/index";
import { resolveAttribution } from "../../kanban/attribution";
import type { Comment, V2User } from "./types";
import { v2FormatRelative, v2UserFor } from "./utils";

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
}: V2CommentsProps) {
  const [internalText, setInternalText] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollAfterAdd = useRef(false);
  const currentUser = v2UserFor(users, { assigneeId: currentUserId });
  const viewer = viewerName ?? currentUser.name;
  const text = draft !== undefined ? draft : internalText;
  const setText = (value: string) => {
    if (draft === undefined) setInternalText(value);
    onDraftChange?.(value);
  };
  const count = comments.length;

  useEffect(() => {
    if (draft === undefined) setInternalText("");
  }, [taskId]);

  useEffect(() => {
    if (!scrollAfterAdd.current) return;
    scrollAfterAdd.current = false;
    listRef.current?.lastElementChild?.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [count]);

  const submit = () => {
    const next = text.trim();
    if (!next) return;
    scrollAfterAdd.current = true;
    onAdd(next);
    setText("");
  };

  return (
    <div data-role="v2-comments">
      <div className="v2-comment-list" ref={listRef}>
        {taskCreatedAt ? (
          <div className="v2-activity-row" data-role="v2-activity-created">
            <span aria-hidden="true" className="v2-activity-glyph">
              ✦
            </span>
            <span className="v2-activity-text">
              Task created
              {taskAuthorName ? ` by ${taskAuthorName}` : ""}
            </span>
            <span className="v2-activity-time">
              {v2FormatRelative(taskCreatedAt)}
            </span>
          </div>
        ) : null}
        {loading && count === 0 ? (
          <div className="v2-empty-note">Loading activity…</div>
        ) : error ? (
          <div className="v2-form-error" role="alert">
            {error}
          </div>
        ) : count === 0 ? (
          <div className="v2-empty-note">No comments yet.</div>
        ) : (
          comments.map((comment) => {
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
                  key={comment.id}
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
                      taskLookup={taskLookup}
                    />
                  </span>
                  <span className="v2-activity-time">
                    {v2FormatRelative(comment.createdAt)}
                  </span>
                </div>
              );
            }
            return (
              <div key={comment.id} className="v2-comment">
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
                    taskLookup={taskLookup}
                  />
                </div>
              </div>
            );
          })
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
          value={text}
          placeholder="Write a comment…"
          aria-label="Write a comment"
          autoComplete="off"
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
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
    </div>
  );
}
