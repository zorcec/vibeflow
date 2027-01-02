import React, { useEffect, useState } from "react";
import {
  Avatar,
  InlineInput,
  ProgressMetric,
  Select,
  TagInput,
} from "../primitives";
import type {
  Priority,
  TaskStatus,
  TaskType,
  V2Task,
  V2User,
} from "./types";
import {
  v2AssigneeOptions,
  v2FormatRelative,
  v2ParentId,
  v2PriorityOptions,
  v2StatusOptions,
  v2TaskCode,
  v2TypeLabel,
  v2TypeOptions,
  v2UserFor,
  type V2Progress,
} from "./utils";

export interface V2MetaGridProps {
  task: V2Task;
  users: readonly V2User[];
  parentCandidates: readonly V2Task[];
  subtaskProgress: V2Progress;
  fileCount: number;
  /** Board tag pool fed to the tag input's suggestion dropdown. */
  allTags?: readonly string[];
  onPatch: (patch: Partial<V2Task>, fields: string[]) => void;
  onParentChange: (parentId: string | null) => void;
}

export function V2MetaGrid({
  task,
  users,
  parentCandidates,
  subtaskProgress,
  fileCount,
  allTags = [],
  onPatch,
  onParentChange,
}: V2MetaGridProps) {
  const user = v2UserFor(users, task);
  const priorityOptions = v2PriorityOptions();
  const statusOptions = v2StatusOptions();
  const typeOptions = v2TypeOptions();
  const assigneeOptions = [
    { value: "", label: "Unassigned" },
    ...v2AssigneeOptions(users),
  ];
  const canonicalType = v2TypeLabel(task.type);
  const typeValue = typeOptions.some((option) => option.value === canonicalType)
    ? canonicalType
    : "Task";
  const [branch, setBranch] = useState(task.branchName ?? "");

  useEffect(() => {
    setBranch(task.branchName ?? "");
  }, [task.id, task.branchName]);

  const parentId = v2ParentId(task) ?? "";
  const parentOptions = [
    { value: "", label: "None — root task" },
    ...parentCandidates.map((candidate) => ({
      value: candidate.id,
      label: `${v2TaskCode(candidate)} — ${candidate.title}`,
    })),
  ];

  const commitBranch = () => {
    const next = branch.trim();
    if (next === (task.branchName ?? "")) return;
    onPatch({ branchName: next || undefined }, ["branch"]);
  };

  const sourceSelector =
    task.cssSelector ||
    (task.selector && task.selector !== "/" ? task.selector : "");
  const hasSource = Boolean(task.component || task.file || sourceSelector);
  const fileLine = task.file
    ? `${task.file}${task.line != null ? `:${task.line}` : ""}${task.col != null ? `:${task.col}` : ""}`
    : "";
  const sourceText = fileLine || sourceSelector;
  const sourceTitle = [fileLine, sourceSelector].filter(Boolean).join(" · ");

  return (
    <div className="v2-meta-grid" data-role="v2-meta-grid">
      <div className="v2-meta-item">
        <span className="v2-meta-label">Priority</span>
        <Select
          variant="inline"
          value={task.priority ?? "Medium"}
          options={priorityOptions}
          onValueChange={(value) =>
            onPatch({ priority: value as Priority }, ["priority"])
          }
          aria-label="Priority"
        />
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Assignee</span>
        <span className="v2-meta-value">
          <Avatar
            name={user.name}
            initials={user.initials}
            tone={user.tone}
            size="sm"
            decorative
          />
          <Select
            variant="inline"
            value={task.assigneeId ?? ""}
            options={assigneeOptions}
            onValueChange={(value) => {
              const next = users.find((entry) => entry.id === value);
              onPatch(
                {
                  assigneeId: value,
                  assigneeName: next?.name,
                },
                ["assignee"],
              );
            }}
            aria-label="Assignee"
          />
        </span>
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Status</span>
        <Select
          variant="inline"
          value={task.status}
          options={statusOptions}
          onValueChange={(value) =>
            onPatch({ status: value as TaskStatus }, ["status"])
          }
          aria-label="Status"
        />
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Type</span>
        <Select
          variant="inline"
          value={typeValue}
          options={typeOptions}
          onValueChange={(value) =>
            onPatch({ type: value as TaskType }, ["type"])
          }
          aria-label="Type"
        />
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Subtasks</span>
        <span className="v2-meta-value">
          {subtaskProgress.total > 0 ? (
            <ProgressMetric
              done={subtaskProgress.done}
              total={subtaskProgress.total}
              suffix="complete"
            />
          ) : (
            <span className="v2-meta-sub">None</span>
          )}
        </span>
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Files</span>
        <span className="v2-meta-value">
          <span className="v2-meta-num">{fileCount}</span>
          <span className="v2-meta-sub">attached</span>
        </span>
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Branch</span>
        <InlineInput
          mono
          value={branch}
          placeholder="branch name"
          aria-label="Branch"
          autoComplete="off"
          onChange={(event) => setBranch(event.currentTarget.value)}
          onBlur={commitBranch}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </div>
      <div className="v2-meta-item">
        <span className="v2-meta-label">Updated</span>
        <span className="v2-meta-value">
          <span className="v2-meta-sub">
            {v2FormatRelative(task.updatedAt)}
          </span>
        </span>
      </div>
      {hasSource ? (
        <div
          className="v2-meta-item full v2-meta-source"
          data-role="v2-meta-source"
        >
          <span className="v2-meta-label">Source</span>
          <span className="v2-meta-value v2-meta-source-value">
            {task.component ? (
              <span
                className="v2-source-chip"
                data-role="v2-source-component"
                title={`Component ${task.component}`}
              >
                <span aria-hidden="true">⬡</span>
                <span className="v2-source-chip-name">{task.component}</span>
              </span>
            ) : null}
            {sourceText ? (
              <span
                className="v2-source-pill"
                data-role="v2-source-location"
                title={sourceTitle}
              >
                {sourceText}
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      <div className="v2-meta-item full">
        <span className="v2-meta-label">Tags</span>
        <TagInput
          variant="inline"
          value={task.tags ?? []}
          suggestions={allTags}
          onChange={(tags) => onPatch({ tags }, ["tags"])}
          placeholder="Add tags, comma separated"
          aria-label="Tags"
        />
      </div>
      <div className="v2-meta-item full">
        <span className="v2-meta-label">Parent task</span>
        <Select
          variant="inline"
          value={parentId}
          options={parentOptions}
          onValueChange={(value) => onParentChange(value || null)}
          aria-label="Parent task"
        />
      </div>
    </div>
  );
}
