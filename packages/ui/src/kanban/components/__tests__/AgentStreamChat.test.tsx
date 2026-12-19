// @vitest-environment jsdom
/**
 * Agent stream panel (child 5 of the streaming-chat feature) — a thin host
 * over ChatPanel (dag86qw8bk9wp0owwesd2s1i).
 *
 * What is pinned here is what the HOST still owns: order (by the server's
 * `seq`), dedupe on replay, the honest pre-first-frame state ("nothing is
 * sent to the agent until now"), the closed state with its reason, and that
 * typing reaches the transport only while the chat is open — plus the
 * FRAME → PROP mapping (grouping → one streamingText value, the settled
 * message printed once, thinking → the pulse prop, view-only → disabled).
 * ChatPanel's own rendering is pinned in src/__tests__/ChatPanel.test.tsx;
 * the transport itself (ws local, Socket.IO hosted) is injected, so nothing
 * here pretends to be a socket.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, configure, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { AgentStreamChat, type ChatTransport, type ChatFrame } from "../AgentStreamChat";
import type { ChatImage } from "../../../ChatPanel";

/**
 * Settled-state waits, not speed waits (ticket o870o58w).
 *
 * Every `findBy*` below waits for CONTENT that a fake transport pushed
 * synchronously — it never waits for a timer, an animation or a network
 * round trip, so a longer budget cannot mask a component bug: the assertion
 * after it still pins exactly what rendered. What the 1 s Testing Library
 * default actually measured under the gate was the SCHEDULER — this file is
 * one of five lanes drawn on the same box, and `findByText("second half")`
 * failed at 1 s while the same file ran 18/18 green alone, four times over
 * (measured: the ui lane blocked a push that touched neither this file nor
 * the component). 5 s is the budget; a real regression still fails, just
 * after saying what it could not find.
 */
configure({ asyncUtilTimeout: 5_000 });

function fakeTransport() {
  let handlers:
    | {
        onFrames: (frames: ChatFrame[], nextSeq: number, open: boolean) => void;
        onClose: (reason: string) => void;
      }
    | null = null;
  const sent: string[] = [];
  /** The optional second argument — today's transport ignores it. */
  const sentImages: Array<ChatImage[] | undefined> = [];
  let closed = false;
  const transport: ChatTransport = {
    send: (text, images) => {
      sent.push(text);
      sentImages.push(images);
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
    sentImages,
    isClosed: () => closed,
    push: (frames: ChatFrame[], open = true) => handlers?.onFrames(frames, 0, open),
    closeWith: (reason: string) => handlers?.onClose(reason),
  };
}

function frame(seq: number, text: string, kind: ChatFrame["kind"] = "message"): ChatFrame {
  return { seq, at: "2026-12-06T10:00:00.000Z", kind, role: "agent", text };
}

/**
 * Every rendered transcript line, in DOM order (bubbles carry no frame attrs).
 * A system line is a transcript line too — it just renders quietly instead of
 * as the agent's bubble.
 */
function transcriptTexts(): Array<string | null> {
  return [...document.querySelectorAll(".vf-chat-text, .vf-chat-system")].map((el) => {
    // The delivery receipt is now inline INSIDE the last .vf-chat-text
    // (ticket ngf3nazorjj7zyyz2vw1xam9); it annotates the line, it is not text.
    const clone = el.cloneNode(true) as Element;
    clone.querySelectorAll('[data-testid="chat-receipt"]').forEach((n) => n.remove());
    return clone.textContent;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  // The panel now rehydrates its agent's conversation from sessionStorage
  // (j0pdujxqahbncilwyhmoa0mn), so one test's transcript would otherwise open
  // the next test's panel with history it never sent.
  sessionStorage.clear();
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
    await screen.findByText("first");
    // Frame attributes cannot ride on ChatPanel's shared bubbles, so order +
    // dedupe are asserted on the rendered transcript instead: exactly these
    // two lines, in seq order, "second" once.
    expect(transcriptTexts()).toEqual(["first", "second"]);
  });

  it("does not put the chat's own open acknowledgement in the transcript", async () => {
    // Every chat starts with a `live` status frame — the adapter saying the
    // session is attached. The header already shows it; as a message it read as
    // the agent replying with the word "live" (jrpnca2zez2vlvo4be4xcyyyz).
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "live", "status")]);
    t.push([frame(2, "reading the spec")]);
    await screen.findByText("reading the spec");
    expect(transcriptTexts()).toEqual(["reading the spec"]);

    // A status line that says something the header does not still appears —
    // as a quiet system row, not the agent's bubble.
    t.push([frame(3, "STREAM_CHAT_VIEW_ONLY", "status")]);
    const systemLine = await screen.findByTestId("chat-system-line");
    expect(systemLine).toHaveTextContent("STREAM_CHAT_VIEW_ONLY");
  });

  it("reopens on the conversation this agent already had", async () => {
    // Owner, 2026-12-10: what was sent and received must survive the panel.
    // The two content waits below carry an explicit budget: this case does two
    // round trips (render, unmount, render again) through a fake transport, and
    // Testing Library's 1 s default is what timed it out under the five-lane
    // gate (o870o58w) — the assertion, not the clock, is the test.
    const first = fakeTransport();
    const view = render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={first.transport} onClose={() => {}} />,
    );
    first.push([frame(1, "what the owner said", "user")]);
    first.push([frame(2, "what the agent answered")]);
    await screen.findByText("what the agent answered", {}, { timeout: 5_000 });
    view.unmount();

    // Reopened — a FRESH component with an empty transport, exactly what a
    // closed-then-clicked panel is. Nothing is pushed: the text is the cache.
    const second = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={second.transport} onClose={() => {}} />,
    );
    expect(screen.getByText("what the agent answered")).toBeInTheDocument();
    expect(screen.getByText("what the owner said")).toBeInTheDocument();

    // The board replays the same window on reconnect; seq dedupe means the
    // rehydrated lines are not printed twice.
    second.push([frame(1, "what the owner said", "user"), frame(2, "what the agent answered")]);
    await screen.findByText("what the agent answered", {}, { timeout: 5_000 });
    expect(transcriptTexts().filter((t) => t === "what the agent answered")).toHaveLength(1);
  }, 20_000);

  it("keeps an EARLIER chat as history when the board opens a new one", async () => {
    const first = fakeTransport();
    const view = render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={first.transport} onClose={() => {}} />,
    );
    first.push([frame(1, "the old conversation")]);
    await screen.findByText("the old conversation");
    view.unmount();

    const second = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_2" transport={second.transport} onClose={() => {}} />,
    );
    second.push([frame(1, "the new conversation")]);
    await screen.findByText("the new conversation");
    // Order is history first, then the live chat — the seq bands keep a new
    // chat's numbering from sorting into the middle of an older one.
    expect(transcriptTexts()).toEqual(["the old conversation", "the new conversation"]);
  });

  it("never shows one agent another agent's conversation", async () => {
    const first = fakeTransport();
    const view = render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={first.transport} onClose={() => {}} />,
    );
    first.push([frame(1, "private to pi-1479")]);
    await screen.findByText("private to pi-1479");
    view.unmount();

    const other = fakeTransport();
    render(
      <AgentStreamChat agent="pi-2000" chatId="chat_9" transport={other.transport} onClose={() => {}} />,
    );
    expect(screen.queryByText("private to pi-1479")).toBeNull();
    expect(screen.getByText(/nothing is sent to the agent until now/i)).toBeInTheDocument();
  });

  it("sends a typed line to the transport and clears the field", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    const input = screen.getByLabelText("Message the agent") as HTMLTextAreaElement;
    // The id and the submit type are the selectors the board's Playwright pins.
    expect(input.id).toBe("agent-stream-input");
    fireEvent.change(input, { target: { value: "run the tests" } });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toHaveAttribute("type", "submit");
    fireEvent.click(send);
    // The panel reads attachment bytes before sending, so the line lands a
    // microtask later (ticket vtpvatqpwnpy57usd6l9zga7).
    await vi.waitFor(() => expect(t.sent).toEqual(["run the tests"]));
    expect(input.value).toBe("");
  });

  // chat images (vtpvatqpwnpy57usd6l9zga7), slice (a): the wire stays
  // text-only, but the message the panel renders carries the previews it
  // already had in memory — through the echo, as `meta.images`.
  it("shows the pasted images on the message it echoes back", async () => {
    // jsdom has no object URLs — define the pair the composer uses.
    let objectUrlSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:pasted-${(objectUrlSeq += 1)}`);
    URL.revokeObjectURL = vi.fn();
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    const input = screen.getByLabelText("Message the agent") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "look at these" } });
    fireEvent.paste(input, {
      clipboardData: {
        items: [
          { kind: "file", type: "image/png", getAsFile: () => new File(["x"], "shot.png", { type: "image/png" }) },
          { kind: "file", type: "image/jpeg", getAsFile: () => new File(["y"], "diagram.jpg", { type: "image/jpeg" }) },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    // The line and its previews reach the transport together, and each preview
    // carries the BYTES (base64, "x"/"y" here): that is what makes the agent
    // able to see the screenshot rather than hear about it.
    await vi.waitFor(() => expect(t.sent).toEqual(["look at these"]));
    expect(t.sentImages.at(-1)).toEqual([
      { url: "blob:pasted-1", alt: "shot.png", mimeType: "image/png", data: "eA==" },
      { url: "blob:pasted-2", alt: "diagram.jpg", mimeType: "image/jpeg", data: "eQ==" },
    ]);
    // Before the echo there is no message to hang them on — no stray row.
    expect(screen.queryAllByRole("img")).toHaveLength(0);

    // The server echoes the user line; the previews ride onto it.
    t.push([frame(1, "look at these", "user")]);
    const thumbs = await screen.findAllByRole("img");
    expect(thumbs).toHaveLength(2);
    expect(thumbs.map((thumb) => thumb.getAttribute("src"))).toEqual([
      "blob:pasted-1",
      "blob:pasted-2",
    ]);
    expect(thumbs[0]).toHaveAccessibleName("shot.png");
    expect(screen.getByText("look at these")).toBeInTheDocument();
    // …and a text-only line still renders exactly as before.
    expect(document.querySelectorAll(".vf-chat-msg")).toHaveLength(1);
  });

  it("refuses to send after the stream closes, and prints the reason", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.closeWith("agent-gone");
    expect(await screen.findByText(/closed · agent-gone/)).toBeInTheDocument();
    const input = screen.getByLabelText("Message the agent") as HTMLTextAreaElement;
    expect(input).toBeDisabled();
    expect(input.placeholder).toBe("Chat closed");
    // Even a forced Enter key must not reach the transport.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(t.sent).toEqual([]);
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
    // Exactly ONE close button exists: the shell's — ChatPanel's own header
    // (which carries a second close button) is hidden via hideHeader.
    expect(document.querySelectorAll('[aria-label="Close chat"]')).toHaveLength(1);
    expect(document.querySelector('[data-testid="chat-close"]')).toBeNull();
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
    const input = screen.getByLabelText("Message the agent") as HTMLTextAreaElement;
    expect(input).toBeDisabled();
    expect(screen.getByTestId("chat-view-only")).toHaveTextContent(
      "view only — the agent accepts no input here",
    );
    expect(t.sent).toEqual([]);
  });

  it("renders consecutive deltas as ONE flowing block, not a line each", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "hello ", "delta"), frame(2, "from", "delta"), frame(3, " the fake model", "delta")]);
    await screen.findByText("hello from the fake model");
    // One run → ONE streamingText value: a single streaming bubble, joined.
    const streams = document.querySelectorAll('[data-testid="chat-streaming"]');
    expect(streams).toHaveLength(1);
    expect(streams[0].textContent).toBe("hello from the fake model");
  });

  it("splits the delta block at a thinking marker without leaving a thinking row", async () => {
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
    // The thinking marker ends the run: "first half" settles, "second half"
    // streams — never one glued string. The marker itself is not a row.
    expect(document.querySelector('[data-testid="chat-streaming"]')?.textContent).toBe(
      "second half",
    );
    expect(transcriptTexts()).toEqual(["first half", "second half"]);
    // Both halves are still the ONE assistant block between user messages.
    expect(document.querySelectorAll(".vf-chat-msg-assistant")).toHaveLength(1);
  });

  it("shows a live thinking status as an animated indicator that settles once text follows", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "thinking", "status")]);
    // The ONE status element carries the phase (ticket m3au6klfo1krjbvpbkqb5bwe).
    const live = await screen.findByTestId("chat-activity");
    expect(live).toHaveAttribute("data-state", "thinking");
    expect(live).toHaveAttribute("data-moving", "true");
    expect(live).toHaveTextContent("thinking");
    expect(live.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);
    // The one injected <style> carries the keyframes the dots animate with
    // (ChatPanel owns the pulse now — dag86qw8bk9wp0owwesd2s1i).
    expect(document.getElementById("chat-panel-thinking-style")?.textContent).toContain(
      "@keyframes chat-panel-thinking",
    );
    // While newest, the thinking status is CONSUMED by the status line — it is
    // not a transcript row of its own.
    expect(transcriptTexts()).toEqual([]);

    // The reply starts → the pulse settles and leaves NO leftover
    // "thinking" row behind (owner, 2026-12-19); the caret is the moving part.
    t.push([frame(2, "Hi there", "delta")]);
    await screen.findByText("Hi there");
    const writing = screen.getByTestId("chat-activity");
    expect(writing).toHaveAttribute("data-state", "writing");
    expect(writing).toHaveAttribute("data-moving", "false");
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(document.getElementById("chat-panel-thinking-style")).toBeNull();
    expect(transcriptTexts()).toEqual(["Hi there"]);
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
    // The settled message keeps the row, the run it repeats is dropped: one
    // copy, and it is SETTLED (no streaming caret left behind).
    expect(screen.getAllByText("Hi there.")).toHaveLength(1);
    expect(document.querySelector('[data-testid="chat-streaming"]')).toBeNull();
  });

  it("does not draw a bubble for the adapter's empty settle frame", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    // The local adapter (pi-rpc.ts) settles with an EMPTY message on purpose:
    // it marks the boundary without repeating the text. A boundary is not a
    // response — mounting a bubble for it is exactly the blank agent row the
    // owner reported (ticket mz16a1mfwhpb3xgvvt67jwnt).
    t.push([frame(1, "Hi there.", "delta"), frame(2, "", "message")]);
    await screen.findByText("Hi there.");
    expect(document.querySelectorAll(".vf-chat-msg-assistant")).toHaveLength(1);
    expect(document.querySelector('[data-testid="chat-streaming"]')).toBeNull();
  });

  it("folds a close frame from a batch into the panel's closed status", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([frame(1, "bye", "message"), frame(2, "agent-gone", "close")]);
    expect(await screen.findByText(/closed · agent-gone/)).toBeInTheDocument();
    expect(screen.getByLabelText("Message the agent")).toBeDisabled();
    // The close frame is a status, not a transcript line.
    expect(transcriptTexts()).toEqual(["bye"]);
  });

  it("settles a finished tool call — one done row, no lingering running pulse (ticket p45tsuaq4udb9fhc8wi00ldz)", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    const toolFrame = (
      seq: number,
      callId: string,
      status: "running" | "ok" | "error",
      name = "bash",
    ): ChatFrame => ({
      seq,
      at: "2026-12-19T10:00:00.000Z",
      kind: "tool",
      role: "agent",
      tool: { name, callId, status },
    });

    // A genuinely running call moves the ONE status line, never a second pulse …
    t.push([toolFrame(1, "call_1", "running")]);
    const run = await screen.findByTestId("chat-tool-run");
    expect(run).toHaveAttribute("data-running", "true");
    expect(run.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    const activity = screen.getByTestId("chat-activity");
    expect(activity).toHaveAttribute("data-state", "working");
    expect(activity).toHaveTextContent("running a command…");
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(3);

    // …and its end frame settles the SAME call: no running row survives.
    t.push([toolFrame(2, "call_1", "ok")]);
    await waitFor(() =>
      expect(screen.getByTestId("chat-tool-run")).toHaveAttribute("data-running", "false"),
    );
    const settled = screen.getByTestId("chat-tool-run");
    expect(settled).toHaveAttribute("data-state", "output");
    expect(screen.getByTestId("chat-activity")).toHaveAttribute("data-state", "idle");
    expect(document.querySelectorAll(".vf-chat-thinking-dot")).toHaveLength(0);
    expect(settled).toHaveTextContent("bash");
    expect(settled.textContent).not.toContain("×2");
    fireEvent.click(settled.querySelector("button")!);
    const cards = screen.getAllByTestId("chat-tool-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute("data-done", "true");
    expect(cards[0]).toHaveTextContent("done");
  });
});

describe("AgentStreamChat — delivery ticks from server receipts", () => {
  const receipt = (
    seq: number,
    forSeq: number,
    status: "sent" | "delivered" | "read",
  ): ChatFrame => ({
    seq,
    at: "2026-12-19T10:00:00.000Z",
    kind: "receipt",
    role: "system",
    receipt: { forSeq, status },
  });
  const userFrame = (seq: number, text: string): ChatFrame => ({
    seq,
    at: "2026-12-19T10:00:00.000Z",
    kind: "user",
    role: "user",
    text,
  });

  it("shows sent, then delivered, then read as receipts arrive — never as a transcript line", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    t.push([userFrame(1, "run the tests"), receipt(2, 1, "sent")]);
    const tick = await screen.findByTestId("chat-receipt");
    expect(tick).toHaveAttribute("data-status", "sent");
    expect(transcriptTexts()).toEqual(["run the tests"]);

    t.push([receipt(3, 1, "delivered")]);
    await screen.findByTestId("chat-receipt");
    expect(screen.getByTestId("chat-receipt")).toHaveAttribute("data-status", "delivered");

    t.push([receipt(4, 1, "read")]);
    expect(await screen.findByLabelText("Message status: read")).toBeInTheDocument();
    expect(screen.getByTestId("chat-receipt")).toHaveAttribute("data-status", "read");
    // Still one user line and no receipt row.
    expect(transcriptTexts()).toEqual(["run the tests"]);
  });

  it("replays the same final tick state on a fresh join (reload-safe)", async () => {
    const t = fakeTransport();
    render(
      <AgentStreamChat agent="pi-1479" chatId="chat_1" transport={t.transport} onClose={() => {}} />,
    );
    // A full replay from since=0: line + all receipts in order.
    t.push([
      userFrame(1, "hi"),
      receipt(2, 1, "sent"),
      receipt(3, 1, "delivered"),
      receipt(4, 1, "read"),
    ]);
    const tick = await screen.findByTestId("chat-receipt");
    expect(tick).toHaveAttribute("data-status", "read");
    expect(transcriptTexts()).toEqual(["hi"]);
  });
});
