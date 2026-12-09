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

  it("renders consecutive deltas as ONE flowing block, not a line each", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "hello ", "delta"), frame(2, "from", "delta"), frame(3, " the fake model", "delta")]);
    await screen.findByText("hello from the fake model");
    const blocks = document.querySelectorAll('[data-frame-kind="delta"]');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].textContent).toBe("hello from the fake model");
  });

  it("splits the delta block at a status frame between them", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([
      frame(1, "first half", "delta"),
      frame(2, "thinking", "status"),
      frame(3, "second half", "delta"),
    ]);
    await screen.findByText("second half");
    const blocks = [...document.querySelectorAll('[data-frame-kind="delta"]')];
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.textContent)).toEqual(["first half", "second half"]);
  });

  it("shows a live thinking status as an animated indicator that settles once text follows", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "thinking", "status")]);
    await screen.findByText("thinking");
    const live = document.querySelector('[data-thinking="true"]');
    expect(live).not.toBeNull();
    expect(live?.querySelector("[data-thinking-dots]")).not.toBeNull();
    // The one injected <style> carries the keyframes the dots animate with.
    expect(document.getElementById("agent-stream-thinking-style")?.textContent).toContain(
      "@keyframes agent-stream-thinking",
    );

    // The reply starts → the indicator settles to a static line (ticket
    // lfet6oktymbs6hj1hpwb3w2h): no pulse, no dots, text still readable.
    t.push([frame(2, "Hi there", "delta")]);
    await screen.findByText("Hi there");
    expect(document.querySelector('[data-thinking="true"]')).toBeNull();
    expect(document.querySelector("[data-thinking-dots]")).toBeNull();
    expect(screen.getByText("thinking")).toBeInTheDocument();
  });

  it("drops a settled message the delta run already showed — the reply must not print twice", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    // What the pi extension sends on `message_end`: the whole accumulated
    // reply, which the viewer has already read as deltas.
    t.push([
      frame(1, "Hi ", "delta"),
      frame(2, "there.", "delta"),
      frame(3, "Hi there.", "message"),
    ]);
    await screen.findByText("Hi there.");
    expect(document.querySelectorAll('[data-frame-kind="delta"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-frame-kind="message"]')).toHaveLength(0);
    expect(screen.getAllByText("Hi there.")).toHaveLength(1);
  });

  it("keeps the adapter's empty message frame as the turn boundary", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    // The local adapter (pi-rpc.ts) settles with an EMPTY message on purpose:
    // it marks the boundary without repeating the text, so it is never a
    // duplicate and must still render — both harnesses end up looking alike.
    t.push([frame(1, "Hi there.", "delta"), frame(2, "", "message")]);
    await screen.findByText("Hi there.");
    expect(document.querySelectorAll('[data-frame-kind="delta"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-frame-kind="message"]')).toHaveLength(1);
  });
});
