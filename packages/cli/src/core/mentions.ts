/**
 * `@handle` mentions in a comment body (ticket qd820v3aopbtov8wj37c5g8u).
 *
 * Two deliberately small, PURE steps with no I/O:
 *
 * 1. {@link parseMentions} — WHERE the body names somebody. It never
 *    resolves anything: a handle it finds is a token in the text, not yet a
 *    person. It answers "which handles, in what order" and nothing else, so a
 *    body that mentions a stranger parses exactly like one that mentions a
 *    watcher — a mention of an unknown handle is plain text, never an error.
 * 2. {@link resolveMentions} — WHICH of those handles name a real agent. The
 *    caller supplies the known list (the Watching roster), so this module
 *    never reads a registry, a file or the network, and the same parse is
 *    reusable by any surface that renders a comment.
 *
 * ## The grammar, and why it is this shape
 *
 * `@` + `[a-z0-9][a-z0-9._-]{0,63}` (matched case-insensitively) — one to 64
 * characters, first character alphanumeric. It is the same shape an agent
 * identity takes (`pi-1479`), kept deliberately loose so a person's handle is
 * not rejected by a stricter grammar than the identity that owns it.
 *
 * Three exclusions, each a case where `@` is present but no person is named:
 *
 * - **a word character in front** (`me@host`, `foo@bar.com`): an email address
 *   names a mailbox, not a watcher. `(?<!\w)` refuses the `@` outright.
 * - **code**: a handle inside ``` a fenced block ``` or `inline code` is an
 *   EXAMPLE of a mention, not one. Code is masked BEFORE scanning — with
 *   spaces of the same length — so every index below still points into the
 *   ORIGINAL body and no second pass has to re-locate anything.
 * - **trailing punctuation**: the handle stops at the first character outside
 *   the class, so `@pi-1479,` never swallows the comma. The one character
 *   INSIDE the class that is punctuation is `.`, because a handle may contain
 *   it — so a sentence-final period (`ping @pi-1479.`) is trimmed off the
 *   end of the match instead of becoming part of the handle.
 *
 * Dedupe is by lowercased handle and keeps the FIRST index: the same person
 * named twice is one mention, and the earliest position is the honest one (it
 * is where the body first names them). The cap (10) bounds a hostile body
 * turning one comment into a fan-out.
 */

/** One `@handle` token found in a body — parsed, NOT yet resolved. */
export interface Mention {
  /** The handle WITHOUT the `@`, exactly as written (case preserved). */
  handle: string;
  /** Index of the `@` in the ORIGINAL text (code masking preserves lengths). */
  index: number;
}

/** How many distinct handles one body may contribute ({@link parseMentions}). */
export const MAX_MENTIONS = 10;

/**
 * Replace code regions with spaces of the SAME length, so a scan of the
 * result yields indices that still point into the original text.
 *
 * A fenced block runs to its closing ``` or, when the fence is never closed,
 * to the end of the body — an unterminated fence is still a code block to a
 * reader, and masking the remainder is the safe reading (the alternative
 * would highlight example handles in exactly the code sample that shows them).
 */
function maskCodeRegions(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, (block) => " ".repeat(block.length))
    .replace(/`[^`\n]*`/g, (span) => " ".repeat(span.length));
}

/**
 * Every distinct `@handle` the body names, in order of first appearance, at
 * most {@link MAX_MENTIONS} of them.
 *
 * `@` not preceded by a word character (emails never match), handle grammar
 * as documented above, code regions invisible, deduped case-insensitively on
 * the first occurrence, capped.
 */
export function parseMentions(text: string): Mention[] {
  if (!text.includes("@")) return [];
  const masked = maskCodeRegions(text);
  const found: Mention[] = [];
  const seen = new Set<string>();
  const pattern = /(?<!\w)@([a-z0-9][a-z0-9._-]{0,63})/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    // A handle may contain `.`, so a sentence-final period is part of the
    // match — trim it off, it is punctuation, not part of the name.
    const handle = match[1]!.replace(/\.+$/, "");
    if (handle === "") continue;
    const key = handle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ handle, index: match.index });
    if (found.length >= MAX_MENTIONS) break;
  }
  return found;
}

/**
 * Which of `handles` name a known agent: case-insensitive EXACT match against
 * `known` (the Watching roster), returned in handle order with the KNOWN
 * spelling — a body that writes `@PI-1479` is resolved to `pi-1479`, so the
 * caller compares and renders one spelling.
 *
 * Handles that match nothing are simply not returned: a mention of a stranger
 * is plain text, never an error and never a wider match.
 */
export function resolveMentions(handles: string[], known: string[]): string[] {
  const byLower = new Map<string, string>();
  for (const name of known) {
    const key = name.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, name);
  }
  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const handle of handles) {
    const key = handle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const name = byLower.get(key);
    if (name !== undefined) resolved.push(name);
  }
  return resolved;
}
