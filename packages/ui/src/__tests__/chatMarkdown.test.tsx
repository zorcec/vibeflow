// @vitest-environment jsdom
/**
 * Chat markdown contract (ticket luxscyloiydtiq0wse2to97f): a SAFE subset
 * parsed to React elements — bold/italic/inline code/fenced code/lists/links,
 * no HTML passthrough (XSS structurally impossible), streaming-safe when a
 * fence or emphasis is still half-emitted.
 */
import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom";
import { renderChatMarkdown } from "../chatMarkdown";

afterEach(cleanup);

function renderMd(markdown: string) {
  return render(<div data-testid="md">{renderChatMarkdown(markdown)}</div>);
}

describe("renderChatMarkdown", () => {
  it("renders bold, italic and inline code", () => {
    const { container } = renderMd("**bold** and *italic* and `code`");
    expect(container.querySelector("strong")).toHaveTextContent("bold");
    expect(container.querySelector("em")).toHaveTextContent("italic");
    expect(container.querySelector("code")).toHaveTextContent("code");
    expect(container.querySelector("code")?.style.fontFamily).toContain("Menlo");
  });

  it("renders fenced code blocks with pre-wrap and monospace", () => {
    const { container } = renderMd("before\n```js\nconst a = 1;\n```\nafter");
    const pre = container.querySelector("pre");
    expect(pre).toBeInTheDocument();
    expect(pre).toHaveTextContent("const a = 1;");
    expect(pre?.style.whiteSpace).toBe("pre-wrap");
    expect(pre?.style.fontFamily).toContain("Menlo");
    expect(pre).toHaveAttribute("data-language", "js");
    expect(container.textContent).toContain("before");
    expect(container.textContent).toContain("after");
  });

  it("renders an unclosed fence as the code emitted so far (streaming)", () => {
    const { container } = renderMd("```js\nconst a = 1;\nconst b");
    const pre = container.querySelector("pre");
    expect(pre).toHaveTextContent("const a = 1;");
    expect(pre).toHaveTextContent("const b");
    // and a fence still on its first line has no body yet
    const pending = renderMd("reply\n```");
    expect(pending.container.querySelector("pre")).toHaveTextContent("");
  });

  it("renders unordered and ordered lists", () => {
    const { container } = renderMd("- one\n- two\n\n3. first\n4. second");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelector("ul li")).toHaveTextContent("one");
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("ol li")).toHaveTextContent("first");
  });

  it("renders links with rel/target and refuses unsafe schemes", () => {
    const { container } = renderMd("[docs](https://example.com/x)");
    const anchor = container.querySelector("a");
    expect(anchor).toHaveAttribute("href", "https://example.com/x");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveTextContent("docs");

    const unsafe = renderMd("[click](javascript:alert(1))");
    expect(unsafe.container.querySelector("a")).toBeNull();
    expect(unsafe.container.textContent).toContain("click");
  });

  it("keeps headings-free behaviour — a # line is literal text", () => {
    const { container } = renderMd("# not a heading");
    expect(container.querySelector("h1")).toBeNull();
    expect(container.textContent).toContain("# not a heading");
  });

  it("renders <img onerror> and <script> as literal text — never HTML", () => {
    const { container } = renderMd(
      '<img src=x onerror="alert(1)"> and <script>alert(2)</script>',
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(container.textContent).toContain("<script>alert(2)</script>");
  });

  it("keeps HTML-looking input literal inside a code fence too", () => {
    const { container } = renderMd("```\n<img src=x onerror=alert(1)>\n```");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("pre")).toHaveTextContent(
      "<img src=x onerror=alert(1)>",
    );
  });

  it("leaves half-emitted emphasis as literal text (streaming)", () => {
    const { container } = renderMd("this is **half bold and `half code");
    expect(container.querySelector("strong")).toBeNull();
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toContain("**half bold");
  });
});
