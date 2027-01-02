import React, { useEffect, useId, useRef } from "react";
import { Button, Input, Select, TagInput, Textarea } from "../primitives";
import type { Priority, TaskStatus, TaskType, V2TaskDraft, V2User } from "./types";
import {
  v2AssigneeOptions,
  v2PriorityOptions,
  v2StatusOptions,
  v2TaskCode,
  v2TypeOptions,
} from "./utils";

export interface V2TaskFormProps {
  mode: "create" | "edit";
  draft: V2TaskDraft;
  onChange: (draft: V2TaskDraft | ((prev: V2TaskDraft) => V2TaskDraft)) => void;
  onSubmit: () => void;
  onCancel: () => void;
  error?: string | null;
  users: readonly V2User[];
  parentCandidates: readonly { id: string; code?: string; title: string }[];
  /** Board tag pool fed to the tag input's suggestion dropdown. */
  allTags?: readonly string[];
}

export function V2TaskForm({
  mode,
  draft,
  onChange,
  onSubmit,
  onCancel,
  error,
  users,
  parentCandidates,
  allTags = [],
}: V2TaskFormProps) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const errorId = `${baseId}-error`;
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const input = titleRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    if (mode === "edit") input.select();
  }, [mode]);

  const statusOptions = v2StatusOptions();
  const priorityOptions = v2PriorityOptions();
  const typeOptions = v2TypeOptions();
  const assigneeOptions = [
    { value: "", label: "Unassigned" },
    ...v2AssigneeOptions(users),
  ];
  const parentOptions = [
    { value: "", label: "None — root task" },
    ...parentCandidates.map((candidate) => ({
      value: candidate.id,
      label: `${candidate.code ?? v2TaskCode({ id: candidate.id, code: candidate.code })} — ${candidate.title}`,
    })),
  ];

  const update = <K extends keyof V2TaskDraft>(
    key: K,
    value: V2TaskDraft[K],
  ) => {
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <form
      className="v2-task-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="v2-form-field full">
        <label htmlFor={titleId} className="v2-form-label">
          Title
        </label>
        <Input
          ref={titleRef}
          id={titleId}
          className="v2-form-title-input"
          value={draft.title}
          placeholder="What needs to be done?"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => update("title", event.currentTarget.value)}
        />
        <div id={errorId} className="v2-form-error" role="alert">
          {error ?? ""}
        </div>
      </div>
      <div className="v2-form-field full">
        <label htmlFor={`${baseId}-description`} className="v2-form-label">
          Description
        </label>
        <Textarea
          id={`${baseId}-description`}
          className="v2-form-textarea"
          rows={5}
          value={draft.description}
          placeholder="Add context, links, acceptance criteria…"
          onChange={(event) =>
            update("description", event.currentTarget.value)
          }
        />
      </div>
      <div className="v2-form-grid">
        <div className="v2-form-field">
          <label htmlFor={`${baseId}-status`} className="v2-form-label">
            Status
          </label>
          <Select
            id={`${baseId}-status`}
            value={draft.status}
            options={statusOptions}
            onValueChange={(value) => update("status", value as TaskStatus)}
          />
        </div>
        <div className="v2-form-field">
          <label htmlFor={`${baseId}-priority`} className="v2-form-label">
            Priority
          </label>
          <Select
            id={`${baseId}-priority`}
            value={draft.priority}
            options={priorityOptions}
            onValueChange={(value) => update("priority", value as Priority)}
          />
        </div>
        <div className="v2-form-field">
          <label htmlFor={`${baseId}-type`} className="v2-form-label">
            Type
          </label>
          <Select
            id={`${baseId}-type`}
            value={draft.type}
            options={typeOptions}
            onValueChange={(value) => update("type", value as TaskType)}
          />
        </div>
        <div className="v2-form-field">
          <label htmlFor={`${baseId}-assignee`} className="v2-form-label">
            Assignee
          </label>
          <Select
            id={`${baseId}-assignee`}
            value={draft.assigneeId}
            options={assigneeOptions}
            onValueChange={(value) => update("assigneeId", value)}
          />
        </div>
        <div className="v2-form-field full">
          <label htmlFor={`${baseId}-tags`} className="v2-form-label">
            Tags{" "}
            <span className="v2-form-label-hint">· comma separated</span>
          </label>
          <TagInput
            id={`${baseId}-tags`}
            value={draft.tags}
            suggestions={allTags}
            onChange={(tags) => update("tags", tags)}
            placeholder="payments, ios"
            aria-label="Tags"
          />
        </div>
        <div className="v2-form-field full">
          <label htmlFor={`${baseId}-branch`} className="v2-form-label">
            Branch
          </label>
          <Input
            id={`${baseId}-branch`}
            value={draft.branchName}
            placeholder="branch name"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) =>
              update("branchName", event.currentTarget.value)
            }
          />
        </div>
        <div className="v2-form-field full">
          <label htmlFor={`${baseId}-parent`} className="v2-form-label">
            Parent task
          </label>
          <Select
            id={`${baseId}-parent`}
            value={draft.parentId}
            options={parentOptions}
            onValueChange={(value) => update("parentId", value)}
          />
        </div>
      </div>
      <div className="v2-form-actions">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" type="submit">
          {mode === "create" ? "Create task" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
