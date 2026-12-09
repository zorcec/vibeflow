/**
 * Chat markdown (ticket luxscyloiydtiq0wse2to97f) — the SAFE subset chat
 * replies need: bold, italic, inline code, fenced code blocks, lists, links.
 * Headings are deliberately OUT of the subset (headings-free spec) — a `# line`
 * renders as the literal text it is.
 *
 * WHY a hand-rolled parser that builds React elements:
 * - the overlay ships a size-budgeted copy of this package
 *   (packages/cli/bundle-budget.json), so no markdown dependency may ship;
 * - React text nodes are not HTML: there is NO dangerouslySetInnerHTML in this
 *   path, so `<img onerror=…>` and `<script>` can only ever render as literal
 *   text. XSS is structurally impossible here, not filtered.
 *
 * Streaming-safe by construction: an unclosed `**`, an unclosed ``` fence, or
 * a half-emitted link fail their pattern and fall through as text, so a
 * partially emitted reply degrades instead of breaking (an unclosed fence
 * renders the code emitted SO FAR, which is exactly what the reader sees).
 */
import React from "react";

const MONOSPACE = "Menlo, ui-monospace, SFMono-Regular, Consolas, monospace";

const CODE_INLINE: React.CSSProperties = {
  fontFamily: MONOSPACE,
  fontSize: 12,
  padding: "1px 5px",
  borderRadius: 3,
  background: "var(--t-code-bg)",
  color: "var(--t-cyan-soft)",
};

const CODE_BLOCK: React.CSSProperties = {
  margin: "0.4em 0",
  padding: "8px 10px",
  borderRadius: 6,
  background: "var(--t-code-bg)",
  color: "var(--t-text-sub)",
  fontFamily: MONOSPACE,
  fontSize: 12,
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const STRONG: React.CSSProperties = { fontWeight: 700, color: "var(--t-text)" };
const EM: React.CSSProperties = { fontStyle: "italic", color: "var(--t-text-muted)" };
const LINK: React.CSSProperties = {
  color: "var(--t-accent-soft)",
  textDecoration: "underline",
  overflowWrap: "anywhere",
};
const LIST: React.CSSProperties = { margin: "0.4em 0", paddingLeft: "1.5em" };
const UNORDERED_LIST: React.CSSProperties = { ...LIST, listStyleType: "disc" };
const ORDERED_LIST: React.CSSProperties = { ...LIST, listStyleType: "decimal" };
const LIST_ITEM_STYLE: React.CSSProperties = { margin: "0.2em 0" };

type ChatMarkdownBlock =
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "para"; text: string };

const FENCE_START = /^\s*(`{3,}|~{3,})(.*)$/;
const LIST_ITEM_PATTERN = /^\s*([-*]|\d+[.)])\s+(.*)$/;
const LINK_PATTERN = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/;

/**
 * One scan order for every inline token: code spans and `**`/`__`/`*`/`_`
 * emphasis and markdown links. Alternation order matters — `**bold**` must be
 * tried before `*italic*`. The `_` form is word-bounded so `snake_case_name`
 * and `node_modules` stay text (same rule as renderMarkdown.ts).
 */
const INLINE_PATTERN =
  /`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|(?<![\w])_[^_\n]+_(?![\w])|\[[^\]\n]+\]\([^)\s]+\)/g;

/** Only navigable schemes ever reach an `<a href>` — `javascript:` never does. */
function isSafeHref(href: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(href.trim());
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let seq = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(renderToken(match[0], `t${seq++}`));
    cursor = start + match[0].length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function renderToken(token: string, key: string): React.ReactNode {
  if (token.startsWith("`")) {
    return (
      <code key={key} style={CODE_INLINE}>
        {token.slice(1, -1)}
      </code>
    );
  }
  if (token.startsWith("**") || token.startsWith("__")) {
    return (
      <strong key={key} style={STRONG}>
        {renderInline(token.slice(2, -2))}
      </strong>
    );
  }
  if (token.startsWith("*") || token.startsWith("_")) {
    return (
      <em key={key} style={EM}>
        {renderInline(token.slice(1, -1))}
      </em>
    );
  }
  const link = token.match(LINK_PATTERN);
  if (link) {
    const label = renderInline(link[1] ?? "");
    const href = link[2] ?? "";
    if (isSafeHref(href)) {
      return (
        <a key={key} href={href} target="_blank" rel="noopener noreferrer" style={LINK}>
          {label}
        </a>
      );
    }
    // Unsafe scheme: drop the anchor, keep the label readable as text.
    return <React.Fragment key={key}>{label}</React.Fragment>;
  }
  // Unreachable — INLINE_PATTERN alternatives are all handled above.
  return token;
}

function isFenceClose(line: string, marker: string): boolean {
  const trimmed = line.trim();
  let run = 0;
  while (run < trimmed.length && trimmed[run] === marker[0]) run += 1;
  return run >= marker.length && trimmed.slice(run).trim() === "";
}

function parseBlocks(markdown: string): ChatMarkdownBlock[] {
  const lines = markdown.split("\n");
  const blocks: ChatMarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = line.match(FENCE_START);
    if (fence) {
      const marker = fence[1];
      const lang = (fence[2] ?? "").trim();
      const code: string[] = [];
      i += 1;
      // No closing fence yet = still streaming: everything emitted so far is
      // the code block, exactly as the reader is seeing it arrive.
      while (i < lines.length && !isFenceClose(lines[i] ?? "", marker)) {
        code.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1; // consume the closing fence
      blocks.push({ kind: "code", lang, code: code.join("\n") });
      continue;
    }
    const item = line.match(LIST_ITEM_PATTERN);
    if (item) {
      const ordered = /\d/.test(item[1]);
      const items: string[] = [item[2]];
      i += 1;
      while (i < lines.length) {
        const next = (lines[i] ?? "").match(LIST_ITEM_PATTERN);
        if (!next || /\d/.test(next[1]) !== ordered) break;
        items.push(next[2]);
        i += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const para: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (next.trim() === "" || FENCE_START.test(next) || LIST_ITEM_PATTERN.test(next)) break;
      para.push(next);
      i += 1;
    }
    blocks.push({ kind: "para", text: para.join("\n") });
  }
  return blocks;
}

function renderBlock(block: ChatMarkdownBlock, key: string): React.ReactNode {
  if (block.kind === "code") {
    return (
      <pre key={key} data-language={block.lang || undefined} style={CODE_BLOCK}>
        <code>{block.code}</code>
      </pre>
    );
  }
  if (block.kind === "list") {
    const items = block.items.map((item, index) => (
      <li key={index} style={LIST_ITEM_STYLE}>
        {renderInline(item)}
      </li>
    ));
    return block.ordered ? (
      <ol key={key} style={ORDERED_LIST}>
        {items}
      </ol>
    ) : (
      <ul key={key} style={UNORDERED_LIST}>
        {items}
      </ul>
    );
  }
  // Paragraphs stay INLINE (no <p> box) so the streaming caret keeps sitting
  // right after the text, and so this nests legally inside any host markup.
  // The blank line between paragraphs is a literal "\n" — .vf-chat-text is
  // white-space: pre-wrap, so it renders as the paragraph gap.
  return <React.Fragment key={key}>{renderInline(block.text)}</React.Fragment>;
}

/** Parse a SAFE markdown subset into React elements (never HTML strings). */
export function renderChatMarkdown(markdown: string): React.ReactNode {
  const blocks = parseBlocks(markdown);
  const out: React.ReactNode[] = [];
  blocks.forEach((block, index) => {
    if (index > 0) out.push("\n");
    out.push(renderBlock(block, `b${index}`));
  });
  return out;
}
