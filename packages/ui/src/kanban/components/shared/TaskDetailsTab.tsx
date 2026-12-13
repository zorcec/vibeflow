/**
 * TaskDetailsTab — the "Details" pane inside the DetailPanel.
 *
 * Handles rendering of description editor, screenshot preview,
 * priority selector, and task metadata tiles.
 * All state lives in DetailPanel; this component is purely presentational.
 */
import React from "react";
import { TASK_DESCRIPTION_MAX } from "@vibeflow-tools/shared";
import type {
  Task,
  Priority,
  FileEntry,
  DescriptionSelection,
} from "../../types";
import { MarkdownEditableField } from "./MarkdownEditableField";
import { formatDate } from "../../utils";
import { ConfirmModal } from "../ConfirmModal";
import { TagInput } from "./TagInput";
import { CopyIdButton } from "../CopyIdButton";
import { resolveAttribution } from "../../attribution";
import { AttributionName } from "./AttributionBadge";

interface Props {
  task: Task | null;
  /** Portal target for the description editor's `#` dropdown (P7 contract). */
  container?: HTMLElement | null;
  description: string;
  setDescription: (v: string) => void;
  showDescPreview: boolean;
  setShowDescPreview: (v: boolean) => void;
  priority: Priority | "";
  setPriority: (v: Priority | "") => void;
  onDescriptionBlur?: () => void;
  onDescriptionDiscard?: () => void;
  originalDescription?: string;
  onPriorityChange?: (v: Priority | "") => void;
  githubUrl?: string | null;
  onFilePreview: (name: string, url: string) => void;
  onDeleteScreenshot: (name: string) => void;
  onPatch: (taskId: string, patch: Partial<Task>) => void;
  /** Global tag pool for autocomplete. */
  allTags?: string[];
  /** Tags override for the add-new-task form (bypasses task?.tags). */
  overrideTags?: string[];
  /** Called when tags change in the add-new-task form. */
  onTagsChange?: (tags: string[]) => void;
  /** Live files list from the panel; overrides task.files for screenshot display. */
  liveFiles?: FileEntry[];
  /** Whether we are in "add new task" mode (enables collapsed Advanced section). */
  isAdd?: boolean;
  /**
   * Remote peers' cursors/selections for the shared description doc.
   * Passed straight to the editor overlay — description only.
   */
  remoteSelections?: DescriptionSelection[];
  /** Local caret/selection movement, for the throttled cursor broadcast. */
  onDescriptionSelection?: (anchor: number, head: number) => void;
  /** Task index for `#` mentions in the description editor — threaded to
      it so its legacy `GET /api/tasks` mount fetch never fires (web app
      has no such route). */
  mentionTasks?: Array<{ id: string; title: string }>;
  /** Hover-card lookup for task refs in the description preview. */
  taskLookup?: (id: string) => { title: string; status: string } | undefined;
}

export function TaskDetailsTab({
  task,
  description,
  setDescription,
  showDescPreview,
  setShowDescPreview,
  priority,
  setPriority,
  onDescriptionBlur,
  onDescriptionDiscard,
  originalDescription,
  onPriorityChange,
  githubUrl,
  onFilePreview,
  onPatch,
  onDeleteScreenshot,
  liveFiles,
  allTags = [],
  overrideTags,
  onTagsChange,
  isAdd = false,
  remoteSelections,
  onDescriptionSelection,
  mentionTasks,
  taskLookup,
  container,}: Props) {
  const taskFiles = task?.files ?? [];
  const fileList: Array<{
    name: string;
    linkedPath?: string;
    addedAt?: string;
    url?: string;
  }> = liveFiles
    ? liveFiles.map((f) => ({
        name: f.name,
        linkedPath: f.linkedPath,
        addedAt: f.createdAt,
        url: f.url,
      }))
    : taskFiles;
  const firstImage = fileList?.find((f) =>
    /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(f.name),
  );
  const screenshotUrl =
    task && firstImage
      ? firstImage.url ||
        `/api/tasks/${task.id}/files/${encodeURIComponent(firstImage.name)}`
      : null;
  const descRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [confirmDeleteScreenshot, setConfirmDeleteScreenshot] = React.useState<
    string | null
  >(null);

  const { userPart, consolePart } = splitConsoleLogs(description);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Description */}
      <div>
        <div className="dp-meta-label" style={{ marginBottom: 4 }}>
          Description
        </div>
        <MarkdownEditableField
          value={description}
          previewValue={consolePart ? userPart : undefined}
          onChange={setDescription}
          mentionTasks={mentionTasks}
          taskLookup={taskLookup}
          container={container}
          onBlur={onDescriptionBlur}
          showPreview={showDescPreview}
          setShowPreview={setShowDescPreview}
          previewId="dp-desc-preview"
          textareaId="dp-desc"
          placeholder="Description (markdown)…"
          previewMinRows={6}
          previewMaxRows={24}
          baseRows={6}
          maxRows={24}
          charLimit={TASK_DESCRIPTION_MAX}
          // New-task mode must not autofocus the description: the panel
          // focuses the title input on open (2abcec19), and a mounted
          // autofocus here wins that race (it fires before the title's
          // deferred focus, which then backs off seeing focus in-panel).
          autoFocus={!isAdd}
          textareaRef={descRef}
          remoteSelections={remoteSelections}
          onSelectionChange={onDescriptionSelection}
          afterTextarea={
            onDescriptionDiscard &&
            originalDescription !== undefined &&
            description !== originalDescription ? (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onDescriptionDiscard();
                }}
                title="Discard changes and restore saved description"
                style={{
                  marginTop: 4,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 11,
                  color: "var(--t-text-body)",
                  background: "none",
                  border: "1px solid var(--t-border-faint)",
                  borderRadius: 6,
                  padding: "3px 8px",
                  cursor: "pointer",
                  transition: "color .12s, border-color .12s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--t-warning-subtle)";
                  e.currentTarget.style.borderColor = "var(--t-warning-subtle)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--t-text-body)";
                  e.currentTarget.style.borderColor = "var(--t-border-faint)";
                }}
              >
                ↩ Discard changes
              </button>
            ) : undefined
          }
        />
      </div>

      {/* Console Logs — dedicated section shown for Bug tasks with captured errors */}
      {consolePart && <ConsoleLogsSection logs={consolePart} />}

      {task && firstImage && screenshotUrl && (
        <div>
          <div className="dp-meta-label">Screenshot</div>
          <div
            id="dp-screenshot-preview"
            style={{
              border:
                "1px solid color-mix(in srgb, var(--t-border-faint) 70%, transparent)",
              borderRadius: 10,
              overflow: "hidden",
              background: "var(--t-card)",
            }}
          >
            <button
              onClick={() => onFilePreview(firstImage.name, screenshotUrl)}
              style={{
                width: "100%",
                height: 112,
                border: "none",
                padding: 0,
                background:
                  "linear-gradient(135deg, var(--t-border), var(--t-bg))",
                cursor: "pointer",
                display: "block",
                overflow: "hidden",
              }}
              title="Preview screenshot"
            >
              <img
                src={screenshotUrl}
                alt="Task screenshot"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
            </button>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderTop: "1px solid var(--t-border)",
                background: "var(--t-surface)",
              }}
            >
              <span
                style={{
                  fontSize: 10,
                  color: "var(--t-text-faint)",
                  flex: 1,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {firstImage.addedAt
                  ? `Captured ${formatDate(firstImage.addedAt)}`
                  : "Screenshot attached"}
              </span>
              <button
                onClick={() => onFilePreview(firstImage.name, screenshotUrl)}
                style={{
                  fontSize: 10,
                  color: "var(--t-text-muted)",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  padding: 0,
                }}
                title="Preview screenshot"
              >
                Preview
              </button>
              <button
                onClick={() => setConfirmDeleteScreenshot(firstImage.name)}
                style={{
                  fontSize: 10,
                  color: "var(--t-danger)",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  padding: 0,
                }}
                title="Remove screenshot"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tags */}
      <div>
        <div className="dp-meta-label">Tags</div>
        <TagInput
          tags={overrideTags ?? task?.tags ?? []}
          allTags={allTags}
          disabled={!task && !onTagsChange}
          onChange={(newTags) => {
            if (onTagsChange) {
              onTagsChange(newTags);
            } else if (task) {
              onPatch(task.id, { tags: newTags });
            }
          }}
        />
      </div>

      {/* Priority */}
      <div>
        <div className="dp-meta-label">Priority</div>
        <select
          id="dp-priority"
          // axe `select-name` (critical): the visible "Priority" text is a
          // sibling div, not a label association, so the control had NO
          // accessible name. Found by the P14.3 story sweep.
          aria-label="Priority"
          className="dp-input"
          value={priority}
          onChange={(e) => {
            const v = e.target.value as Priority | "";
            setPriority(v);
            onPriorityChange?.(v);
          }}
          style={{
            padding: "5px 8px",
            fontSize: 12,
            cursor: "pointer",
            width: "auto",
          }}
        >
          <option value="">—</option>
          <option value="Critical">Critical</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>
      </div>

      {/* Metadata tiles (read-only summary stays at the bottom) */}
      {task && (
        <div
          id="dp-metadata"
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}
        >
          <MetaTile label="Created" id="dp-created">
            {task.createdAt ? formatDate(task.createdAt) : "—"}
          </MetaTile>
          <MetaTile label="ID" id="dp-id">
            {/* Ticket ecb9d938: the id + a copy affordance on one line. The
                shared CopyIdButton is reused in PILL mode (no `edge`) so it
                keeps the existing clipboard + `data-copied` behaviour and
                fallbacks. Pill mode is `opacity: 0` at rest via
                `.card-copy-id`, so an inline `opacity: 1` makes it ALWAYS
                visible here without weakening that shared rule for every
                other pill. Resting colour stays the quiet
                `--t-border-faint`; `.card-copy-id:hover` supplies the
                stronger `--t-hover` well + `--t-text` glyph. The flex row
                lets the id ellipsize instead of colliding with the control. */}
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                width: "100%",
                minWidth: 0,
              }}
            >
              <span
                style={{
                  fontFamily: "monospace",
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {task.id}
              </span>
              <CopyIdButton
                taskId={task.id}
                className="card-copy-id--detail"
                // No .task-card ancestor here, so the shared hover reveal can
                // never fire — without this the pill is painted (opacity 1)
                // but inert (.kb-task-action's resting pointer-events: none),
                // i.e. a copy button that does nothing when clicked (ticket
                // nsnfyy24gr1jp2j26q1bffle).
                alwaysVisible
                style={{ opacity: 1 }}
              />
            </span>
          </MetaTile>
          <MetaTile label="Author" id="dp-author">
            {/* Attribution (0b7c45c5): the human behind the task. Both
                fields travel as DISPLAY-name candidates only — unlike the
                comment vocabulary, `tasks.author` is free text and 'agent'
                there proves nothing, so it must never badge. Task-level
                agent-involvement is not stored anywhere; old and
                agent-created rows honestly render unbadged. */}
            <AttributionName
              attribution={resolveAttribution({
                authorName: task.authorName ?? task.author,
              })}
            />
          </MetaTile>
          {(task.commit || task.commits?.length) && (
            <CommitTile task={task} githubUrl={githubUrl} />
          )}
          {task.branchName && <BranchTile branchName={task.branchName} />}
          {task.annotatedElementText && (
            <div
              id="dp-annotated-text"
              style={{
                gridColumn: "1 / -1",
                background: "var(--t-card)",
                borderRadius: 8,
                padding: "8px 10px",
              }}
            >
              <div
                style={{
                  fontSize: 9,
                  color: "var(--t-text-faint)",
                  marginBottom: 2,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                }}
              >
                Annotated element text
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: "var(--t-text-faint)",
                  fontStyle: "italic",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {task.annotatedElementText}
              </div>
            </div>
          )}
        </div>
      )}
      <ConfirmModal
        open={confirmDeleteScreenshot !== null}
        message="Remove this screenshot? This action cannot be undone."
        confirmLabel="Remove"
        onConfirm={() => {
          if (confirmDeleteScreenshot)
            onDeleteScreenshot(confirmDeleteScreenshot);
          setConfirmDeleteScreenshot(null);
        }}
        onCancel={() => setConfirmDeleteScreenshot(null)}
      />
    </div>
  );
}

function MetaTile({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      id={id}
      style={{
        background: "var(--t-card)",
        borderRadius: 8,
        padding: "8px 10px",
      }}
    >
      <div
        style={{
          fontSize: 9,
          color: "var(--t-text-faint)",
          marginBottom: 2,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 11,
          color: "var(--t-text-faint)",
          borderBottom: "1px solid var(--t-border)",
          paddingBottom: 4,
          display: "flex",
          alignItems: "center",
          minHeight: 16,
        }}
      >
        {children}
      </div>
    </div>
  );
}

function CommitTile({
  task,
  githubUrl,
}: {
  task: Task;
  githubUrl?: string | null;
}) {
  const allCommits = task.commits?.length
    ? task.commits
    : [
        {
          sha: task.commit!,
          message: task.title ?? "",
          timestamp: task.createdAt ?? "",
        },
      ];
  // WHY normalise: the declared type says `message`/`timestamp` are always
  // strings, but records mirrored from the CLI carry only `sha` (and, after
  // the push-time enrichment, `authorEmail`). Trusting the type crashed the
  // details panel with "Cannot read properties of undefined (reading
  // 'slice')" for every such commit, so the fields are read defensively and
  // a missing one renders as empty instead of throwing.
  const safeCommits = allCommits.map((c) => ({
    sha: typeof c?.sha === "string" ? c.sha : "",
    message: typeof c?.message === "string" ? c.message : "",
    timestamp: typeof c?.timestamp === "string" ? c.timestamp : "",
  }));
  const last = safeCommits[safeCommits.length - 1] ?? {
    sha: "",
    message: "",
    timestamp: "",
  };
  const tooltipLines = safeCommits
    .map(
      (c) =>
        `${c.sha.slice(0, 8)}  ${c.timestamp ? new Date(c.timestamp).toLocaleString() : ""}  ${c.message.slice(0, 60)}`,
    )
    .join("\n");
  return (
    <div
      id="dp-commit"
      style={{
        background: "var(--t-card)",
        borderRadius: 8,
        padding: "8px 10px",
        cursor: "default",
      }}
      title={
        allCommits.length > 1
          ? `All commits:\n${tooltipLines}`
          : `${last.sha}\n${last.message}`
      }
    >
      <div
        style={{
          fontSize: 9,
          color: "var(--t-text-faint)",
          marginBottom: 2,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        Commit{allCommits.length > 1 ? "s" : ""}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        {githubUrl && task.commitPushed !== false ? (
          <a
            href={`${githubUrl}/commit/${last.sha}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontSize: 10,
              color: "var(--t-accent-soft)",
              fontFamily: "monospace",
              textDecoration: "none",
            }}
            title="Open diff on GitHub"
            onClick={(e) => e.stopPropagation()}
          >
            {last.sha.slice(0, 8)} ↗
          </a>
        ) : (
          <span
            style={{
              fontSize: 10,
              color: "var(--t-text-faint)",
              fontFamily: "monospace",
            }}
            title={
              task.commitPushed === false
                ? "Commit not pushed to remote yet"
                : undefined
            }
          >
            {last.sha.slice(0, 8)}
            {task.commitPushed === false ? " ⏳" : ""}
          </span>
        )}
        {allCommits.length > 1 && (
          <span
            style={{
              fontSize: 9,
              color: "var(--t-accent)",
              background: "color-mix(in srgb, var(--t-accent) 12%, transparent)",
              border:
                "1px solid color-mix(in srgb, var(--t-accent) 25%, transparent)",
              borderRadius: 10,
              padding: "0 5px",
              fontWeight: 600,
            }}
          >
            +{allCommits.length - 1}
          </span>
        )}
      </div>
    </div>
  );
}

function BranchTile({ branchName }: { branchName: string }) {
  return (
    <div
      id="dp-branch"
      style={{
        background: "var(--t-card)",
        borderRadius: 8,
        padding: "8px 10px",
        cursor: "default",
      }}
      title={`Branch: ${branchName}`}
    >
      <div
        style={{
          fontSize: 9,
          color: "var(--t-text-faint)",
          marginBottom: 2,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        Branch
      </div>
      <div
        style={{
          fontSize: 10,
          color: "var(--t-success-subtle)",
          fontFamily: "monospace",
        }}
      >
        ⎇ {branchName}
      </div>
    </div>
  );
}

/**
 * Splits a task description into the user-written part and the auto-captured
 * console-log section appended by getRecordedLogs() when type=Bug.
 *
 * The separator injected by getRecordedLogs is "\n\n---\n**Console logs**".
 */
function splitConsoleLogs(description: string): {
  userPart: string;
  consolePart: string | null;
} {
  const SEPARATOR = "\n---\n**Console logs**";
  const idx = description.indexOf(SEPARATOR);
  if (idx === -1) return { userPart: description, consolePart: null };
  return {
    userPart: description.slice(0, idx).trim(),
    consolePart: description.slice(idx + 1).trim(), // skip the leading newline
  };
}

/** Renders the auto-captured console log section in a distinct, always-visible card. */
function ConsoleLogsSection({ logs }: { logs: string }) {
  const lines = logs
    // Remove the "---\n**Console logs** (N entries)" header line(s) for clean rendering
    .replace(/^---\s*\n/, "")
    .split("\n")
    .filter((l) => l.trim());

  return (
    <div
      id="dp-console-logs"
      style={{
        borderRadius: 8,
        border:
          "1px solid color-mix(in srgb, var(--t-danger) 30%, var(--t-border))",
        background: "color-mix(in srgb, var(--t-danger) 4%, var(--t-card))",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          borderBottom:
            "1px solid color-mix(in srgb, var(--t-danger) 20%, var(--t-border))",
          background: "color-mix(in srgb, var(--t-danger) 8%, var(--t-card))",
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            color: "color-mix(in srgb, var(--t-danger) 80%, var(--t-text-sub))",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
          }}
        >
          Console Logs
        </span>
        <span
          style={{ fontSize: 9, color: "var(--t-text-body)", marginLeft: "auto" }}
        >
          captured at submission
        </span>
      </div>
      <div
        style={{
          padding: "6px 10px",
          maxHeight: 200,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 3,
        }}
      >
        {lines.map((line, i) => {
          const isError = line.includes("🔴");
          const isWarn = line.includes("🟡");
          const clean = line.replace(/^[-*]\s*/, "");
          return (
            <div
              key={i}
              style={{
                fontFamily: "Menlo, monospace",
                fontSize: 10,
                lineHeight: 1.5,
                color: isError
                  ? "var(--t-danger)"
                  : isWarn
                    ? "var(--t-warning-subtle)"
                    : "var(--t-text-faint)",
                wordBreak: "break-all",
              }}
            >
              {clean}
            </div>
          );
        })}
        {lines.length === 0 && (
          <div
            style={{
              fontSize: 10,
              color: "var(--t-text-body)",
              fontStyle: "italic",
            }}
          >
            No log entries captured.
          </div>
        )}
      </div>
    </div>
  );
}
