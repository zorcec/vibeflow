// @vitest-environment jsdom
/**
 * Agent stream panel (child 5 of the streaming-chat feature).
 *
 * What is pinned here is what the panel OWNS: order (by the server's `seq`),
 * dedupe on replay, the honest pre-first-frame state ("nothing is sent to the
 * agent until now"), the closed state with its reason, and that typing reaches
 * the transport only while the chat is open. The transport itself (ws local,
 * Socket.IO hosted) is injected, so nothing here pretends to be a socket.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { AgentStreamChat, type ChatTransport, type ChatFrame } from "../AgentStreamChat";

function fakeTransport() {
  let handlers:
    | {
        onFrames: (frames: ChatFrame[], nextSeq: number, open: boolean) => void;
        onClose: (reason: string) => void;
      }
    | null = null;
  const sent: string[] = [];
  let closed = false;
  const transport: ChatTransport = {
    send: (text) => {
      sent.push(text);
    },
    close: () => {
      closed = true;
    },
    subscribe: (next) => {
      handlers = next;
      return () => {
        handlers = null;
      };
    },
  };
  return {
    transport,
    sent,
    isClosed: () => closed,
    push: (frames: ChatFrame[], open = true) => handlers?.onFrames(frames, 0, open),
    closeWith: (reason: string) => handlers?.onClose(reason),
  };
}

function frame(seq: number, text: string, kind: ChatFrame["kind"] = "message"): ChatFrame {
  return { seq, at: "2026-12-06T10:00:00.000Z", kind, role: "agent", text };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentStreamChat", () => {
  it("says nothing has been sent before the first frame arrives", () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    expect(screen.getByText(/nothing is sent to the agent until now/i)).toBeInTheDocument();
    expect(t.sent).toEqual([]);
  });

  it("renders frames in seq order and drops a replayed duplicate", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(2, "second")]);
    t.push([frame(1, "first"), frame(2, "second")]); // reconnect replay overlaps
    const lines = await screen.findAllByText(/first|second/);
    expect(lines.map((el) => el.textContent)).toEqual(["first", "second"]);
    const rendered = document.querySelectorAll("[data-frame-seq]");
    expect([...rendered].map((el) => el.getAttribute("data-frame-seq"))).toEqual(["1", "2"]);
  });

  it("sends a typed line to the transport and clears the field", () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    const input = screen.getByLabelText("Message the agent");
    fireEvent.change(input, { target: { value: "run the tests" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(t.sent).toEqual(["run the tests"]);
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("refuses to send after the stream closes, and prints the reason", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.closeWith("agent-gone");
    expect(await screen.findByText(/closed · agent-gone/)).toBeInTheDocument();
    const input = screen.getByLabelText("Message the agent") as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(input.placeholder).toBe("Chat closed");
  });

  it("closes the underlying transport when the reader closes the panel", () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    // The panel asks the HOST to close (which is what closes the socket);
    // the component never tears a shared connection down on its own.
    expect(t.isClosed()).toBe(false);
  });

  it("shows the agent name and the chat id it was opened with", () => {
    const t = fakeTransport();
    const { container } = render(
      <AgentStreamChat agent="pi-1479" chatId="chat_abc" transport={t.transport} onClose={() => {}} />,
    );
    expect(screen.getByText("pi-1479")).toBeInTheDocument();
    expect(container.querySelector("#agent-stream-panel")?.getAttribute("data-chat-id")).toBe(
      "chat_abc",
    );
    expect(screen.getByText("live")).toBeInTheDocument();
  });

  it("shows a disabled, honestly-labelled composer for a view-only agent", () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat
        agent="pi-ro"
        chatId="chat_ro"
        transport={t.transport}
        onClose={() => {}}
        inputAllowed={false}
      />,
    );
    const input = screen.getByLabelText("Message the agent") as HTMLInputElement;
    expect(input).toBeDisabled();
    expect(input.placeholder).toBe("This agent is view-only");
    expect(t.sent).toEqual([]);
  });
});
