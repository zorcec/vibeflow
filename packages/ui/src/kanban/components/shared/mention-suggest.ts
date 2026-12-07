/**
 * `@handle` autocomplete for the comment composer (ticket
 * qd820v3aopbtov8wj37c5g8u).
 *
 * The `#task` reference already had this shape (`MarkdownEditableField`):
 * find the trigger character at a word boundary, turn what follows into a
 * query, filter a candidate list, splice the chosen value back in. This module
 * is the `@` half of that rule, kept PURE so the grammar is testable without a
 * textarea: the component owns the caret and the dropdown, this owns the answer
 * to "what is the person typing a mention OF".
 *
 * Deliberate: the grammar matches `core/mentions.ts` on the CLI side (one to
 * 64 chars, first alphanumeric, then `[a-z0-9._-]`), so a handle the composer
 * will offer is a handle the parser will record on the event. Two grammars
 * would mean autocompleting names that never match a mention.
 */

/** One person or agent the composer can offer. */
export interface MentionCandidate {
  name: string;
  /** Displayed after the name; never part of the inserted handle. */
  kind?: "agent" | "person";
}

export interface MentionQuery {
  /** Index of the `@` in the text. */
  start: number;
  /** What has been typed after it (may be empty — `@` alone offers everyone). */
  query: string;
}

const HANDLE_CHAR = /[a-z0-9._-]/i;
const MAX_QUERY = 64;

/**
 * The mention being typed at `cursor`, or `null`.
 *
 * Rules, each a case the owner would notice:
 * - the `@` must be at a word boundary (`me@host` is an address, not a mention);
 * - a newline or another `@` ends the search — the query belongs to the LAST
 *   mention on the line, not to text above it;
 * - more than 64 characters after the `@` is not a handle any more, so the
 *   dropdown closes instead of filtering on a paragraph.
 */
export function findMentionQuery(text: string, cursor: number): MentionQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(cursor, text.length)));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const ch = before[i];
    if (ch === "\n" || ch === "@") {
      if (ch === "\n") return null;
      const prev = i > 0 ? before[i - 1] : "";
      if (prev !== "" && /[\w]/.test(prev)) return null; // email, not a mention
      const query = before.slice(i + 1);
      if (query.length > MAX_QUERY) return null;
      if (query !== "" && ![...query].every((c) => HANDLE_CHAR.test(c))) return null;
      return { start: i, query };
    }
    if (ch === " ") {
      // A space ends the handle: `@pi 1479` is not one name. Keep scanning left
      // only for the space that PRECEDES the `@`.
      if (i === before.length - 1) continue;
      return null;
    }
  }
  return null;
}

/**
 * Candidates for a query, best first: exact prefix on the name beats a
 * substring, then alphabetical. Cap 6 — the same number of rows the `#`
 * dropdown shows, so the two menus look like one feature.
 */
export function filterMentionCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
  limit = 6,
): MentionCandidate[] {
  const needle = query.trim().toLowerCase();
  const seen = new Set<string>();
  const pool: MentionCandidate[] = [];
  for (const candidate of candidates) {
    const name = candidate.name.trim();
    if (name === "") continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // one row per name, first wins
    seen.add(key);
    pool.push({ name, ...(candidate.kind !== undefined ? { kind: candidate.kind } : {}) });
  }
  const matches =
    needle === ""
      ? pool
      : pool.filter((candidate) => candidate.name.toLowerCase().includes(needle));
  return matches
    .slice()
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(needle) ? 1 : 0;
      const bStarts = b.name.toLowerCase().startsWith(needle) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/** The text after picking a candidate (caller sets the caret to the end). */
export function applyMentionQuery(
  text: string,
  mention: MentionQuery,
  cursor: number,
  name: string,
): { value: string; caret: number } {
  const inserted = `@${name} `;
  const value = `${text.slice(0, mention.start)}${inserted}${text.slice(cursor)}`;
  return { value, caret: mention.start + inserted.length };
}
