/**
 * framesToParts — the chat's rendering contract as data (ticket
 * iq4q4j72bexmofkzmueiq6wc; owner-approved adoption of the shadcn AI Elements
 * `Tool`/`Reasoning` pattern as a typed model).
 *
 * Every rule in `chatParts.ts`'s header is pinned here, because the parts ARE
 * the transcript: two hosts that render from these parts cannot disagree about
 * what a tool call was doing, whether a reply is still streaming, or which call
 * an approval belongs to.
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_CLOSED,
  EMPTY_SILENT,
  EMPTY_WAITING,
  framesToParts,
  groupFrames,
  type ChatPart,
  type FramesToPartsOptions,
} from "../shared/chatParts";
import type { ChatFrame } from "../AgentStreamChat";

const at = "2026-12-10T10:00:00.000Z";

function frame(seq: number, kind: ChatFrame["kind"], extra: Partial<ChatFrame> = {}): ChatFrame {
  return { seq, at, kind, role: "agent", ...extra } as ChatFrame;
}
const delta = (seq: number, text: string) => frame(seq, "delta", { text });

/** The minimal options a settled, live chat needs. */
const base = (over: Partial<FramesToPartsOptions> = {}): FramesToPartsOptions => ({
  waiting: false,
  closedReason: null,
  approvals: [],
  ...over,
});

const kinds = (parts: ChatPart[]) => parts.map((part) => part.kind);
const textOf = (part: ChatPart | undefined) =>
  part !== undefined && part.kind === "text" ? part : undefined;
const stateOf = (part: ChatPart | undefined) =>
  part !== undefined && part.kind === "tool" ? part.state : undefined;

describe("framesToParts — text", () => {
  it("merges a run of deltas into ONE streaming text part", () => {
    const parts = framesToParts([delta(1, "hello "), delta(2, "there")], base());
    expect(kinds(parts)).toEqual(["text"]);
    expect(parts[0]).toMatchObject({ role: "assistant", text: "hello there", streaming: true });
  });

  it("drops the run a settling message repeats — the reply prints once", () => {
    // pi ends a turn with the whole accumulated reply. The viewer already read
    // it as deltas, so the settled MESSAGE is the persistent copy and the run
    // it repeats is dropped (dag86qw8bk9wp0owwesd2s1i).
    const parts = framesToParts(
      [delta(1, "hello "), delta(2, "there"), frame(3, "message", { text: "hello there" })],
      base(),
    );
    expect(kinds(parts)).toEqual(["text"]);
    expect(textOf(parts[0])).toMatchObject({ text: "hello there", streaming: false });
    expect(parts.filter((part) => part.kind === "text")).toHaveLength(1);
  });

  it("keeps a message that does NOT repeat the run", () => {
    const parts = framesToParts([delta(1, "part"), frame(2, "message", { text: "whole" })], base());
    expect(parts.map((part) => (part.kind === "text" ? part.text : ""))).toEqual(["part", "whole"]);
  });

  it("marks a user frame as the user's, settled", () => {
    const parts = framesToParts([frame(1, "user", { text: "run the tests" })], base());
    expect(parts[0]).toMatchObject({ kind: "text", role: "user", streaming: false });
  });

  // chat images (vtpvatqpwnpy57usd6l9zga7): `meta.images` is the OPTIONAL
  // attachment data on an echoed user line — slice (a) stamps it locally,
  // slice (b) gets it from the upload endpoint. Absent = today's part.
  it("carries a frame's meta.images onto the text part", () => {
    const parts = framesToParts(
      [
        frame(1, "user", {
          text: "look at this",
          meta: { images: [{ url: "blob:one", alt: "shot.png", mimeType: "image/png" }] },
        }),
      ],
      base(),
    );
    expect(textOf(parts[0])).toMatchObject({ role: "user", text: "look at this" });
    expect(textOf(parts[0])?.images).toEqual([
      { url: "blob:one", alt: "shot.png", mimeType: "image/png" },
    ]);
  });

  it("leaves a frame without meta.images as the text-only part it was", () => {
    const part = textOf(framesToParts([frame(1, "user", { text: "hi" })], base())[0]);
    expect(part?.images).toBeUndefined();
  });

  it("drops malformed meta.images entries instead of handing them to the renderer", () => {
    const parts = framesToParts(
      [
        frame(1, "user", {
          text: "files",
          meta: {
            images: [
              { url: "" }, // no url
              { alt: "url-less" },
              "blob:not-an-object",
              { url: "blob:ok", mimeType: 42 }, // bad field type, url still good
              { url: "blob:two", alt: "second.png" },
            ],
          },
        }),
      ],
      base(),
    );
    expect(textOf(parts[0])?.images).toEqual([
      { url: "blob:ok" },
      { url: "blob:two", alt: "second.png" },
    ]);
  });

  it("dedupes a replayed seq and never re-orders", () => {
    const ordered = framesToParts(
      [delta(2, "second"), delta(1, "first")].sort((a, b) => a.seq - b.seq).concat(delta(2, "second")),
      base(),
    );
    expect(textOf(ordered[0])?.text).toBe("firstsecond");
    // First occurrence wins even when handed out of order.
    const replay = framesToParts([delta(1, "one"), delta(1, "ONE")], base());
    expect(textOf(replay[0])?.text).toBe("one");
  });
});

describe("framesToParts — tools and the AI Elements state vocabulary", () => {
  const tool = (
    seq: number,
    name: string,
    status: "running" | "ok" | "error",
    extra: { callId?: string; detail?: string } = {},
  ) => frame(seq, "tool", { tool: { name, status, ...extra } });
  const toolParts = (parts: ChatPart[]) =>
    parts.flatMap((part) => (part.kind === "tool" ? [part] : []));

  it("derives running / output / error from the lifecycle frames", () => {
    const running = framesToParts([tool(1, "bash", "running", { callId: "c1" })], base());
    expect(toolParts(running).map(stateOf)).toEqual(["running"]);
    expect(toolParts(running)[0]?.call.done).toBe(false);

    const ok = framesToParts(
      [
        tool(1, "bash", "running", { callId: "c1" }),
        tool(2, "bash", "ok", { callId: "c1" }),
      ],
      base(),
    );
    expect(toolParts(ok).map(stateOf)).toEqual(["output"]);
    expect(toolParts(ok)[0]?.call.done).toBe(true);

    const failed = framesToParts(
      [
        tool(1, "bash", "running", { callId: "c1" }),
        tool(2, "bash", "error", { callId: "c1" }),
      ],
      base(),
    );
    expect(toolParts(failed).map(stateOf)).toEqual(["error"]);
    expect(toolParts(failed)[0]?.call.isError).toBe(true);
  });

  it("pairs a finished tool with its start frame by callId into ONE call (ticket p45tsuaq4udb9fhc8wi00ldz)", () => {
    // The screenshot bug: pi emits a `running` frame on tool_execution_start
    // and an `ok` frame on tool_execution_end; rendered as two rows the start
    // stayed "running" forever and every finished tool showed up twice.
    const parts = framesToParts(
      [
        tool(1, "ctx_execute", "running", { callId: "call_1" }),
        tool(2, "bash", "running", { callId: "call_2" }),
        tool(3, "ctx_execute", "ok", { callId: "call_1" }),
        tool(4, "bash", "ok", { callId: "call_2" }),
      ],
      base(),
    );
    const calls = toolParts(parts);
    expect(calls).toHaveLength(2);
    expect(calls.map((part) => part.call.toolCallId)).toEqual(["call_1", "call_2"]);
    expect(calls.map((part) => part.call.done)).toEqual([true, true]);
    expect(calls.map(stateOf)).toEqual(["output", "output"]);
  });

  it("resolves parallel calls of the SAME tool by callId when they finish out of order", () => {
    const parts = framesToParts(
      [
        tool(1, "bash", "running", { callId: "a" }),
        tool(2, "bash", "running", { callId: "b" }),
        tool(3, "bash", "error", { callId: "b", detail: "b failed" }),
        tool(4, "bash", "ok", { callId: "a" }),
      ],
      base(),
    );
    const calls = toolParts(parts);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.call).toMatchObject({ toolCallId: "a", done: true, isError: false });
    expect(calls[1]?.call).toMatchObject({ toolCallId: "b", done: true, isError: true });
    expect(calls[1]?.call.args).toBe("b failed");
    expect(calls.map(stateOf)).toEqual(["output", "error"]);
  });

  it("pairs legacy frames with no callId by tool name (old harness, replay)", () => {
    const parts = framesToParts(
      [
        tool(1, "bash", "running"),
        tool(2, "bash", "running"),
        tool(3, "bash", "ok"),
        tool(4, "bash", "ok"),
      ],
      base(),
    );
    const calls = toolParts(parts);
    expect(calls).toHaveLength(2);
    expect(calls.map((part) => part.call.done)).toEqual([true, true]);
    expect(calls.map(stateOf)).toEqual(["output", "output"]);
  });

  it("keeps an orphan end frame as a settled call (ring replay trimmed its start)", () => {
    const parts = framesToParts([tool(1, "bash", "ok")], base());
    const calls = toolParts(parts);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.call.done).toBe(true);
    expect(calls[0]?.state).toBe("output");
  });

  it("a genuine running call stays running until its end frame lands", () => {
    const before = framesToParts([tool(1, "bash", "running", { callId: "c1" })], base());
    expect(toolParts(before).map(stateOf)).toEqual(["running"]);
    expect(toolParts(before)[0]?.call.done).toBe(false);

    const after = framesToParts(
      [
        tool(1, "bash", "running", { callId: "c1" }),
        delta(2, "still working"),
        tool(3, "bash", "ok", { callId: "c1" }),
      ],
      base(),
    );
    expect(toolParts(after).map(stateOf)).toEqual(["output"]);
  });

  it("stamps the MOST RECENT call of a name with its pending approval", () => {
    const parts = framesToParts(
      [
        frame(1, "tool", { tool: { name: "bash", status: "ok" } }),
        frame(2, "tool", { tool: { name: "bash", status: "running" } }),
      ],
      base({ approvals: [{ approvalId: "ap1", toolName: "bash", argsSummary: "{}" }] }),
    );
    const states = parts.filter((part) => part.kind === "tool").map(stateOf);
    expect(states).toEqual(["output", "approval-requested"]);
    // …and the approval rides along as a part, for the card.
    expect(kinds(parts).at(-1)).toBe("approval");
  });

  it("lets a denial win over everything — the call never ran", () => {
    const parts = framesToParts([frame(1, "tool", { tool: { name: "write", status: "running" } })], base({
      deniedApprovals: [{ approvalId: "ap2", toolName: "write", argsSummary: "{}" }],
    }));
    expect(stateOf(parts[0])).toBe("denied");
    // A denied approval must NOT offer its buttons again.
    expect(kinds(parts)).not.toContain("approval");
  });

  it("ignores a tool frame with no payload", () => {
    expect(kinds(framesToParts([frame(1, "tool")], base()))).toEqual([]);
  });
});

describe("framesToParts — reasoning", () => {
  it("turns a thinking phase into ONE reasoning part and NO transcript line", () => {
    // Two markers can arrive for one phase (batched deltas); two "thinking"
    // transcript lines is exactly the noise the part exists to avoid — and a
    // finished phase must leave no `thinking` status row behind either
    // (owner, 2026-12-19: one assistant block between two user messages).
    const parts = framesToParts(
      [frame(1, "status", { text: "thinking" }), frame(2, "status", { text: "thinking" }), delta(3, "answer")],
      base(),
    );
    const reasoning = parts.filter((part) => part.kind === "reasoning");
    expect(reasoning).toHaveLength(1);
    expect(reasoning[0]).toMatchObject({ state: "done" });
    expect(kinds(parts)).toEqual(["reasoning", "text"]);
  });

  it("leaves the newest marker to the pulse (no duplicate line)", () => {
    const parts = framesToParts([frame(1, "status", { text: "thinking" })], base());
    expect(kinds(parts)).toEqual(["reasoning"]);
    expect(parts[0]).toMatchObject({ state: "thinking" });
  });

  it("ends the thinking phase when a tool frame follows", () => {
    const parts = framesToParts(
      [
        frame(1, "status", { text: "thinking" }),
        frame(2, "tool", { tool: { name: "bash", status: "running" } }),
      ],
      base(),
    );
    const reasoning = parts.filter((part) => part.kind === "reasoning");
    expect(reasoning).toHaveLength(1);
    expect(reasoning[0]).toMatchObject({ state: "done" });
  });

  it("carries reasoning text when a harness sends it", () => {
    const parts = framesToParts(
      [frame(1, "status", { text: "thinking", meta: { reasoning: "considering the plan" } })],
      base(),
    );
    expect(parts[0]).toMatchObject({ kind: "reasoning", text: "considering the plan" });
  });

  it("keeps no status part for any thinking marker in a turn", () => {
    // The full transcript shape from the owner's chat (2026-12-19):
    // thinking, tool, thinking, tool, thinking, text, tool, text. Every phase
    // is one reasoning part; none of them becomes a standalone status row.
    const parts = framesToParts(
      [
        frame(1, "status", { text: "thinking" }),
        frame(2, "tool", { tool: { name: "read", status: "ok" } }),
        frame(3, "status", { text: "thinking" }),
        frame(4, "tool", { tool: { name: "bash", status: "ok" } }),
        frame(5, "status", { text: "thinking" }),
        delta(6, "first"),
        frame(7, "tool", { tool: { name: "grep", status: "ok" } }),
        delta(8, "second"),
      ],
      base(),
    );
    const reasoning = parts.filter((part) => part.kind === "reasoning");
    expect(reasoning).toHaveLength(3);
    // All three phases finished (the last marker is ended by the text delta).
    expect(reasoning.map((part) => (part.kind === "reasoning" ? part.state : ""))).toEqual([
      "done",
      "done",
      "done",
    ]);
    expect(parts.filter((part) => part.kind === "status")).toEqual([]);
    expect(parts.filter((part) => part.kind === "tool")).toHaveLength(3);
    expect(parts.filter((part) => part.kind === "text")).toHaveLength(2);
  });
});

describe("framesToParts — status, close and empty states", () => {
  it("drops the chat's own live acknowledgement", () => {
    expect(kinds(framesToParts([frame(1, "status", { text: "live" })], base()))).toEqual([]);
  });

  it("marks a transport refusal as an error tone", () => {
    const parts = framesToParts([frame(1, "status", { text: "STREAM_CHAT_VIEW_ONLY" })], base());
    expect(parts[0]).toMatchObject({ kind: "status", tone: "error" });
  });

  it("folds a close frame away — the host owns the closed status", () => {
    expect(kinds(framesToParts([frame(1, "close", { text: "agent-gone" })], base()))).toEqual([]);
  });

  it("carries the honest empty states", () => {
    expect(framesToParts([], base({ waiting: true }))[0]).toMatchObject({ text: EMPTY_WAITING });
    expect(framesToParts([], base({ waiting: true, closedReason: "gone" }))[0]).toMatchObject({
      text: EMPTY_CLOSED,
    });
    expect(framesToParts([], base())[0]).toMatchObject({ text: EMPTY_SILENT });
  });
});

describe("groupFrames — one implementation of the delta-run merge", () => {
  it("splits a run at a non-delta frame and drops only an identical settle", () => {
    const rows = groupFrames([
      delta(1, "a"),
      delta(2, "b"),
      frame(3, "tool", { tool: { name: "bash", status: "ok" } }),
      delta(4, "c"),
      frame(5, "message", { text: "c" }),
    ]);
    // The final message settles "c", so its run disappears and the message is
    // its own row: run | tool | message.
    expect(rows.map((row) => row.kind)).toEqual(["run", "single", "single"]);
  });
});

describe("framesToParts — delivery receipts (ticket n25g60ursjbm10dhoxy9bsgb)", () => {
  const receipt = (seq: number, forSeq: number, status: "sent" | "delivered" | "read") =>
    frame(seq, "receipt", { role: "system", receipt: { forSeq, status } });

  it("gives a user line `sent` by default and never a status on an assistant part", () => {
    const parts = framesToParts(
      [frame(1, "user", { text: "hi", role: "user" }), frame(2, "message", { text: "hello" })],
      base(),
    );
    expect(textOf(parts[0])?.status).toBe("sent");
    expect(textOf(parts[1])?.status).toBeUndefined();
  });

  it("applies receipt frames to the user part and renders no row for them", () => {
    const parts = framesToParts(
      [
        frame(1, "user", { text: "run it", role: "user" }),
        receipt(2, 1, "sent"),
        receipt(3, 1, "delivered"),
      ],
      base(),
    );
    expect(kinds(parts)).toEqual(["text"]);
    expect(textOf(parts[0])?.status).toBe("delivered");
  });

  it("last receipt wins across the whole transcript (reload/replay safe)", () => {
    const parts = framesToParts(
      [
        frame(1, "user", { text: "first", role: "user" }),
        receipt(2, 1, "sent"),
        receipt(3, 1, "read"),
        frame(4, "user", { text: "second", role: "user" }),
        receipt(5, 4, "sent"),
        receipt(6, 1, "delivered"), // a late lower receipt never regresses the state
      ],
      base(),
    );
    expect(textOf(parts[0])?.status).toBe("read");
    expect(textOf(parts[1])?.status).toBe("sent");
  });

  it("does not break a streaming delta run when a receipt lands between chunks", () => {
    const parts = framesToParts(
      [
        frame(1, "user", { text: "hello", role: "user" }),
        receipt(2, 1, "delivered"),
        delta(3, "wo"),
        receipt(4, 1, "read"),
        delta(5, "rk"),
      ],
      base(),
    );
    expect(kinds(parts)).toEqual(["text", "text"]);
    expect(textOf(parts[0])?.status).toBe("read");
    expect(textOf(parts[1])?.text).toBe("work");
  });
});
