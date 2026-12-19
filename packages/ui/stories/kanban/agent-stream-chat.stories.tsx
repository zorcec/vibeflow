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
 *   pulse, and repeating calls of one tool collapse into one counter line.
 * - `ToolRunSettled` pins the lifecycle pairing (ticket p45tsuaq4udb9fhc8wi00ldz):
 *   a tool's `running` start and `ok` end frames sharing a `callId` are ONE
 *   settled call — one barely visible toggle that opens into a done card.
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
      // TWO parallel calls of the SAME tool, both still running: one run,
      // named by its size, pulsing until both settle.
      frame(2, "", "tool", "agent", {
        name: "bash",
        callId: "call_1",
        status: "running",
      }),
      frame(3, "", "tool", "agent", {
        name: "bash",
        callId: "call_2",
        status: "running",
      }),
      frame(4, "Two tests failed; both pinned the removed behaviour.", "message"),
    ]),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Two CONSECUTIVE tool frames are ONE run now (the parts model groups
    // them, iq4q4j72bexmofkzmueiq6wc): the run says how many calls it holds,
    // pulses while any of them is unfinished, and stays collapsed until the
    // reader opens it.
    // TWO calls of the SAME tool are ONE line with a counter (owner,
    // 2026-12-10: "show repeated tool calls all inlined, do not repeat").
    await expect(canvas.getByText(/bash ×2/i)).toBeInTheDocument();
    await expect(canvas.getByText(/both pinned the removed behaviour/i)).toBeInTheDocument();
    const runs = canvasElement.querySelectorAll('[data-testid="chat-tool-run"]');
    await expect(runs).toHaveLength(1);
    // No per-call card until asked, and the run carries the state vocabulary.
    await expect(canvasElement.querySelectorAll('[data-testid="chat-tool-card"]')).toHaveLength(0);
    await expect(runs[0].getAttribute("data-state")).toBe("running");
    // The ONE moving indicator is the activity status line, never the run row
    // (ticket m3au6klfo1krjbvpbkqb5bwe): three dots there, zero here.
    const activity = canvasElement.querySelector('[data-testid="chat-activity"]');
    await expect(activity?.getAttribute("data-state")).toBe("working");
    await expect(activity?.textContent).toContain("running a command…");
    await expect(activity?.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
    await expect(
      canvasElement.querySelectorAll('[data-testid="chat-tool-run"] .vf-chat-thinking-dot'),
    ).toHaveLength(0);
    // … and opening the run reveals every call in it.
    await userEvent.click(runs[0].querySelector("button") as Element);
    const rows = canvasElement.querySelectorAll('[data-testid="chat-tool-card"]');
    await expect(rows).toHaveLength(2);
    await expectNoA11yViolations(canvasElement);
  },
};

export const ToolRunSettled: Story = {
  args: {
    // A fresh agent name: the transcript cache is per agent, and `ToolRun`
    // just wrote bash ×2 into the shared browser storage for `pi-1479`.
    agent: "pi-1479-tools", 
    chatId: "chat_story_tool_settled",
    transport: scriptedTransport([
      frame(1, "Reading the file.", "message"),
      // The real pi shape: start (`running`) + end (`ok`) for ONE call id.
      frame(2, "", "tool", "agent", {
        name: "bash",
        callId: "call_9",
        status: "running",
      }),
      frame(3, "", "tool", "agent", {
        name: "bash",
        callId: "call_9",
        status: "ok",
      }),
    ]),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Start and end settle into ONE call — no doubled counter, no lingering
    // running pulse (ticket p45tsuaq4udb9fhc8wi00ldz).
    const runs = canvasElement.querySelectorAll('[data-testid="chat-tool-run"]');
    await expect(runs).toHaveLength(1);
    await expect(canvas.getByText("bash")).toBeInTheDocument();
    await expect(canvas.queryByText(/bash ×2/i)).toBeNull();
    await expect(runs[0].getAttribute("data-running")).toBe("false");
    await expect(runs[0].getAttribute("data-state")).toBe("output");
    await expect(
      canvasElement.querySelectorAll('[data-testid="chat-tool-run"] .vf-chat-thinking-dot'),
    ).toHaveLength(0);
    await expect(
      canvasElement.querySelector('[data-testid="chat-activity"]')?.getAttribute("data-state"),
    ).toBe("idle");
    await userEvent.click(runs[0].querySelector("button") as Element);
    const rows = canvasElement.querySelectorAll('[data-testid="chat-tool-card"]');
    await expect(rows).toHaveLength(1);
    await expect(rows[0].getAttribute("data-done")).toBe("true");
    await expect(rows[0].textContent).toContain("done");
    await expectNoA11yViolations(canvasElement);
  },
};

export const DeliveryTicks: Story = {
  args: {
    agent: "pi-1479",
    chatId: "chat_story_ticks",
    transport: scriptedTransport([
      frame(1, "sent line", "user", "user"),
      {
        seq: 2,
        at: new Date(Date.UTC(2026, 11, 6, 10, 0, 2)).toISOString(),
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 1, status: "sent" },
      },
      frame(3, "delivered line", "user", "user"),
      {
        seq: 4,
        at: new Date(Date.UTC(2026, 11, 6, 10, 0, 4)).toISOString(),
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 3, status: "delivered" },
      },
      frame(5, "read line", "user", "user"),
      {
        seq: 6,
        at: new Date(Date.UTC(2026, 11, 6, 10, 0, 6)).toISOString(),
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 5, status: "read" },
      },
      frame(7, "All three lines were received.", "message"),
    ]),
    onClose: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ticks = [...canvasElement.querySelectorAll('[data-testid="chat-receipt"]')].map((el) =>
      el.getAttribute("data-status"),
    );
    await expect(ticks).toEqual(["sent", "delivered", "read"]);
    // The status word is the on-hover toolbar; the accessible name carries it
    // without hovering (owner: "to the ticks add the on hover toolbar with the status").
    await expect(canvasElement.querySelectorAll('[data-testid="chat-receipt-status"]')).toHaveLength(
      3,
    );
    await expect(canvasElement.querySelector('[data-testid="chat-receipt"][data-status="read"]')).toHaveAttribute(
      "aria-label",
      "Message status: read",
    );
    // Inline with the message (ticket ngf3nazorjj7zyyz2vw1xam9): every tick
    // sits inside the user line's `.vf-chat-text` box, never a footer row.
    const receipts = [...canvasElement.querySelectorAll('[data-testid="chat-receipt"]')];
    await expect(receipts.every((el) => el.closest(".vf-chat-text") !== null)).toBe(true);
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
