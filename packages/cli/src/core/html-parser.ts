import { parse } from "node-html-parser";
import { readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

/**
 * The CLI's HTML reading helpers, on node-html-parser.
 *
 * cheerio was replaced here: its latest release still pins parse5 7 and
 * domutils 3, both of which carry unpatched high-severity advisories, and
 * forcing the patched majors under it breaks its selector engine at runtime.
 * node-html-parser resolves to the patched domutils 4 line with no override.
 */
function parseHtml(html: string) {
  return parse(html, {
    comment: false,
    blockTextElements: { script: true, noscript: true, style: true },
  });
}

export function extractProtoIds(html: string): string[] {
  const root = parseHtml(html);
  const ids: string[] = [];
  root.querySelectorAll("[data-vibeflow-id]").forEach((el) => {
    const id = el.getAttribute("data-vibeflow-id");
    if (id) ids.push(id);
  });
  return ids;
}

export function injectScript(html: string, scriptContent: string): string {
  const scriptTag = `<script data-vibeflow-overlay>${scriptContent}</script>`;
  const bodyCloseIdx = html.lastIndexOf("</body>");
  if (bodyCloseIdx !== -1) {
    return (
      html.slice(0, bodyCloseIdx) + scriptTag + "\n" + html.slice(bodyCloseIdx)
    );
  }
  return html + "\n" + scriptTag;
}

export function hasExternalDependencies(html: string): string[] {
  const root = parseHtml(html);
  const externals: string[] = [];

  root.querySelectorAll("script[src]").forEach((el) => {
    const src = el.getAttribute("src") ?? "";
    if (src.startsWith("http://") || src.startsWith("https://")) {
      externals.push(`script: ${src}`);
    }
  });

  root.querySelectorAll('link[rel="stylesheet"][href]').forEach((el) => {
    const href = el.getAttribute("href") ?? "";
    if (href.startsWith("http://") || href.startsWith("https://")) {
      externals.push(`stylesheet: ${href}`);
    }
  });

  return externals;
}

export function isValidHtml(html: string): boolean {
  if (!html || html.trim().length === 0) return false;
  try {
    parseHtml(html);
    return true;
  } catch {
    return false;
  }
}

export function getElementContent(
  html: string,
  protoId: string,
): string | null {
  const root = parseHtml(html);
  const escaped = protoId.replace(/["\\]/g, "\\$&");
  const el = root.querySelector(`[data-vibeflow-id="${escaped}"]`);
  if (el === null) return null;
  return el.toString();
}

export function findHtmlFiles(dirPath: string): string[] {
  const stat = statSync(dirPath);
  if (!stat.isDirectory()) return [dirPath];

  return readdirSync(dirPath)
    .filter((f) => extname(f).toLowerCase() === ".html")
    .sort()
    .map((f) => join(dirPath, f));
}
