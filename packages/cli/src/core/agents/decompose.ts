/**
 * THE SHAPE OF A DECOMPOSED CHILD (workflow §12.1 stage 4; ticket ovji0sfj2).
 *
 * Stage 4 says that after DECOMPOSE every child carries an outcome, its
 * constraints (repos, ADRs, gates), its acceptance, and the evidence shape
 * expected back — and that it is a CHILD OF THE EPIC, ASSIGNED, and `todo`.
 * Until now that was prose: `delegate_task` writes a `## Brief` onto a ticket
 * that already exists, and nothing created the child or guaranteed the rest. A
 * promise nobody can check is a promise the orchestrator forgets at 2am.
 *
 * So the shape is a NAMED, machine-checkable set — the same way `## Brief` is a
 * heading and not a paragraph — and the create path REFUSES BY NAME when a child
 * would land without it. The refusals are codes, not sentences, because
 * "the child is unassigned" has to be distinguishable from "the child has no
 * epic" by whatever reads the failure next (a worker, or the next orchestrator
 * turn), exactly as `ASSIGNED_TO_OTHER` is distinguishable from `AGENT_NOT_FOUND`.
 *
 * WHAT IS DELIBERATELY NOT ENFORCED HERE:
 *  - whether the DECOMPOSITION IS GOOD. That is the redo/escalation loop
 *    (stages 8–10), not a create-time shape.
 *  - whether a `## Brief` is required at creation. The epic has not decided that
 *    (a brief can be written by `delegate_task` a second later), so it is
 *    recorded PROVISIONAL on the ticket rather than guessed into a refusal.
 *
 * ONE CHECKER, CALLED BEFORE ANY WRITE: this module writes nothing and reads no
 * store — the caller resolves the epic id and the roster and hands them in, so
 * the same answer is reachable from a test without a project on disk.
 */

/**
 * The sections a decomposed child must carry, by exact heading.
 *
 * LINE-ANCHORED (like `## Brief`): a description that mentions `## Outcome`
 * mid-sentence is prose ABOUT the shape, not the shape — and a checker that
 * accepted the mention would bless a child whose evidence section does not exist.
 *
 * `## Size` is NOT in this set: the workflow lists "size", but whether it is its
 * own section, a line under constraints, or the ticket's priority field is a
 * decision the epic has not made — PROVISIONAL on the ticket, options listed.
 */
export const DECOMPOSE_HEADINGS = [
  "## Outcome",
  "## Constraints",
  "## Acceptance",
  "## Evidence",
] as const;

export type DecomposeHeading = (typeof DECOMPOSE_HEADINGS)[number];

/** Every way a decomposed child can fail the shape, as a nameable code. */
export type DecomposeRefusalCode =
  | "DECOMPOSE_NO_PARENT"
  | "DECOMPOSE_NO_ASSIGNEE"
  | "DECOMPOSE_UNKNOWN_ASSIGNEE"
  | "DECOMPOSE_NOT_TODO"
  | "DECOMPOSE_MISSING_SECTIONS";

export interface DecomposeRefusal {
  code: DecomposeRefusalCode;
  message: string;
  suggestion: string;
}

/** The draft the create path is about to write — nothing else is inspected. */
export interface DecomposedChildDraft {
  /** The epic this child belongs to: already resolved from `--parent`. */
  parentId: string | undefined | null;
  /** The assignee AS GIVEN (`--assignee`), not yet normalised. */
  assignee: string | undefined | null;
  /** The status the child would be created with. */
  status: string;
  /** The body the child would be created with. */
  description: string | undefined | null;
}

/**
 * Which required headings a body is missing, in {@link DECOMPOSE_HEADINGS}
 * order. Empty means the body carries all four.
 */
export function missingDecomposeHeadings(
  description: string | undefined | null,
): DecomposeHeading[] {
  const lines = new Set(
    (description ?? "")
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0),
  );
  return DECOMPOSE_HEADINGS.filter((heading) => !lines.has(heading));
}

/** The names a caller may assign to, for the refusal that lists them. */
function rosterLine(names: readonly string[]): string {
  if (names.length === 0) {
    return "This board has no agents yet — `vibeflow agents add --name <name>` registers the first one.";
  }
  return `Registered on this board: ${[...names].sort().join(", ")}.`;
}

/**
 * Check a child that is ABOUT TO BE CREATED as a decomposed child.
 *
 * Returns `null` when the draft keeps the promise, or ONE named refusal — the
 * first thing wrong in the order a reader needs it (no epic → no owner → an
 * owner that does not exist → a status the orchestrator cannot set → a body with
 * nothing to prove). Refusing the first is deliberate: a checklist of five lines
 * for a create someone retried three times is how a refusal stops being read.
 *
 * `roster` is the board's agent names as the caller resolved them (`.vibeflow/
 * agents.json` locally, `GET /api/v0/agents` on a hosted board) — this module
 * never reads a store, so a checker that disagrees with the roster is impossible.
 */
export function checkDecomposedChild(
  draft: DecomposedChildDraft,
  roster: readonly string[],
): DecomposeRefusal | null {
  const parentId = draft.parentId?.trim() ?? "";
  if (parentId === "") {
    return {
      code: "DECOMPOSE_NO_PARENT",
      message:
        "A decomposed child needs its epic: without --parent this ticket would be created as a ROOT, beside the epic instead of inside it.",
      suggestion:
        "Pass --parent <epic-id> naming the epic you are decomposing (`vibeflow tasks --get <epic-id>` shows its children).",
    };
  }

  const assignee = draft.assignee?.trim() ?? "";
  if (assignee === "") {
    return {
      code: "DECOMPOSE_NO_ASSIGNEE",
      message:
        "A decomposed child needs an owner: an unassigned child is work nobody claims, and the orchestrator's report would never list it as anybody's.",
      suggestion:
        "Pass --assignee <agent> naming a registered agent (`vibeflow agents list` shows the roster).",
    };
  }

  const wanted = assignee.toLowerCase();
  const known = roster.find((name) => name.trim().toLowerCase() === wanted);
  if (known === undefined) {
    return {
      code: "DECOMPOSE_UNKNOWN_ASSIGNEE",
      message: `No agent named "${assignee}" on this board — a child assigned to a name nothing can claim is invisible work.`,
      suggestion: `${rosterLine(roster)} Create the agent first (\`vibeflow agents add --name ${assignee}\`), then create the child again.`,
    };
  }

  if (draft.status.trim() !== "todo") {
    return {
      code: "DECOMPOSE_NOT_TODO",
      message: `A decomposed child starts in todo ("${draft.status}" is not the orchestrator's to set): claiming is the assignee's act, and a child created in motion looks like work that has started.`,
      suggestion:
        "Drop --set-status (todo is the default) and let the assignee claim it with `vibeflow tasks --next`.",
    };
  }

  const missing = missingDecomposeHeadings(draft.description);
  if (missing.length > 0) {
    return {
      code: "DECOMPOSE_MISSING_SECTIONS",
      message: `A decomposed child must carry its shape: missing ${missing.join(", ")}.`,
      suggestion:
        "Write each missing section into --description, heading on its own line, and say what the worker will hand back under ## Evidence.",
    };
  }

  return null;
}
