/**
 * THE RESULT BLOCK — one reader for `{done, changed[], blocked, verify}`.
 *
 * Workflow §12.1 stage 7 (SUBMIT) tells a worker to end its final comment with a
 * fenced JSON block:
 *
 * ```json
 * { "done": true, "changed": ["path/to/file.ts"], "blocked": null, "verify": "pass" }
 * ```
 *
 * and §12.2 says a submit without it is incomplete. Before this module the
 * block existed only as that sentence: nothing parsed it, so §12.1 stage 8
 * (AGGREGATE — "what came back from the children?") had nothing to read and a
 * claim of success was checked by a human reading prose.
 *
 * WHO CALLS IT (two, and they must agree):
 *  - the CLI `tasks --edit --set-status review` path — a WARNING by default, a
 *    refusal only when the caller opts in with `--require-result-block`
 *    (a human writing a comment must not be blocked by a machine format);
 *  - `vibeflow tasks --aggregate <parent>`, which prints `changed[]` per child.
 * The hosted comment writer is the same shape but is not wired yet — see the
 * ticket. It is NOT a schema for storage: nothing is written, nothing is
 * indexed, the comment stays the artifact and this is a read of it.
 *
 * PURE: no fs, no network, no environment. A comment string in, a verdict out.
 */

/** The four keys of the block, as the worker skill teaches them. */
export interface TaskResultBlock {
  /** Did the worker finish the ticket's work? */
  done: boolean;
  /** Paths the worker changed — the aggregate step's summary. */
  changed: string[];
  /** null when nothing blocks; a non-empty sentence when something does. */
  blocked: string | null;
  /** The worker's own verdict; null for a Research task (no UI to verify). */
  verify: "pass" | "fail" | "cannot" | null;
}

export type ResultBlockProblemCode =
  | "RESULT_BLOCK_MISSING"
  | "RESULT_BLOCK_MALFORMED";

export interface ResultBlockProblem {
  ok: false;
  code: ResultBlockProblemCode;
  /** Names the missing/broken part. One definition, both surfaces print it. */
  message: string;
  /** The offending fence body, when one was found (for the operator's eyes). */
  found?: string;
}

export type ResultBlockCheck =
  | { ok: true; block: TaskResultBlock }
  | ResultBlockProblem;

/**
 * The required shape, in ONE sentence, quoted by every refusal and by the
 * warning. `verify` is stated with its closed set: a free-text verdict would
 * make the aggregate unreadable, which is the whole point of the block.
 */
export const RESULT_BLOCK_SHAPE =
  'a fenced ```json object: { "done": true, "changed": ["path/to/file.ts"], "blocked": null, "verify": "pass" } — `verify` is one of pass | fail | cannot, or null for a Research task';

const VERIFY_VALUES = new Set(["pass", "fail", "cannot"]);

interface Fence {
  /** The body between the fences, trimmed. */
  body: string;
}

/**
 * Every fenced block in a Markdown comment, in order.
 *
 * Accepts ```` ``` ```` and ```` ```json ```` (with any info string: a worker
 * may write ```JSON or ```). Indentation up to three spaces is tolerated, the
 * way CommonMark allows. An UNCLOSED fence is not a block — a truncated
 * comment must read as "no block", not as a half-parsed one.
 */
function extractFences(comment: string): Fence[] {
  const fences: Fence[] = [];
  const lines = comment.split(/\r?\n/);
  let current: string[] | null = null;
  for (const line of lines) {
    const opener = /^ {0,3}```[^`]*$/.exec(line);
    if (current === null) {
      if (opener) current = [];
      continue;
    }
    // Any line that starts a fence closes the block, whatever its info string.
    if (/^ {0,3}```\s*$/.test(line)) {
      fences.push({ body: current.join("\n").trim() });
      current = null;
      continue;
    }
    current.push(line);
  }
  return fences;
}

/** Does this parsed object claim to be a result block at all? */
function looksLikeResultBlock(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return ["done", "changed", "blocked", "verify"].some((key) =>
    Object.prototype.hasOwnProperty.call(record, key),
  );
}

function malformed(problem: string, found?: string): ResultBlockProblem {
  return {
    ok: false,
    code: "RESULT_BLOCK_MALFORMED",
    message: `The result block is not usable: ${problem}. The required shape is ${RESULT_BLOCK_SHAPE}`,
    ...(found !== undefined ? { found } : {}),
  };
}

/** Validate ONE parsed object. Returns the block or the reason it is unusable. */
function validateResultBlock(
  value: Record<string, unknown>,
  found: string,
): ResultBlockCheck {
  const { done, changed, blocked, verify } = value;

  if (typeof done !== "boolean") {
    return malformed(
      done === undefined
        ? '`done` is missing (true or false)'
        : `\`done\` must be true or false (got ${JSON.stringify(done)})`,
      found,
    );
  }

  if (!Array.isArray(changed)) {
    return malformed(
      changed === undefined
        ? '`changed` is missing (an array of paths)'
        : "`changed` must be an array of paths",
      found,
    );
  }
  for (const entry of changed) {
    if (typeof entry !== "string" || entry.trim() === "") {
      return malformed(
        "`changed` must contain only non-empty path strings",
        found,
      );
    }
  }

  // `blocked` is null when nothing blocks, and a NON-EMPTY sentence when
  // something does. An empty string is the one answer that cannot be acted on:
  // it says "blocked" and then tells the reader nothing, which is exactly the
  // failure the block exists to prevent.
  if (blocked !== null && blocked !== undefined) {
    if (typeof blocked !== "string") {
      return malformed(
        "`blocked` must be null or a sentence describing the blocker",
        found,
      );
    }
    if (blocked.trim() === "") {
      return malformed(
        '`blocked` is an empty string — use null when nothing blocks, or say what does',
        found,
      );
    }
  } else if (blocked === undefined) {
    return malformed(
      "`blocked` is missing (null when nothing blocks, or the blocker)",
      found,
    );
  }

  if (verify === undefined) {
    return malformed(
      "`verify` is missing (pass | fail | cannot, or null for a Research task)",
      found,
    );
  }
  if (verify !== null && !(typeof verify === "string" && VERIFY_VALUES.has(verify))) {
    return malformed(
      `\`verify\` must be pass, fail, cannot or null (got ${JSON.stringify(verify)})`,
      found,
    );
  }

  return {
    ok: true,
    block: {
      done,
      changed: changed.map((entry) => (entry as string).trim()),
      blocked: blocked === null ? null : blocked.trim(),
      verify: verify as TaskResultBlock["verify"],
    },
  };
}

/**
 * Read the result block out of a comment.
 *
 * THE LAST USABLE BLOCK WINS. A report legitimately quotes the shape earlier
 * ("the result block is …") or shows a fenced example before the real one, and
 * a worker appends its own block last; taking the last candidate is the only
 * rule that reads both correctly.
 *
 * A fence that parses as JSON but carries none of the four keys is not a
 * candidate at all (a report may fence a config file); a fence that parses and
 * DOES carry a key is the result block, and a broken one is reported as
 * MALFORMED rather than silently skipped — skipping it would let `{"done": …`
 * truncated by a shell quote pass as "no block".
 */
export function parseResultBlock(comment: string): ResultBlockCheck {
  const fences = extractFences(comment).map(({ body }) => {
    let value: unknown;
    let parsed = false;
    try {
      value = JSON.parse(body) as unknown;
      parsed = true;
    } catch {
      value = undefined;
    }
    return { body, value, parsed };
  });

  const candidates = fences.filter((candidate) =>
    looksLikeResultBlock(candidate.value),
  );

  if (candidates.length > 0) {
    const last = candidates[candidates.length - 1];
    // SAFETY: the filter above narrowed `value` to a plain record.
    return validateResultBlock(last.value as Record<string, unknown>, last.body);
  }

  // No usable JSON candidate. Did one TRY to be the block and fail to parse?
  // A fence naming a block key is that attempt — reporting it as MALFORMED
  // tells the worker its bytes were wrong; reporting MISSING would imply it
  // never wrote one and send it looking for a block it already has.
  const broken = fences.find((fence) =>
    /"(done|changed|blocked|verify)"\s*:/.test(fence.body),
  );
  if (broken) {
    return malformed("the fenced JSON does not parse", broken.body);
  }

  return {
    ok: false,
    code: "RESULT_BLOCK_MISSING",
    message: `No result block found in this comment. The required shape is ${RESULT_BLOCK_SHAPE}`,
  };
}
