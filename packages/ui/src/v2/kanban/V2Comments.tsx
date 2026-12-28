import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, Trash2 } from "lucide-react";
import { Avatar } from "../primitives";
import type { Comment, V2User } from "./types";
import { v2FormatRelative, v2UserFor } from "./utils";

export interface V2CommentsProps {
  comments: readonly Comment[];
  users: readonly V2User[];
  currentUserId: string;
  onAdd: (text: string) => void;
  onDelete: (commentId: string) => void;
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
}: V2CommentsProps) {
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollAfterAdd = useRef(false);
  const currentUser = v2UserFor(users, { assigneeId: currentUserId });
  const count = comments.length;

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
        {count === 0 ? (
          <div className="v2-empty-note">No comments yet.</div>
        ) : (
          comments.map((comment) => {
            const user = v2UserFor(users, {
              assigneeId: comment.author,
              authorName: comment.authorName,
            });
            const name = comment.authorName ?? user.name;
            const own =
              comment.isOwnComment === true ||
              comment.author === currentUserId;
            return (
              <div key={comment.id} className="v2-comment">
                <Avatar
                  name={name}
                  initials={user.initials}
                  tone={user.tone}
                  decorative
                />
                <div className="v2-comment-body">
                  <div className="v2-comment-head">
                    <span className="v2-comment-name">{name}</span>
                    <span className="v2-comment-time">
                      {v2FormatRelative(comment.createdAt)}
                    </span>
                    {own ? (
                      <button
                        type="button"
                        className="v2-comment-delete"
                        aria-label={`Delete comment by ${name}`}
                        title="Delete comment"
                        onClick={() => onDelete(comment.id)}
                      >
                        <Trash2 aria-hidden="true" className="v2-ic v2-ic-xs" />
                      </button>
                    ) : null}
                  </div>
                  <div className="v2-comment-text">{comment.text}</div>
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
