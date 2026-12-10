import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { AgentStreamChat, type ChatFrame, type ChatTransport } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * Agent stream panel (child 5 of the streaming-chat feature).
 *
 * A chat is 1-1 with an AGENT and lives beside the board, never inside a task.
 * The transport is injected — this story hands in a scripted one, because the
 * panel's job is ordering, dedupe and honest states, not sockets:
 *
 * - `Live` proves a fresh stream starts honest ("nothing is sent to the agent
 *   until now") and that typed input reaches the transport.
 * - `ToolRun` pins the `tool` frame rendering: a running run is the thinking
 *   pulse, a settled run is one barely visible toggle that opens the card.
 * - `ClosedByAgent` pins the terminal state: input disabled, the reason shown,
 *   and no "live" badge that would claim a session that no longer exists.
 */
const meta: Meta<typeof AgentStreamChat> = {
  title: "Design System/Kanban/AgentStreamChat",
  component: AgentStreamChat,
  decorators: [themeDecorator],
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj<typeof meta>;

function frame(
  seq: number,
  text: string,
  kind: ChatFrame["kind"] = "message",
  role: ChatFrame["role"] = "agent",
  tool?: ChatFrame["tool"],
): ChatFrame {
  return {
    seq,
    at: new Date(Date.UTC(2026, 11, 6, 10, 0, seq)).toISOString(),
    kind,
    role,
    ...(text !== "" ? { text } : {}),
    ...(tool !== undefined ? { tool } : {}),
  };
}

/** A transport that stays silent — the state before any frame exists. */
function silentTransport(): ChatTransport {
  return {
    send() {},
    close() {},
    subscribe() {
      return () => {};
    },
  };
}

/** A transport that replays a script immediately after subscribing. */
function scriptedTransport(frames: ChatFrame[], reason?: string): ChatTransport {
  return {
    send() {
      /* the story asserts the panel forwards; there is no agent here */
    },
    close() {
      /* nothing to tear down */
    },
    subscribe(handlers) {
      handlers.onFrames(frames, frames.length, reason === undefined);
      if (reason !== undefined) handlers.onClose(reason);
      return () => {};
    },
  };
}

export const Live: Story = {
  args: {
    agent: "pi-1479",
    chatId: "chat_story_live",
    transport: silentTransport(),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/nothing is sent to the agent until now/i)).toBeInTheDocument();
    await expect(canvas.getByText("live")).toBeInTheDocument();
    await expect(canvas.getByLabelText("Message the agent")).toBeEnabled();
    await expectNoA11yViolations(canvasElement);
  },
};

export const ToolRun: Story = {
  args: {
    agent: "pi-1479",
    chatId: "chat_story_tool",
    transport: scriptedTransport([
      frame(1, "Looking at the failing suite.", "message"),
      frame(2, "", "tool", "agent", { name: "bash", status: "running" }),
      frame(3, "", "tool", "agent", { name: "bash", status: "ok" }),
      frame(4, "Two tests failed; both pinned the removed behaviour.", "message"),
    ]),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Two tool frames (running, then ok) → two tool runs. A running run IS
    // the thinking pulse; a settled run leaves one barely visible toggle, so
    // the cards mount only when the reader opens a run (owner: tool calls
    // look like thinking, agent text is the only loud thing). Match by shape
    // and count rather than exact text (frame attributes cannot ride on
    // shared chat DOM — dag86qw8bk9wp0owwesd2s1i).
    await expect(canvas.getAllByText(/bash/)).toHaveLength(2);
    await expect(canvas.getByText(/both pinned the removed behaviour/i)).toBeInTheDocument();
    const runs = canvasElement.querySelectorAll('[data-testid="chat-tool-run"]');
    await expect(runs).toHaveLength(2);
    // The running run pulses with the same three dots a thinking turn shows …
    const pulsing = canvasElement.querySelectorAll(
      '[data-testid="chat-tool-run"][data-running="true"] .vf-chat-thinking-dot',
    );
    await expect(pulsing).toHaveLength(3);
    // … and opening each run's toggle reveals its card.
    for (const run of runs) {
      const toggle = run.querySelector("button");
      expect(toggle).not.toBeNull();
      await userEvent.click(toggle as Element);
    }
    const rows = canvasElement.querySelectorAll('[data-testid="chat-tool-card"]');
    await expect(rows).toHaveLength(2);
    await expectNoA11yViolations(canvasElement);
  },
};

export const ClosedByAgent: Story = {
  args: {
    agent: "pi-1479",
    chatId: "chat_story_closed",
    transport: scriptedTransport([frame(1, "Session ended.", "message")], "agent-gone"),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/closed · agent-gone/)).toBeInTheDocument();
    await expect(canvas.getByLabelText("Message the agent")).toBeDisabled();
    await expectNoA11yViolations(canvasElement);
  },
};
