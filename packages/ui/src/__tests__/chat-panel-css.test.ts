/**
 * One source for the chat panel's styles — and every class it renders is in it.
 *
 * WHY THIS EXISTS (ticket jrpnca2zez2vlvo4be4xcyyz): `ChatPanel` is shared by
 * the overlay, the local board and the hosted board, so its rules were pulled
 * out of the overlay stylesheet into `chat-panel.css` and spliced into each
 * bundle at build time. The hosted app never imported it, so production served
 * the panel with ZERO `.vf-chat-*` rules: markup with no padding or flex, the
 * composer drawn over the transcript. Every unit test was green, because a
 * component's classes are strings — nothing failed when the stylesheet went
 * missing.
 *
 * This test is the alarm: a class the component renders but the stylesheet does
 * not define is a rule that will not reach a surface. It cannot see an import
 * that a surface forgot (that is `packages/web`'s globals.css guard), but it
 * catches the half that lives here — a class added to the markup without a
 * rule, or a rule renamed out from under the markup.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = (file: string): string => readFileSync(join(here, "..", file), "utf8");

/** Classes the panel's markup can render, taken from the components themselves. */
function renderedClasses(): string[] {
  const files = ["ChatPanel.tsx", "chatMarkdown.tsx"];
  const found = new Set<string>();
  for (const file of files) {
    for (const match of source(file).matchAll(/vf-chat-[a-zA-Z0-9-]+/g)) {
      // `vf-chat-msg-${role}` and friends: a template literal's prefix is not a
      // class, so a trailing dash means "composed" — the composed values are
      // listed below and checked as written.
      if (match[0].endsWith("-")) continue;
      found.add(match[0]);
    }
  }
  // Composed at runtime in ChatPanel.tsx (`vf-chat-msg-${role}`).
  for (const role of ["user", "assistant"]) found.add(`vf-chat-msg-${role}`);
  return [...found].sort();
}

/**
 * Classes that are SELECTOR HOOKS, not styled variants: they exist so a host or
 * a test can tell an assistant bubble from a user one, and the base class
 * carries the styling. Each needs a reason here — the point of the guard is
 * that "no rule" is always a decision someone wrote down.
 */
const MARKER_CLASSES: Record<string, string> = {
  "vf-chat-msg-assistant":
    "styled by the base .vf-chat-msg rule; only .vf-chat-msg-user overrides the alignment",
};

/** Selectors the stylesheet actually defines. */
function definedClasses(): Set<string> {
  const css = source("chat-panel.css");
  const defined = new Set<string>();
  for (const match of css.matchAll(/\.(vf-chat-[a-zA-Z0-9-]+)/g)) defined.add(match[1] as string);
  return defined;
}

describe("chat-panel.css is the panel's whole style surface", () => {
  it("defines a rule for every class the component renders", () => {
    const defined = definedClasses();
    const missing = renderedClasses().filter(
      (name) => !defined.has(name) && !(name in MARKER_CLASSES),
    );
    expect(
      missing,
      "these classes render with no rule behind them — add them to packages/ui/src/chat-panel.css " +
        "(which the CLI splices into the overlay/kanban bundles and the hosted app imports)",
    ).toEqual([]);
  });

  it("keeps the token fallback shape the document surfaces rely on", () => {
    const css = source("chat-panel.css");
    // In the overlay the rules live in a shadow root, where `:host` supplies the
    // --vibeflow-chat-* values. On the boards (a document stylesheet) `:host`
    // never matches, so every colour must fall back to the board's --t-* tier —
    // otherwise a hosted panel renders with unset colours and looks broken.
    const hostBlock = css.slice(css.indexOf(":host"), css.indexOf("}", css.indexOf(":host")));
    expect(hostBlock).toContain("--vibeflow-chat-");
    const colors = [...css.matchAll(/var\(--vibeflow-chat-[a-z-]+(?:,\s*([^)]+))?\)/g)];
    expect(colors.length).toBeGreaterThan(10);
    for (const match of colors) {
      expect(match[1], "every --vibeflow-chat-* use needs a --t-* fallback for the boards").toBeTruthy();
    }
  });

  it("gives the ONE activity line a fixed-height slot and a reduced-motion path", () => {
    const css = source("chat-panel.css");
    const slot = css.slice(css.indexOf(".vf-chat-activity {"));
    expect(slot).toContain("height: 18px");
    expect(slot).toContain("font-size: 11px");
    // prefers-reduced-motion: the pulse dots stop animating, never a blank.
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".vf-chat-thinking-dot");
    expect(reduced).toContain("animation: none");
  });

  it("renders the delivery receipt inline with the message, not as a footer row", () => {
    const css = source("chat-panel.css");
    const receipt = css.slice(css.indexOf(".vf-chat-receipt {"));
    const block = receipt.slice(0, receipt.indexOf("}"));
    // Ticket ngf3nazorjj7zyyz2vw1xam9: inline trailing element, zero added height.
    expect(block).toContain("display: inline-flex");
    expect(block).not.toContain("margin-top");
    // The hover word floats out of flow so it never re-wraps the message.
    const status = css.slice(css.indexOf(".vf-chat-receipt-status {"));
    const statusBlock = status.slice(0, status.indexOf("}"));
    expect(statusBlock).toContain("position: absolute");
  });

  it("keeps the user bubble accent-tinted via tokens, with a --t-* fallback", () => {
    const css = source("chat-panel.css");
    const bubble = css.slice(css.indexOf(".vf-chat-msg-user .vf-chat-bubble"));
    const block = bubble.slice(0, bubble.indexOf("}"));
    expect(block).toContain("--vibeflow-chat-user-bubble");
    expect(block).toContain("color-mix(in srgb, var(--t-accent) 30%, var(--t-surface))");
  });

  it("is exported as a package entry point so a consumer can import it", () => {
    const pkg = JSON.parse(readFileSync(join(here, "..", "..", "package.json"), "utf8")) as {
      exports?: Record<string, string>;
    };
    expect(pkg.exports?.["./chat-panel.css"]).toBe("./src/chat-panel.css");
  });
});
