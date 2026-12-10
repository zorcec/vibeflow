// @vitest-environment jsdom
/**
 * ChatPanel contract (ticket 0847833f): presentational only — messages,
 * streaming tokens, tool cards, approval cards, degraded states, and
 * input gating. No network, no session: every interaction is a prop
 * callback the host container wires to WS/REST.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ChatPanel, type ChatPanelProps } from "../ChatPanel";

afterEach(cleanup);

function baseProps(overrides?: Partial<ChatPanelProps>): ChatPanelProps {
  return {
    messages: [],
    streamingText: "",
    approvals: [],
    status: "ready",
    onSend: vi.fn(),
    onApprove: vi.fn(),
    onDeny: vi.fn(),
    onAbort: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function renderPanel(props: ChatPanelProps) {
  return render(<ChatPanel {...props} />);
}

describe("ChatPanel", () => {
  it("renders messages by role with tool cards", () => {
    renderPanel(
      baseProps({
        messages: [
          { id: "u1", role: "user", text: "annotate this" },
          {
            id: "a1",
            role: "assistant",
            text: "on it",
            toolCalls: [
              {
                toolCallId: "c1",
                toolName: "read_page_dom",
                args: {},
                done: true,
              },
            ],
          },
        ],
      }),
    );
    expect(screen.getByText("annotate this")).toBeInTheDocument();
    expect(screen.getByText("on it")).toBeInTheDocument();
    const card = screen.getByTestId("chat-tool-card");
    expect(card).toHaveAttribute("data-tool-name", "read_page_dom");
    expect(card).toHaveAttribute("data-done", "true");
  });

  it("renders a system row as a quiet line, never as the agent's bubble", () => {
    // The board speaks too ("closed · forbidden", a refusal, "package manager in
    // use"). Attributed to the agent, those read as model output
    // (jrpnca2zez2vlvo4be4xcyyyz).
    renderPanel(
      baseProps({
        messages: [
          { id: "s1", role: "system", text: "closed · forbidden" },
          { id: "a1", role: "assistant", text: "on it" },
        ],
      }),
    );
    const line = screen.getByTestId("chat-system-line");
    expect(line).toHaveTextContent("closed · forbidden");
    // No avatar, no bubble: exactly one bubble on the panel, the assistant's.
    expect(line.querySelector(".vf-chat-avatar")).toBeNull();
    expect(line.querySelector(".vf-chat-bubble")).toBeNull();
    expect(document.querySelectorAll(".vf-chat-bubble")).toHaveLength(1);
  });

  it("draws a tool call as one quiet line, with its arguments one click away", () => {
    // Owner, 2026-12-10: tool calls must be "barely noticeable" — the reply is
    // what matters. The line is name + state and nothing else; the args are a
    // disclosure, so a run of tools reads as a footnote rather than a stack of
    // cards.
    renderPanel(
      baseProps({
        messages: [
          {
            id: "a1",
            role: "assistant",
            text: "done",
            toolCalls: [
              { toolCallId: "c1", toolName: "bash", args: { cmd: "ls" }, done: true },
            ],
          },
        ],
      }),
    );
    const card = screen.getByTestId("chat-tool-card");
    expect(card).toHaveTextContent("bash");
    expect(card).toHaveTextContent("done");
    expect(card.querySelector(".vf-chat-tool-args")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /bash/i }));
    expect(card.querySelector(".vf-chat-tool-args")?.textContent).toContain("ls");
  });

  it("shows streaming text with the caret while streaming", () => {
    renderPanel(baseProps({ streamingText: "partial…" }));
    const el = screen.getByTestId("chat-streaming");
    expect(el).toHaveTextContent("partial…");
  });

  it("shows the thinking pulse while thinking and settles when it stops", () => {
    const { rerender } = renderPanel(baseProps({ thinking: true }));
    const dots = screen.getByTestId("chat-thinking");
    // The pulse is decoration WITH a name: three dots say nothing to a screen
    // reader, so the row carries role=status and the word "thinking" instead of
    // being hidden outright (owner, 2026-12-10: it must stay but take no room).
    expect(dots).toHaveAttribute("role", "status");
    expect(dots).toHaveAttribute("aria-label", "thinking");
    expect(dots.querySelectorAll("span")).toHaveLength(3);
    // one <style> element, opacity-only keyframes, var(--t-*) colours only
    const styles = document.querySelectorAll("#chat-panel-thinking-style");
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toContain("@keyframes chat-panel-thinking");
    expect(styles[0]?.textContent).not.toContain("color");
    const firstDot = dots.querySelector("span");
    expect(firstDot).toHaveClass("vf-chat-thinking-dot");
    expect(firstDot).toHaveStyle({ animationDelay: "0s" });
    // settles: no indicator, no style when the host drops the flag
    rerender(<ChatPanel {...baseProps({ thinking: false })} />);
    expect(screen.queryByTestId("chat-thinking")).not.toBeInTheDocument();
    expect(document.querySelector("#chat-panel-thinking-style")).not.toBeInTheDocument();
  });

  it("keeps the streaming caret while thinking alongside streamed text", () => {
    renderPanel(baseProps({ streamingText: "partial…", thinking: true }));
    expect(screen.getByTestId("chat-streaming")).toHaveTextContent("partial…");
    expect(screen.getByTestId("chat-thinking")).toBeInTheDocument();
  });

  it("renders approval cards with working approve/deny", () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    renderPanel(
      baseProps({
        approvals: [{ approvalId: "ap1", toolName: "update_task", argsSummary: "{}" }],
        onApprove,
        onDeny,
      }),
    );
    const card = screen.getByTestId("chat-approval");
    expect(card).toHaveAttribute("data-tool-name", "update_task");
    fireEvent.click(screen.getByTestId("chat-approve"));
    expect(onApprove).toHaveBeenCalledWith("ap1");
    fireEvent.click(screen.getByTestId("chat-deny"));
    expect(onDeny).toHaveBeenCalledWith("ap1");
  });

  it("sends on Enter and clears the draft", () => {
    const onSend = vi.fn();
    renderPanel(baseProps({ onSend }));
    const input = screen.getByTestId("chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: false });
    expect(onSend).toHaveBeenCalledWith("hello", []);
    expect(input.value).toBe("");
  });

  it("replaces the send button with a view-only hint when disabled", () => {
    renderPanel(baseProps({ disabled: true }));
    const hint = screen.getByTestId("chat-view-only");
    expect(hint).toHaveTextContent("view only — the agent accepts no input here");
    // tokens, not raw colours (cross-cutting rule)
    expect((hint as HTMLElement).style.color).toBe("var(--t-text-faint)");
    expect(screen.queryByTestId("chat-send")).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-input")).toBeDisabled();
  });

  it("keeps the send button when the panel is not disabled", () => {
    renderPanel(baseProps({}));
    expect(screen.queryByTestId("chat-view-only")).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-send")).toBeInTheDocument();
  });

  it("disables send when the draft is empty and no images", () => {
    renderPanel(baseProps({}));
    expect(screen.getByTestId("chat-send")).toBeDisabled();
  });

  it("shows the abort button only while busy and calls onAbort", () => {
    const onAbort = vi.fn();
    const { rerender } = renderPanel(baseProps({ status: "ready", onAbort }));
    expect(screen.queryByTestId("chat-abort")).not.toBeInTheDocument();
    rerender(<ChatPanel {...baseProps({ status: "busy", onAbort })} />);
    fireEvent.click(screen.getByTestId("chat-abort"));
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it("renders degraded states with the right copy and locked input", () => {
    renderPanel(baseProps({ status: "no-pi" }));
    const banner = screen.getByTestId("chat-degraded");
    expect(banner).toHaveAttribute("data-status", "no-pi");
    expect(banner).toHaveTextContent("install pi");
    expect(screen.getByTestId("chat-input")).toBeDisabled();
    expect(screen.getByTestId("chat-send")).toBeDisabled();
  });

  it("shows error status with the server message", () => {
    renderPanel(baseProps({ status: "error", statusMessage: "boom" }));
    expect(screen.getByTestId("chat-degraded")).toHaveTextContent("boom");
  });

  it("calls onClose from the close button", () => {
    const onClose = vi.fn();
    renderPanel(baseProps({ onClose }));
    fireEvent.click(screen.getByTestId("chat-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders message and streaming text through the safe markdown parser", () => {
    renderPanel(
      baseProps({
        messages: [{ id: "m1", role: "assistant", text: "use **bold** and `code`" }],
        streamingText: "now *italic*",
      }),
    );
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("code").tagName).toBe("CODE");
    expect(screen.getByTestId("chat-streaming").querySelector("em")).toHaveTextContent(
      "italic",
    );
  });

  it("renders HTML-looking message text as literal text, never markup", () => {
    const { container } = renderPanel(
      baseProps({
        messages: [{ id: "m1", role: "assistant", text: '<img src=x onerror="alert(1)">' }],
      }),
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("wires host chrome: composer id, accessible name, submit send, hidden header (dag86qw8bk9wp0owwesd2s1i)", () => {
    renderPanel(baseProps({ inputId: "agent-stream-input", hideHeader: true }));
    // The board's Playwright pins these three; hideHeader keeps the shell's
    // own header + single close button the only ones on screen.
    const input = screen.getByLabelText("Message the agent") as HTMLTextAreaElement;
    expect(input).toHaveAttribute("id", "agent-stream-input");
    expect(screen.getByTestId("chat-send")).toHaveAttribute("type", "submit");
    expect(screen.queryByTestId("chat-close")).not.toBeInTheDocument();
    // Default render keeps its own header — hideHeader is opt-in.
    cleanup();
    renderPanel(baseProps({}));
    expect(screen.getByTestId("chat-close")).toBeInTheDocument();
    expect(
      (screen.getByLabelText("Message the agent") as HTMLTextAreaElement).id,
    ).toBe("");
  });

  it("locks the composer and shows the reason for a closed session (dag86qw8bk9wp0owwesd2s1i)", () => {
    renderPanel(baseProps({ status: "closed", statusMessage: "closed · viewer-gone" }));
    expect(screen.getByTestId("chat-degraded")).toHaveAttribute("data-status", "closed");
    expect(screen.getByTestId("chat-degraded")).toHaveTextContent("closed · viewer-gone");
    const input = screen.getByTestId("chat-input") as HTMLTextAreaElement;
    expect(input).toBeDisabled();
    expect(input.placeholder).toBe("Chat closed");
    expect(screen.getByTestId("chat-send")).toBeDisabled();
  });

  it("collects pasted images into previews and sends them as Files", () => {
    // jsdom has no object URLs at all — define the pair the panel uses.
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    const onSend = vi.fn();
    const { container } = renderPanel(baseProps({ onSend }));
    expect(
      container.querySelector('[data-testid="chat-previews"]'),
    ).not.toBeInTheDocument();
    const file = new File(["x"], "shot.png", { type: "image/png" });
    const input = screen.getByTestId("chat-input");
    fireEvent.paste(input, {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
      },
    });
    expect(screen.getByTestId("chat-previews")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[1]).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="chat-previews"]'),
    ).not.toBeInTheDocument();
  });

  it("puts an attachment BELOW the field, in the layout, with its remove control inside", () => {
    // Owner, 2026-12-10: the strip must take its own place under the input and
    // stop floating over it. This pins the DOM order (field, then strip) and the
    // chip's anatomy — the old markup floated a × outside the thumbnail and
    // overlaid a stray icon, which is what looked broken.
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    renderPanel(baseProps());
    fireEvent.paste(screen.getByTestId("chat-input"), {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => new File(["x"], "shot.png", { type: "image/png" }),
          },
        ],
      },
    });
    const strip = screen.getByTestId("chat-previews");
    const field = screen.getByTestId("chat-input");
    // Field first, strip after: DOCUMENT_POSITION_FOLLOWING on the strip.
    expect(field.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const chip = strip.querySelector(".vf-chat-preview");
    expect(chip).not.toBeNull();
    const remove = screen.getByRole("button", { name: /remove shot\.png/i });
    expect(chip?.contains(remove)).toBe(true);
    // One image in the chip, and nothing else drawn on top of it.
    expect(chip?.querySelectorAll("img")).toHaveLength(1);
    expect(chip?.querySelectorAll("svg")).toHaveLength(1); // only the × icon
  });
});
