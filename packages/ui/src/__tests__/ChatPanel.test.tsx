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
import {
  ChatPanel,
  activityLabelForTool,
  deriveChatActivity,
  type ChatPanelProps,
  type ChatToolCall,
} from "../ChatPanel";
import {
  framesToParts,
  type ChatPart,
} from "../kanban/components/shared/chatParts";
import type { ChatFrame } from "../kanban/components/AgentStreamChat";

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
    // Tools are a collapsed toggle until asked (owner, 2026-12-10).
    fireEvent.click(screen.getByTestId("chat-tool-run").querySelector("button")!);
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

  it("draws a tool RUN as a quiet chip, with the ONE activity pulse above the composer", () => {
    // Owner, 2026-12-10 + 2026-12-19: the tool run stays one collapsed line;
    // the SINGLE moving indicator is the activity status line, never a second
    // pulse inside the transcript (ticket m3au6klfo1krjbvpbkqb5bwe).
    const { rerender } = renderPanel(
      baseProps({
        messages: [
          {
            id: "a1",
            role: "assistant",
            text: "",
            toolCalls: [{ toolCallId: "c1", toolName: "bash", args: { cmd: "ls" }, done: false }],
          },
        ],
      }),
    );
    const running = screen.getByTestId("chat-tool-run");
    expect(running).toHaveAttribute("data-running", "true");
    // No loader inside the transcript row …
    expect(running.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(screen.getByText("bash")).toBeInTheDocument();
    // … the ONE activity element carries the phase and the pulse.
    const activity = screen.getByTestId("chat-activity");
    expect(activity).toHaveAttribute("data-state", "working");
    expect(activity).toHaveAttribute("data-moving", "true");
    expect(activity).toHaveTextContent("running a command…");
    expect(activity.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
    expect(document.querySelectorAll(".vf-chat-thinking")).toHaveLength(1);
    // … and no per-call card is mounted until the reader asks.
    expect(screen.queryByTestId("chat-tool-card")).toBeNull();

    // Once it settles, one tiny toggle is all that is left and the status goes quiet.
    rerender(
      <ChatPanel
        {...baseProps({
          messages: [
            {
              id: "a1",
              role: "assistant",
              text: "",
              toolCalls: [{ toolCallId: "c1", toolName: "bash", args: { cmd: "ls" }, done: true }],
            },
          ],
        })}
      />,
    );
    const settled = screen.getByTestId("chat-tool-run");
    expect(settled).toHaveAttribute("data-running", "false");
    expect(settled.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(screen.getByTestId("chat-activity")).toHaveAttribute("data-state", "idle");
    const toggle = screen.getByRole("button", { name: /bash, show details/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Opening it reveals the call, and the arguments are one more click away.
    fireEvent.click(toggle);
    const card = screen.getByTestId("chat-tool-card");
    expect(card).toHaveAttribute("data-done", "true");
    fireEvent.click(card.querySelector("button")!);
    expect(card.querySelector(".vf-chat-tool-args")?.textContent).toContain("ls");
  });

  it("names a multi-tool run by its size, and stamps its state", () => {
    // Run state: running while any call is unfinished, output when all settled
    // cleanly, error when any settled call failed (AI Elements vocabulary).
    const { rerender } = renderPanel(
      baseProps({
        messages: [
          {
            id: "a1",
            role: "assistant",
            text: "",
            toolCalls: [
              { toolCallId: "c1", toolName: "bash", args: {}, done: true },
              { toolCallId: "c2", toolName: "read", args: {}, done: false },
              { toolCallId: "c3", toolName: "grep", args: {}, done: false },
            ],
          },
        ],
      }),
    );
    const running = screen.getByTestId("chat-tool-run");
    // Repeated names collapse into a counter; the run is ONE line.
    expect(running).toHaveTextContent("bash · read · grep");
    expect(running).toHaveAttribute("data-running", "true");
    expect(running).toHaveAttribute("data-state", "running");

    const runWith = (toolCalls: ChatToolCall[]) =>
      rerender(
        <ChatPanel
          {...baseProps({
            messages: [{ id: "a1", role: "assistant", text: "", toolCalls }],
          })}
        />,
      );

    runWith([
      { toolCallId: "c1", toolName: "bash", args: {}, done: true },
      { toolCallId: "c2", toolName: "read", args: {}, done: true },
      { toolCallId: "c3", toolName: "grep", args: {}, done: true },
    ]);
    const output = screen.getByTestId("chat-tool-run");
    expect(output).toHaveAttribute("data-state", "output");
    expect(output).toHaveAttribute("data-failed", "false");

    runWith([
      { toolCallId: "c1", toolName: "bash", args: {}, done: true },
      { toolCallId: "c2", toolName: "read", args: {}, done: true, isError: true },
      { toolCallId: "c3", toolName: "grep", args: {}, done: true },
    ]);
    const failed = screen.getByTestId("chat-tool-run");
    expect(failed).toHaveTextContent("bash · read · grep");
    expect(failed).toHaveAttribute("data-state", "error");
    expect(failed).toHaveAttribute("data-failed", "true");
    expect(failed).toHaveTextContent("failed");
  });

  it("renders a paired, finished tool from PARTS as settled — one done card, no pulse (ticket p45tsuaq4udb9fhc8wi00ldz)", () => {
    const at = "2026-12-19T10:00:00.000Z";
    const toolFrame = (seq: number, status: "running" | "ok"): ChatFrame => ({
      seq,
      at,
      kind: "tool",
      role: "agent",
      tool: { name: "bash", callId: "call_1", status },
    });
    const parts = framesToParts(
      [toolFrame(1, "running"), toolFrame(2, "ok")],
      { waiting: false, closedReason: null, approvals: [] },
    );
    renderPanel(baseProps({ parts }));
    const run = screen.getByTestId("chat-tool-run");
    expect(run).toHaveAttribute("data-running", "false");
    expect(run).toHaveAttribute("data-state", "output");
    expect(run.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(run).toHaveTextContent("bash");
    expect(run.textContent).not.toContain("×2");
    fireEvent.click(run.querySelector("button")!);
    const cards = screen.getAllByTestId("chat-tool-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute("data-done", "true");
    expect(cards[0]).toHaveTextContent("done");
  });

  it("renders from PARTS when the host hands them over — and ignores the legacy props", () => {
    // Ticket iq4q4j72bexmofkzmueiq6wc: the parts model drives the transcript.
    // The legacy props are deliberately contradictory here, proving the panel
    // does not mix the two sources.
    renderPanel(
      baseProps({
        parts: [
          { kind: "text", id: "t1", role: "user", text: "run the tests", streaming: false },
          {
            kind: "tool",
            id: "t2",
            call: { toolCallId: "c1", toolName: "bash", args: { cmd: "ls" }, done: false },
            state: "approval-requested",
          },
          { kind: "reasoning", id: "t3", state: "thinking" },
          { kind: "status", id: "t4", text: "STREAM_CHAT_VIEW_ONLY", tone: "error" },
          {
            kind: "approval",
            id: "ap1",
            approval: { approvalId: "ap1", toolName: "bash", argsSummary: '{"cmd":"ls"}' },
          },
        ],
        messages: [{ id: "legacy", role: "assistant", text: "LEGACY SHOULD NOT RENDER" }],
        streamingText: "LEGACY STREAMING",
        approvals: [{ approvalId: "apX", toolName: "nope", argsSummary: "{}" }],
      }),
    );

    expect(screen.queryByText("LEGACY SHOULD NOT RENDER")).toBeNull();
    expect(screen.queryByText("LEGACY STREAMING")).toBeNull();
    expect(screen.queryByTestId("chat-approval")).toHaveAttribute("data-tool-name", "bash");

    // The agent's words are the loud thing; the user's turn is there too.
    expect(screen.getByText("run the tests")).toBeInTheDocument();
    // The tool line carries the AI Elements state and says what it waits for.
    const run = screen.getByTestId("chat-tool-run");
    expect(run).toHaveAttribute("data-state", "approval-requested");
    expect(run).toHaveTextContent("needs approval");
    // A pending approval is the ONE status: static "waiting for approval", NO
    // spinner anywhere (the approval row is the affordance), and the tool line
    // carries its state without a second loader.
    const activity = screen.getByTestId("chat-activity");
    expect(activity).toHaveAttribute("data-state", "approval");
    expect(activity).toHaveAttribute("data-moving", "false");
    expect(activity).toHaveTextContent("waiting for approval");
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    // A refusal is a system line with the error tone, not the agent's voice.
    const line = screen.getByTestId("chat-system-line");
    expect(line).toHaveAttribute("data-tone", "error");
    expect(line).toHaveTextContent("STREAM_CHAT_VIEW_ONLY");
    // The approval is the ONE the parts carry, and it offers both answers.
    expect(screen.getAllByTestId("chat-approval")).toHaveLength(1);
    expect(screen.getByTestId("chat-approve")).toBeInTheDocument();
    expect(screen.getByTestId("chat-deny")).toBeInTheDocument();
  });

  it("groups a full assistant turn (thinking, tools, text) into ONE block with NO thinking rows", () => {
    // Owner, 2026-12-19: "we should group tool calls into one, and into your
    // response. All should be in one UI until the next message." The sequence
    // below is the transcript shape from the owner's chat: interleaved
    // thinking phases, tool calls and reply text between two user messages.
    const call = (id: string, toolName: string): ChatToolCall => ({
      toolCallId: id,
      toolName,
      args: {},
      done: true,
    });
    const parts: ChatPart[] = [
      { kind: "reasoning", id: "r1", state: "done" },
      { kind: "tool", id: "c1", call: call("c1", "read"), state: "output" },
      { kind: "reasoning", id: "r2", state: "done" },
      { kind: "tool", id: "c2", call: call("c2", "read"), state: "output" },
      { kind: "reasoning", id: "r3", state: "done" },
      { kind: "text", id: "t1", role: "assistant", text: "First thought", streaming: false },
      { kind: "tool", id: "c3", call: call("c3", "bash"), state: "output" },
      { kind: "text", id: "t2", role: "assistant", text: "Final answer", streaming: false },
    ];
    renderPanel(baseProps({ parts }));

    // ONE assistant block, ONE avatar/bubble, ONE grouped tool run.
    const assistantBlocks = document.querySelectorAll(".vf-chat-msg-assistant");
    expect(assistantBlocks).toHaveLength(1);
    expect(assistantBlocks[0]?.querySelectorAll(".vf-chat-avatar")).toHaveLength(1);
    expect(assistantBlocks[0]?.querySelectorAll(".vf-chat-bubble")).toHaveLength(1);
    const runs = screen.getAllByTestId("chat-tool-run");
    expect(runs).toHaveLength(1);
    // Per-tool collapsing stays inside the one group: read ×2 · bash.
    expect(runs[0]).toHaveTextContent("read ×2 · bash");
    // Both reply segments render inside that same bubble; nothing is merged
    // into a glued string.
    expect(screen.getByText("First thought")).toBeInTheDocument();
    expect(screen.getByText("Final answer")).toBeInTheDocument();
    expect(assistantBlocks[0]?.querySelectorAll(".vf-chat-text")).toHaveLength(2);
    // No leftover standalone "thinking" rows and no standalone status rows.
    expect(screen.queryByText("thinking")).toBeNull();
    expect(document.querySelectorAll(".vf-chat-system")).toHaveLength(0);
  });

  it("starts a new assistant block after each user message", () => {
    const parts: ChatPart[] = [
      { kind: "text", id: "u1", role: "user", text: "question one", streaming: false },
      { kind: "text", id: "a1", role: "assistant", text: "answer one", streaming: false },
      { kind: "text", id: "u2", role: "user", text: "question two", streaming: false },
      { kind: "text", id: "a2", role: "assistant", text: "answer two", streaming: false },
    ];
    renderPanel(baseProps({ parts }));
    expect(document.querySelectorAll(".vf-chat-msg")).toHaveLength(4);
    expect(document.querySelectorAll(".vf-chat-msg-assistant")).toHaveLength(2);
    expect(screen.getByText("question one")).toBeInTheDocument();
    expect(screen.getByText("answer two")).toBeInTheDocument();
  });

  it("shows streaming text with the caret while streaming", () => {
    renderPanel(baseProps({ streamingText: "partial…" }));
    const el = screen.getByTestId("chat-streaming");
    expect(el).toHaveTextContent("partial…");
  });

  it("shows the thinking pulse while thinking and settles when it stops", () => {
    const { rerender } = renderPanel(baseProps({ thinking: true }));
    const activity = screen.getByTestId("chat-activity");
    // The ONE status element is named for a screen reader and carries the word.
    expect(activity).toHaveAttribute("role", "status");
    expect(activity).toHaveAttribute("data-state", "thinking");
    expect(activity).toHaveAttribute("data-moving", "true");
    expect(activity).toHaveTextContent("thinking");
    expect(activity.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
    // one <style> element, opacity-only keyframes, var(--t-*) colours only
    const styles = document.querySelectorAll("#chat-panel-thinking-style");
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toContain("@keyframes chat-panel-thinking");
    expect(styles[0]?.textContent).not.toContain("color");
    const firstDot = activity.querySelector(".vf-chat-thinking-dot");
    expect(firstDot).toHaveClass("vf-chat-thinking-dot");
    expect(firstDot).toHaveStyle({ animationDelay: "0s" });
    // settles: still, empty, no style — and the SAME slot stays in the layout
    rerender(<ChatPanel {...baseProps({ thinking: false })} />);
    const idle = screen.getByTestId("chat-activity");
    expect(idle).toBe(activity);
    expect(idle).toHaveAttribute("data-state", "idle");
    expect(idle).toHaveAttribute("data-moving", "false");
    expect(idle).toBeEmptyDOMElement();
    expect(document.querySelector("#chat-panel-thinking-style")).not.toBeInTheDocument();
  });

  it("keeps the streaming caret while thinking alongside streamed text", () => {
    renderPanel(baseProps({ streamingText: "partial…", thinking: true }));
    expect(screen.getByTestId("chat-streaming")).toHaveTextContent("partial…");
    // Streaming text means the caret is the ONE moving element: the status
    // reads "writing…" static, with no competing pulse.
    const activity = screen.getByTestId("chat-activity");
    expect(activity).toHaveAttribute("data-state", "writing");
    expect(activity).toHaveAttribute("data-moving", "false");
    expect(activity).toHaveTextContent("writing…");
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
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

  it("sends on Enter and clears the draft", async () => {
    const onSend = vi.fn();
    renderPanel(baseProps({ onSend }));
    const input = screen.getByTestId("chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: false });
    // Files, then the previews built from them (none pasted → empty). The
    // handover happens after the attachment read, so it lands a tick later.
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledWith("hello", [], []));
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

  it("renders the paperclip as a real Attach images button backed by a hidden file input", () => {
    // Bug q8q8c36: the paperclip was a decorative aria-hidden <span> with no
    // click handler, so clicking it did nothing. It is a real control now.
    const { container } = renderPanel(baseProps());
    const attach = screen.getByRole("button", { name: "Attach images" });
    expect(attach.tagName).toBe("BUTTON");
    expect(attach).toHaveAttribute("type", "button");
    expect(attach).toHaveAttribute("title", "Attach images");
    expect(container.querySelector("span.vf-chat-clip")).toBeNull();
    // Keyboard-focusable: not the old aria-hidden decoration.
    attach.focus();
    expect(document.activeElement).toBe(attach);

    const fileInput = screen.getByTestId("chat-attach-input") as HTMLInputElement;
    expect(fileInput.tagName).toBe("INPUT");
    expect(fileInput).toHaveAttribute("type", "file");
    expect(fileInput).toHaveAttribute("accept", "image/*");
    expect(fileInput.multiple).toBe(true);
    expect(fileInput.style.display).toBe("none");
  });

  it("clicking the paperclip forwards to the hidden file picker", () => {
    renderPanel(baseProps());
    const fileInput = screen.getByTestId("chat-attach-input") as HTMLInputElement;
    const click = vi.spyOn(fileInput, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Attach images" }));
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it("picked files become image chips, ride the send payload, ignore non-images and reset the picker", async () => {
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    const now = vi.spyOn(Date, "now");
    now.mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    const onSend = vi.fn();
    renderPanel(baseProps({ onSend }));
    const fileInput = screen.getByTestId("chat-attach-input") as HTMLInputElement;
    expect(screen.queryByTestId("chat-previews")).toBeNull();

    const picked = new File(["x"], "picked.png", { type: "image/png" });
    const notImage = new File(["x"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [picked, notImage] } });
    // Reset after every read, so choosing the SAME file again fires change again.
    expect(fileInput.value).toBe("");
    expect(
      screen.getByTestId("chat-previews").querySelectorAll(".vf-chat-preview"),
    ).toHaveLength(1);
    expect(screen.getByRole("img", { name: "picked.png" })).toBeInTheDocument();

    // Re-picking the same file fires the handler again (second chip).
    fireEvent.change(fileInput, { target: { files: [picked] } });
    expect(
      screen.getByTestId("chat-previews").querySelectorAll(".vf-chat-preview"),
    ).toHaveLength(2);
    now.mockRestore();

    // Leave one attachment and send with no text: the File rides onSend with
    // the same preview shape a pasted image produces.
    fireEvent.click(screen.getAllByRole("button", { name: /remove picked\.png/i })[1]!);
    expect(
      screen.getByTestId("chat-previews").querySelectorAll(".vf-chat-preview"),
    ).toHaveLength(1);
    fireEvent.click(screen.getByTestId("chat-send"));
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]?.[0]).toBe("");
    expect(onSend.mock.calls[0]?.[1]).toEqual([picked]);
    expect(onSend.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ url: "blob:preview", alt: "picked.png", mimeType: "image/png" }),
    ]);
    expect(screen.queryByTestId("chat-previews")).toBeNull();
  });

  it("locks the attach button with the composer when disabled or closed", () => {
    const { rerender } = renderPanel(baseProps({ disabled: true }));
    expect(screen.getByRole("button", { name: "Attach images" })).toBeDisabled();
    rerender(<ChatPanel {...baseProps({ status: "closed", statusMessage: "closed" })} />);
    expect(screen.getByRole("button", { name: "Attach images" })).toBeDisabled();
  });

  it("collects pasted images into previews and sends them as Files", async () => {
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
    // `send` reads the image bytes before handing over (an agent needs them),
    // so the call lands one microtask later.
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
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

  // ── chat images (vtpvatqpwnpy57usd6l9zga7), slice (a) ──────────────────

  it("renders a user message's images as N thumbnails with accessible names", () => {
    renderPanel(
      baseProps({
        messages: [
          {
            id: "u1",
            role: "user",
            // Images only — a message with nothing typed still shows what was
            // pasted, instead of the empty row it used to be.
            text: "",
            images: [
              { url: "blob:one", alt: "shot.png", mimeType: "image/png" },
              { url: "blob:two", alt: "diagram.jpg", mimeType: "image/jpeg" },
              { url: "blob:three" }, // no alt → the panel names it itself
            ],
          },
        ],
      }),
    );
    const thumbs = screen.getAllByRole("img");
    expect(thumbs).toHaveLength(3);
    for (const thumb of thumbs) expect(thumb).toHaveAccessibleName();
    expect(thumbs.map((thumb) => thumb.getAttribute("src"))).toEqual([
      "blob:one",
      "blob:two",
      "blob:three",
    ]);
    // The row lives INSIDE the user's bubble, not as a row of its own.
    const row = screen.getByTestId("chat-message-images");
    expect(row.parentElement?.classList.contains("vf-chat-bubble")).toBe(true);
    expect(document.querySelectorAll(".vf-chat-msg")).toHaveLength(1);
  });

  it("renders a message without images exactly as it did before — no image row", () => {
    const { container } = renderPanel(
      baseProps({ messages: [{ id: "u1", role: "user", text: "hello" }] }),
    );
    expect(screen.getByText("hello")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-message-images")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelectorAll(".vf-chat-bubble")).toHaveLength(1);
    // …and an empty message is still not a row at all.
    cleanup();
    const empty = renderPanel(
      baseProps({ messages: [{ id: "u2", role: "user", text: "" }] }),
    );
    expect(empty.container.querySelectorAll(".vf-chat-msg")).toHaveLength(0);
    expect(empty.container.querySelectorAll("img")).toHaveLength(0);
  });

  it("keeps the text when a message carries images AND text", () => {
    renderPanel(
      baseProps({
        messages: [
          {
            id: "u1",
            role: "user",
            text: "annotate this",
            images: [{ url: "blob:one", alt: "shot.png" }],
          },
        ],
      }),
    );
    expect(screen.getByText("annotate this")).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(1);
    // Text first, thumbnails after it — inside the same bubble.
    const bubble = screen.getByTestId("chat-message-images").parentElement;
    expect(bubble?.querySelector(".vf-chat-text")?.textContent).toBe("annotate this");
  });

  it("draws only image mime types, and a broken thumbnail removes itself", () => {
    renderPanel(
      baseProps({
        messages: [
          {
            id: "u1",
            role: "user",
            text: "files",
            images: [
              { url: "blob:png", mimeType: "image/png" },
              // Guardrail: a source that says it is not an image is not drawn
              // as one — no broken-image glyph, no hole.
              { url: "blob:pdf", mimeType: "application/pdf" },
            ],
          },
        ],
      }),
    );
    const thumbs = screen.getAllByRole("img");
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0]).toHaveAttribute("src", "blob:png");
    // Guardrail: a file that fails to load drops OUT, it does not leave a hole.
    fireEvent.error(thumbs[0]);
    expect(screen.queryByTestId("chat-message-images")).toBeNull();
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    // The message itself survives, untouched.
    expect(screen.getByText("files")).toBeInTheDocument();
  });

  it("enlarges a thumbnail on click and closes the lightbox again", () => {
    renderPanel(
      baseProps({
        messages: [
          {
            id: "u1",
            role: "user",
            text: "",
            images: [{ url: "blob:one", alt: "shot.png" }],
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("img", { name: "shot.png" }));
    const lightbox = screen.getByTestId("chat-image-lightbox");
    expect(lightbox.querySelector("img")).toHaveAttribute("src", "blob:one");
    fireEvent.click(screen.getByRole("button", { name: "Close image" }));
    expect(screen.queryByTestId("chat-image-lightbox")).toBeNull();
    // The thumbnail is still there — closing never eats the message.
    expect(screen.getByRole("img", { name: "shot.png" })).toBeInTheDocument();
  });
});

describe("ChatPanel — delivery ticks on a user message (ticket n25g60ursjbm10dhoxy9bsgb)", () => {
  const textParts = (status?: "sent" | "delivered" | "read"): ChatPart[] => [
    { kind: "text", id: "t1", role: "user", text: "run the tests", streaming: false, status },
    { kind: "text", id: "t2", role: "assistant", text: "on it", streaming: false },
  ];

  it("shows sent / delivered / read on the user row with an accessible status name", () => {
    for (const status of ["sent", "delivered", "read"] as const) {
      const { unmount } = renderPanel(baseProps({ parts: textParts(status), messages: [] }));
      const receipt = screen.getByTestId("chat-receipt");
      expect(receipt).toHaveAttribute("data-status", status);
      expect(receipt).toHaveAttribute("aria-label", `Message status: ${status}`);
      // The on-hover toolbar carries the status word (owner comment).
      expect(screen.getByTestId("chat-receipt-status")).toHaveTextContent(
        status[0].toUpperCase() + status.slice(1),
      );
      // Only the user row gets ticks.
      expect(screen.getAllByTestId("chat-receipt")).toHaveLength(1);
      // Inline with the message (ticket ngf3nazorjj7zyyz2vw1xam9): the ticks
      // live inside the message text box (estamp-style), NOT in a separate
      // footer row beneath it.
      expect(receipt.closest(".vf-chat-text")).not.toBeNull();
      expect(receipt.parentElement?.className).toBe("vf-chat-text");
      unmount();
    }
  });

  it("draws no ticks for a message without a status (assistant part)", () => {
    renderPanel(
      baseProps({
        parts: [{ kind: "text", id: "t2", role: "assistant", text: "on it", streaming: false }],
        messages: [],
      }),
    );
    expect(screen.queryByTestId("chat-receipt")).toBeNull();
  });
});

describe("ChatPanel — ONE chat activity status (ticket m3au6klfo1krjbvpbkqb5bwe)", () => {
  const reasoningThinking: ChatPart = { kind: "reasoning", id: "r1", state: "thinking" };
  const toolRunning = (name: string, state: "running" | "approval-requested" = "running"): ChatPart => ({
    kind: "tool",
    id: `c-${name}`,
    call: { toolCallId: `call-${name}`, toolName: name, args: {}, done: state !== "running" },
    state,
  });
  const approvalPart: ChatPart = {
    kind: "approval",
    id: "ap1",
    approval: { approvalId: "ap1", toolName: "bash", argsSummary: "{}" },
  };
  const streaming: ChatPart = {
    kind: "text",
    id: "t1",
    role: "assistant",
    text: "partial",
    streaming: true,
  };

  it("renders exactly ONE status/loading affordance — no second loader alongside it", () => {
    const cases: Array<{ parts: ChatPart[]; state: string; moving: string; label: string }> = [
      { parts: [reasoningThinking], state: "thinking", moving: "true", label: "thinking" },
      { parts: [toolRunning("read")], state: "working", moving: "true", label: "reading file…" },
      { parts: [toolRunning("bash", "approval-requested"), approvalPart], state: "approval", moving: "false", label: "waiting for approval" },
      { parts: [streaming], state: "writing", moving: "false", label: "writing…" },
      { parts: [], state: "idle", moving: "false", label: "" },
    ];
    for (const c of cases) {
      const { unmount } = renderPanel(baseProps({ parts: c.parts }));
      const statuses = screen.getAllByTestId("chat-activity");
      expect(statuses).toHaveLength(1);
      expect(statuses[0]).toHaveAttribute("data-state", c.state);
      expect(statuses[0]).toHaveAttribute("data-moving", c.moving);
      expect(statuses[0]).toHaveTextContent(c.label);
      // The only moving element in the whole panel: at most one dot triple,
      // and never one inside a transcript row.
      expect(document.querySelectorAll(".vf-chat-thinking").length).toBeLessThanOrEqual(1);
      expect(document.querySelectorAll('[data-testid="chat-tool-run"] .vf-chat-thinking-dot')).toHaveLength(0);
      if (c.moving === "true") {
        expect(statuses[0].querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
        expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
      } else {
        expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
      }
      unmount();
    }
  });

  it("tracks server-pushed phase transitions in the same slot (thinking → tool → approval → idle)", () => {
    const { rerender } = renderPanel(baseProps({ parts: [reasoningThinking] }));
    const slot = screen.getByTestId("chat-activity");
    expect(slot).toHaveAttribute("data-state", "thinking");

    rerender(<ChatPanel {...baseProps({ parts: [toolRunning("read")] })} />);
    expect(screen.getByTestId("chat-activity")).toBe(slot);
    expect(slot).toHaveAttribute("data-state", "working");
    expect(slot).toHaveTextContent("reading file…");

    rerender(
      <ChatPanel
        {...baseProps({ parts: [toolRunning("read", "approval-requested"), approvalPart] })}
      />,
    );
    expect(screen.getByTestId("chat-activity")).toBe(slot);
    expect(slot).toHaveAttribute("data-state", "approval");
    expect(slot).toHaveTextContent("waiting for approval");
    // Approval = the existing row, no spinner.
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(screen.getAllByTestId("chat-approval")).toHaveLength(1);

    rerender(<ChatPanel {...baseProps({ parts: [] })} />);
    expect(screen.getByTestId("chat-activity")).toBe(slot);
    expect(slot).toHaveAttribute("data-state", "idle");
    expect(slot).toBeEmptyDOMElement();
    expect(document.querySelector("#chat-panel-thinking-style")).not.toBeInTheDocument();
  });

  it("derives the same states from the legacy props path", () => {
    const activity = deriveChatActivity({
      messages: [
        {
          id: "a",
          role: "assistant",
          text: "",
          toolCalls: [{ toolCallId: "c1", toolName: "grep", args: {}, done: false }],
        },
      ],
      streamingText: "",
      approvals: [],
    });
    expect(activity).toEqual({ state: "working", label: "searching files…", moving: true });
    expect(
      deriveChatActivity({ messages: [], streamingText: "", approvals: [], thinking: true }),
    ).toEqual({ state: "thinking", label: "thinking", moving: true });
    expect(
      deriveChatActivity({
        messages: [],
        streamingText: "",
        approvals: [{ approvalId: "a", toolName: "bash", argsSummary: "{}" }],
      }),
    ).toEqual({ state: "approval", label: "waiting for approval", moving: false });
    expect(deriveChatActivity({ messages: [], streamingText: "", approvals: [] })).toEqual({
      state: "idle",
      label: "",
      moving: false,
    });
  });

  it("maps running tools to short activity verbs", () => {
    expect(activityLabelForTool("read")).toBe("reading file…");
    expect(activityLabelForTool("edit")).toBe("editing file…");
    expect(activityLabelForTool("bash")).toBe("running a command…");
    expect(activityLabelForTool("run_tests")).toBe("running tests…");
    expect(activityLabelForTool("glob")).toBe("searching files…");
    expect(activityLabelForTool("mystery")).toBe("working…");
  });

  it("keeps the reserved slot in the layout while idle (zero layout shift)", () => {
    const { rerender } = renderPanel(baseProps());
    const slot = screen.getByTestId("chat-activity");
    expect(slot).toHaveClass("vf-chat-activity");
    expect(slot).toHaveAttribute("data-state", "idle");
    rerender(<ChatPanel {...baseProps({ thinking: true })} />);
    // Same node, same place, same reserved height — only its contents change.
    expect(screen.getByTestId("chat-activity")).toBe(slot);
    expect(slot).toHaveAttribute("data-state", "thinking");
  });
});
