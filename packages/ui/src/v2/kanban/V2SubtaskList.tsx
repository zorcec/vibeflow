import React, { useState } from "react";
import { X } from "lucide-react";
import { cn } from "../../primitives";
import { Avatar, Select } from "../primitives";
import type { TaskStatus, V2Task, V2User } from "./types";
import {
  v2StatusClass,
  v2StatusOptions,
  v2StatusTone,
  v2TaskCode,
  v2UserFor,
} from "./utils";

export interface V2SubtaskListProps {
  parent: V2Task;
  children: readonly V2Task[];
  users: readonly V2User[];
  onOpenTask: (taskId: string) => void;
  onChangeStatus: (childId: string, status: TaskStatus) => void;
  onUnlink: (childId: string) => void;
  onAdd: (title: string) => void;
}

export function V2SubtaskList({
  parent,
  children,
  users,
  onOpenTask,
  onChangeStatus,
  onUnlink,
  onAdd,
}: V2SubtaskListProps) {
  const [title, setTitle] = useState("");
  const statusOptions = v2StatusOptions();
  const parentCode = v2TaskCode(parent);

  return (
    <div data-role="v2-subtask-list">
      <div className="v2-subtask-rows">
        {children.length === 0 ? (
          <div className="v2-empty-note">
            No subtasks yet — add one below or drop a task card onto this card.
          </div>
        ) : (
          children.map((child) => {
            const code = v2TaskCode(child);
            const user = v2UserFor(users, child);
            return (
              <div
                key={child.id}
                className={cn(
                  "v2-subtask-row",
                  v2StatusClass(child.status),
                  child.status === "done" && "is-done",
                )}
              >
                <button
                  type="button"
                  className="v2-subtask-main"
                  title={`Open ${code} · ${child.title}`}
                  onClick={() => onOpenTask(child.id)}
                >
                  <span aria-hidden="true" className="v2-st-dot" />
                  <span className="v2-sub-code">{code}</span>
                  <span className="v2-sub-title" title={child.title}>
                    {child.title}
                  </span>
                  <Avatar
                    name={user.name}
                    initials={user.initials}
                    tone={user.tone}
                    size="sm"
                    decorative
                  />
                </button>
                <Select
                  variant="inline"
                  tone={v2StatusTone(child.status)}
                  className="v2-sub-status"
                  value={child.status}
                  options={statusOptions}
                  onValueChange={(value) =>
                    onChangeStatus(child.id, value as TaskStatus)
                  }
                  aria-label={`Status of ${code}`}
                />
                <button
                  type="button"
                  className="v2-sub-unlink"
                  aria-label={`Make ${code} a root task`}
                  title="Move out of subtasks"
                  onClick={() => onUnlink(child.id)}
                >
                  <X aria-hidden="true" className="v2-ic v2-ic-sm" />
                </button>
              </div>
            );
          })
        )}
      </div>
      <form
        className="v2-subtask-add"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          const next = title.trim();
          if (!next) return;
          onAdd(next);
          setTitle("");
        }}
      >
        <input
          value={title}
          placeholder="Add a subtask…"
          aria-label={`Add a subtask to ${parentCode}`}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        <button type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}
