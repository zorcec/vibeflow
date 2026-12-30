function splitTableCells(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableDivider(line: string): boolean {
  // bounded by literal | separators, not ReDoS-vulnerable
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function renderTables(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const headerLine = lines[i] ?? "";
    const dividerLine = lines[i + 1] ?? "";
    if (headerLine.includes("|") && isTableDivider(dividerLine)) {
      const headerCells = splitTableCells(headerLine);
      const bodyRows: string[][] = [];
      i += 2;

      while (
        i < lines.length &&
        lines[i].includes("|") &&
        lines[i].trim() !== ""
      ) {
        bodyRows.push(splitTableCells(lines[i]));
        i += 1;
      }

      const headHtml = `<tr>${headerCells.map((cell) => `<th style="text-align:left;padding:7px 10px;border:1px solid var(--t-border-faint);color:var(--t-text);background:var(--t-bg-raised);">${cell}</th>`).join("")}</tr>`;
      const bodyHtml = bodyRows
        .map(
          (row) =>
            `<tr>${row.map((cell) => `<td style="padding:7px 10px;border:1px solid var(--t-border-faint);color:var(--t-text-sub);vertical-align:top;">${cell}</td>`).join("")}</tr>`,
        )
        .join("");

      out.push(
        `<div style="overflow-x:auto;margin:0.65em 0;"><table style="border-collapse:collapse;min-width:360px;width:100%;font-size:12px;"><thead>${headHtml}</thead><tbody>${bodyHtml}</tbody></table></div>`,
      );
      continue;
    }

    out.push(lines[i]);
    i += 1;
  }

  return out.join("\n");
}

export interface RenderMarkdownOptions {
  /** Extra task refs beyond the full 30-char hex default (e.g. v2 task ids). */
  taskIds?: readonly string[];
  /** Resolve a `@handle` to the full display name used for its hover tooltip. */
  mentionLookup?: (handle: string) => string | undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function renderMarkdown(
  md: string,
  options: RenderMarkdownOptions = {},
): string {
  if (!md)
    return '<span style="color:var(--t-text-body);font-style:italic;">No description yet</span>';
  const escaped = md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const withTables = renderTables(escaped);
  const html = withTables
      .replace(
        /^### (.+)$/gm,
        '<h3 style="font-weight:700;margin:0.8em 0 0.3em;font-size:1.05em;color:var(--t-text-sub);">$1</h3>',
      )
      .replace(
        /^## (.+)$/gm,
        '<h2 style="font-weight:700;margin:0.8em 0 0.3em;font-size:1.2em;color:var(--t-text);">$1</h2>',
      )
      .replace(
        /^# (.+)$/gm,
        '<h1 style="font-weight:700;margin:0.8em 0 0.3em;font-size:1.4em;color:var(--t-text);">$1</h1>',
      )
      .replace(
        /[*][*]([^\n]+?)[*][*]/g,
        '<strong style="font-weight:700;color:var(--t-text);">$1</strong>',
      )
      .replace(
        /__([^\n]+?)__/g,
        '<strong style="font-weight:700;color:var(--t-text);">$1</strong>',
      )
      .replace(
        /[*]([^\n*]+?)[*]/g,
        '<em style="font-style:italic;color:var(--t-text-muted);">$1</em>',
      )
      // Only treat _ as italic delimiter at word boundaries (not inside identifiers like node_modules).
      .replace(
        /(?<![a-zA-Z0-9])_([^_\n]+?)_(?![a-zA-Z0-9])/g,
        '<em style="font-style:italic;color:var(--t-text-muted);">$1</em>',
      )

      .replace(
        /`(.+?)`/g,
        '<code style="font-family:Menlo,monospace;font-size:12px;background:var(--t-code-bg);padding:1px 5px;border-radius:3px;color:var(--t-cyan-soft);">$1</code>',
      )
      .replace(
        /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer" style="color:var(--t-accent-soft);text-decoration:underline;">$1</a>',
      )
      .replace(
        /(^|[\s(>])((https?:\/\/)[^\s<>"']+)/g,
        '$1<a href="$2" target="_blank" rel="noopener noreferrer" style="color:var(--t-accent-soft);text-decoration:underline;word-break:break-all;">$2</a>',
      )
      // Match full 30-char hex task IDs only. The data-task-ref attribute carries the
      // matched ID so App.tsx can open the task panel directly by exact ID match.
      .replace(
        /(^|[^\w])#([a-f0-9]{30})(?![a-f0-9])/gi,
        '$1<a href="#task-$2" data-task-ref="$2" style="color:var(--t-accent-soft);text-decoration:underline;font-family:Menlo,monospace;">#$2</a>',
      )
      // `@handle` mentions (ticket qd820v3aopbtov8wj37c5g8u): the SAME visual
      // language as the `#<taskId>` reference above — accent-soft, monospace —
      // so a named person reads as a reference, not as plain text. It is a
      // `<span data-mention>`, NOT an anchor: a mention has no destination to
      // navigate to (the `#` one opens a task). The handle grammar matches
      // `core/mentions.ts` and the composer's menu, one char class in all three
      // places. A preceding word character is refused, so `me@host` stays an
      // email; inline code is already wrapped in `<code>` by the rule above, so
      // a mention inside backticks is left alone.
      .replace(
        /(^|[^\w@])@([a-z0-9][a-z0-9._-]{0,63})/gi,
        (_match, prefix: string, handle: string) => {
          const fullName = options.mentionLookup?.(handle);
          const title = fullName
            ? ` title="${escapeHtmlAttribute(fullName)}"`
            : "";
          return `${prefix}<span data-mention="${handle}"${title} style="color:var(--t-accent-soft);font-family:Menlo,monospace;">@${handle}</span>`;
        },
      )
      .replace(
        /^[-*] (.+)$/gm,
        '<li style="margin:0.2em 0;display:list-item;">$1</li>',
      )
      .replace(
        /^---$/gm,
        '<hr style="border:none;border-top:1px solid var(--t-border-faint);margin:0.8em 0;">',
      )
      // input is our own generated HTML, not raw user input; no ReDoS risk
      .replace(
        /(<li[^>]*>[\s\S]*?<\/li>\n?)+/g,
        (m) =>
          `<ul style="padding-left:1.5em;margin:0.4em 0;list-style-type:disc;">${m}</ul>`,
      )
      .replace(
        /^(?!<[a-z]|$).+$/gm,
        (line) => `<p style="margin:0.5em 0;">${line}</p>`,
      );

  const knownTaskIds = new Map<string, string>();
  for (const rawId of options.taskIds ?? []) {
    const id = rawId.trim();
    if (!id || /^[a-f0-9]{30}$/i.test(id)) continue;
    knownTaskIds.set(id.toLowerCase(), id);
  }
  if (knownTaskIds.size === 0) return html;

  const alternatives = [...knownTaskIds.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  const taskRefPattern = new RegExp(
    `(^|[^\\w])#(${alternatives})(?![A-Za-z0-9_-])`,
    "gi",
  );
  return html.replace(
    taskRefPattern,
    (_match: string, prefix: string, matchedId: string) => {
      const canonical = knownTaskIds.get(matchedId.toLowerCase()) ?? matchedId;
      return `${prefix}<a href="#task-${canonical}" data-task-ref="${escapeHtmlAttribute(canonical)}" style="color:var(--t-accent-soft);text-decoration:underline;font-family:Menlo,monospace;">#${escapeHtmlAttribute(canonical)}</a>`;
    },
  );
}
