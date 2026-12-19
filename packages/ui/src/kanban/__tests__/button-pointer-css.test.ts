// @vitest-environment node
/**
 * Pointer cursor on every enabled button (ticket u5klse9cwx5dfu411kxvmkxo).
 *
 * Tailwind v4's preflight sets `button { cursor: default }`, so enabled
 * buttons read as dead text on hover. Both shared stylesheets the boards
 * consume — the shared kanban.css (local board + hosted board) and the CLI
 * overlay.css (annotated pages, inside a shadow root) — must carry the rule,
 * and disabled buttons must keep a non-pointer cursor.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const here = path.dirname(new URL(import.meta.url).pathname);
const kanbanCss = readFileSync(path.resolve(here, "..", "kanban.css"), "utf8");
const overlayCss = readFileSync(
  path.resolve(here, "..", "..", "..", "..", "cli", "src", "client", "overlay.css"),
  "utf8",
);

const POINTER = /button:not\(:disabled\)\s*,[^{]*\{[^}]*cursor:\s*pointer/s;
const DISABLED = /button:disabled\s*,[^{]*\{[^}]*cursor:\s*default/s;

describe("enabled buttons show a pointer cursor", () => {
  it.each([
    ["shared kanban.css", kanbanCss],
    ["CLI overlay.css", overlayCss],
  ])("%s enables the pointer on every non-disabled button", (_name, css) => {
    expect(css).toMatch(POINTER);
    // ARIA buttons follow the same rule (aria-disabled stays non-pointer).
    expect(css).toMatch(/\[role="button"\]:not\(\[aria-disabled="true"\]\)/);
    // Disabled buttons keep a non-pointer cursor.
    expect(css).toMatch(DISABLED);
  });
});
