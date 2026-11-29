import React from "react";
import { X, Download, FileText } from "lucide-react";
import { MarkdownPreview } from "../../MarkdownPreview";
import { ModalBase } from "./ModalBase";

interface Props {
  open: boolean;
  name: string;
  url: string;
  /** Headers used to scope file requests to the active board. */
  headers?: HeadersInit;
  onClose: () => void;
}

function isImage(name: string) {
  return /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(name);
}
function isMarkdown(name: string) {
  return /\.md$/i.test(name);
}
function isJson(name: string) {
  return /\.json$/i.test(name);
}
function isHtml(name: string) {
  return /\.html?$/i.test(name);
}

type JsonToken = {
  type: "key" | "string" | "number" | "bool" | "null" | "punct";
  value: string;
};
type TokenizedLine = JsonToken[];

/** Tokenize a single line of formatted JSON for React rendering. */
function tokenizeLine(line: string): TokenizedLine {
  const tokens: JsonToken[] = [];
  let i = 0;
  while (i < line.length) {
    // Whitespace
    const wsMatch = line.slice(i).match(/^(\s+)/);
    if (wsMatch) {
      tokens.push({ type: "punct", value: wsMatch[1] });
      i += wsMatch[1].length;
      continue;
    }
    // Punctuation
    const punctMatch = line.slice(i).match(/^([{}[\]:,])/);
    if (punctMatch) {
      tokens.push({ type: "punct", value: punctMatch[1] });
      i += 1;
      continue;
    }
    // String (key or value)
    const strMatch = line.slice(i).match(/^"([^"\\]|\\.)*"/);
    if (strMatch) {
      const raw = strMatch[0];
      const isKey = line[i + raw.length] === ":";
      // Strip quotes for display
      const inner = raw.slice(1, -1);
      // Escape HTML entities for React text rendering
      const escaped = inner
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
      tokens.push({ type: isKey ? "key" : "string", value: escaped });
      i += raw.length;
      continue;
    }
    // Number
    const numMatch = line.slice(i).match(/^(-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/);
    if (numMatch) {
      tokens.push({ type: "number", value: numMatch[1] });
      i += numMatch[1].length;
      continue;
    }
    // Boolean
    const boolMatch = line.slice(i).match(/^(true|false)/);
    if (boolMatch) {
      tokens.push({ type: "bool", value: boolMatch[1] });
      i += boolMatch[1].length;
      continue;
    }
    // Null
    const nullMatch = line.slice(i).match(/^(null)/);
    if (nullMatch) {
      tokens.push({ type: "null", value: nullMatch[1] });
      i += 1;
      continue;
    }
    // Fallback: single char
    tokens.push({ type: "punct", value: line[i] });
    i++;
  }
  return tokens;
}

const TOKEN_STYLES: Record<JsonToken["type"], React.CSSProperties> = {
  key: { color: "var(--t-syntax-key)" },
  string: { color: "var(--t-syntax-string)" },
  number: { color: "var(--t-syntax-number)" },
  bool: { color: "var(--t-syntax-bool)" },
  null: { color: "var(--t-syntax-null)" },
  punct: { color: "inherit" },
};

function JsonLine({ tokens }: { tokens: TokenizedLine }) {
  return (
    <div>
      {tokens.map((tok, i) => (
        <span key={i} style={TOKEN_STYLES[tok.type]}>
          {tok.value}
        </span>
      ))}
    </div>
  );
}

export function FilePreviewModal({
  open,
  name,
  url,
  headers,
  onClose,
}: Props) {
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [mdContent, setMdContent] = React.useState<string | null>(null);
  const [jsonLines, setJsonLines] = React.useState<TokenizedLine[] | null>(
    null,
  );
  const [jsonError, setJsonError] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open || !url) return;

    let active = true;
    let objectUrl: string | null = null;
    setBlobUrl(null);
    setJsonError(false);
    setMdContent(null);
    setJsonLines(null);
    setLoading(true);

    fetch(url, { headers })
      .then(async (response) => {
        if (!response.ok) throw new Error(`File request failed: ${response.status}`);
        const bytes = await response.arrayBuffer();
        const blob = new Blob([bytes], {
          type: response.headers.get("content-type") || "application/octet-stream",
        });
        objectUrl = URL.createObjectURL(blob);
        if (active) setBlobUrl(objectUrl);

        if (isMarkdown(name) || isJson(name)) {
          const text = new TextDecoder().decode(bytes);
          if (isMarkdown(name)) {
            setMdContent(text);
          } else {
            try {
              const parsed = JSON.parse(text);
              setJsonLines(JSON.stringify(parsed, null, 2).split("\n").map(tokenizeLine));
            } catch {
              setJsonError(true);
            }
          }
        }
      })
      .catch(() => {
        if (!active) return;
        if (isMarkdown(name)) setMdContent("Error loading file.");
        if (isJson(name)) setJsonError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, name, url, headers]);

  return (
    <ModalBase
      open={open}
      onClose={onClose}
      id="file-preview-modal"
      width="min(1100px, 95vw)"
      maxHeight="88vh"
      boxStyle={{ display: "flex", flexDirection: "column" }}
      icon={<FileText className="w-4 h-4 kb-text-muted" />}
      title={name}
      headerActions={
        <>
          <a
            href={blobUrl ?? undefined}
            download={name}
            className="kb-icon-btn transition-colors p-1.5 rounded-md"
            title="Download"
          >
            <Download className="w-4 h-4" />
          </a>
          <button
            id="file-preview-close"
            onClick={onClose}
            className="kb-icon-btn transition-colors p-1.5 rounded-md"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </>
      }
      footer={
        <>
          <a
            href={blobUrl ?? undefined}
            download={name}
            className="kb-btn-ghost flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </a>
          <button
            id="file-preview-close-footer"
            onClick={onClose}
            className="kb-btn-ghost text-sm px-4 py-1.5 rounded-lg transition-colors"
          >
            Close
          </button>
        </>
      }
    >
      <div
        className="flex-1 overflow-auto"
        style={{ minHeight: 0, padding: "16px 20px" }}
      >
        {isImage(name) && (
          <div
            style={{
              borderRadius: 8,
              overflow: "hidden",
              border: "1px solid var(--t-border)",
              background: "var(--t-card)",
              display: "inline-block",
              width: "100%",
            }}
          >
            <img
              src={blobUrl ?? undefined}
              alt={name}
              style={{
                maxWidth: "100%",
                display: "block",
                margin: "0 auto",
                objectFit: "contain",
              }}
            />
          </div>
        )}
        {isMarkdown(name) && loading && (
          <p className="text-xs kb-text-faint py-4">Loading…</p>
        )}
        {isMarkdown(name) && !loading && mdContent !== null && (
          <div
            id="file-preview-md"
            style={{
              background: "var(--t-input)",
              border: "1px solid var(--t-border-strong)",
              borderRadius: 8,
              padding: "10px 14px",
              fontSize: 13,
              color: "var(--t-text-sub)",
              lineHeight: 1.65,
            }}
          >
            <MarkdownPreview markdown={mdContent} />
          </div>
        )}
        {isJson(name) && loading && (
          <p className="text-xs kb-text-faint py-4">Loading…</p>
        )}
        {isJson(name) && !loading && jsonError && (
          <p className="text-xs kb-error-text py-4">
            Error loading or parsing JSON file.
          </p>
        )}
        {isJson(name) && !loading && jsonLines !== null && (
          <pre
            id="file-preview-json"
            style={{
              background: "var(--t-input)",
              border: "1px solid var(--t-border-strong)",
              borderRadius: 8,
              padding: "12px 16px",
              fontSize: 12,
              lineHeight: 1.6,
              overflow: "auto",
              maxHeight: "70vh",
              margin: 0,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
            }}
          >
            {jsonLines.map((tokens, i) => (
              <JsonLine key={i} tokens={tokens} />
            ))}
          </pre>
        )}
        {isHtml(name) && loading && (
          <p className="text-xs kb-text-faint py-4">Loading…</p>
        )}
        {/* Stored HTML renders, NEVER executes: `sandbox` with no
            allow-scripts and no allow-same-origin gives the frame a unique
            origin, so an uploaded page cannot script against the app — the
            same "never served inline against this origin" posture as
            contentDispositionFor (disposition.ts), client-side
            (ticket ra4b0ckvwcbzza3m8qvwrhkk: the preview used to open in a
            new tab as a blob: URL, and saving that tab named the file after
            the blob's v4 id instead of the real one — here the named
            Download link below is the only download). */}
        {isHtml(name) && !loading && blobUrl !== null && (
          <iframe
            id="file-preview-html"
            title={name}
            src={blobUrl}
            sandbox=""
            style={{
              width: "100%",
              height: "70vh",
              border: "1px solid var(--t-border)",
              borderRadius: 8,
              background: "#fff",
            }}
          />
        )}
        {!isImage(name) &&
          !isMarkdown(name) &&
          !isJson(name) &&
          !(isHtml(name) && blobUrl !== null) && (
          <div className="flex flex-col items-center justify-center gap-3 py-12 kb-text-faint">
            <FileText className="w-10 h-10 opacity-40" />
            <p className="text-sm">Preview not available for this file type.</p>
            <a
              href={blobUrl ?? undefined}
              download={name}
              className="kb-violet-link flex items-center gap-1.5 hover:underline text-sm transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download file
            </a>
          </div>
        )}
      </div>
    </ModalBase>
  );
}
