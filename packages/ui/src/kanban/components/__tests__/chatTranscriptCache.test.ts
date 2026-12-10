// @vitest-environment jsdom
/**
 * The tab-scoped chat transcript (ticket j0pdujxqahbncilwyhmoa0mn).
 *
 * What is pinned here is the cache's CONTRACT, because the panel's behaviour
 * rests on it: newest-first bounds, one agent per key, older chats arriving as
 * history in a stable order, and never throwing into the panel (a locked-down
 * or full storage is a degraded panel, not a broken one).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CACHED_CHATS,
  MAX_CACHED_FRAMES,
  clearChatTranscript,
  historyFor,
  readChatTranscripts,
  writeChatTranscript,
} from "../shared/chatTranscriptCache";
import type { ChatFrame } from "../AgentStreamChat";

function frame(seq: number, text: string): ChatFrame {
  return { seq, at: "2026-12-10T10:00:00.000Z", kind: "message", role: "agent", text };
}

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("chatTranscriptCache", () => {
  it("round-trips one conversation", () => {
    writeChatTranscript("pi-1", "chat_a", [frame(1, "hi")]);
    const chats = readChatTranscripts("pi-1");
    expect(chats).toHaveLength(1);
    expect(chats[0]?.chatId).toBe("chat_a");
    expect(chats[0]?.frames.map((f) => f.text)).toEqual(["hi"]);
  });

  it("keeps the newest conversations and drops the oldest", () => {
    for (let i = 0; i < MAX_CACHED_CHATS + 2; i += 1) {
      writeChatTranscript("pi-1", `chat_${i}`, [frame(1, `turn ${i}`)]);
    }
    const chats = readChatTranscripts("pi-1");
    expect(chats).toHaveLength(MAX_CACHED_CHATS);
    expect(chats.map((c) => c.chatId)).toEqual(
      Array.from({ length: MAX_CACHED_CHATS }, (_, i) => `chat_${i + 2}`),
    );
  });

  it("bounds a long conversation to the newest frames", () => {
    const frames = Array.from({ length: MAX_CACHED_FRAMES + 50 }, (_, i) => frame(i + 1, `f${i + 1}`));
    writeChatTranscript("pi-1", "chat_a", frames);
    const stored = readChatTranscripts("pi-1")[0]?.frames ?? [];
    expect(stored).toHaveLength(MAX_CACHED_FRAMES);
    // The newest survive: the oldest transcript is what a panel can afford to lose.
    expect(stored[stored.length - 1]?.text).toBe(`f${MAX_CACHED_FRAMES + 50}`);
  });

  it("keeps agents apart", () => {
    writeChatTranscript("pi-1", "chat_a", [frame(1, "mine")]);
    expect(readChatTranscripts("pi-2")).toEqual([]);
  });

  it("serves older chats as history, banded so their seq cannot collide", () => {
    writeChatTranscript("pi-1", "chat_old", [frame(1, "old one"), frame(2, "old two")]);
    writeChatTranscript("pi-1", "chat_new", [frame(1, "live")]);
    const history = historyFor("pi-1", "chat_new");
    // Only the OTHER chat is history — the live chat's frames come from the wire.
    expect(history.map((f) => f.text)).toEqual(["old one", "old two"]);
    expect(history.every((f) => f.seq < 0)).toBe(true);
    // …and each mount re-derives the band from the stored order, so repeated
    // reads never compound the shift.
    expect(historyFor("pi-1", "chat_new").map((f) => f.seq)).toEqual(history.map((f) => f.seq));
  });

  it("ignores a cache written by a different version or a corrupted entry", () => {
    sessionStorage.setItem("vibeflow.chat.transcript.v1.pi-1", "{not json");
    expect(readChatTranscripts("pi-1")).toEqual([]);
    sessionStorage.setItem(
      "vibeflow.chat.transcript.v1.pi-1",
      JSON.stringify({ v: 2, agent: "pi-1", chats: [{ chatId: "c", frames: [] }] }),
    );
    expect(readChatTranscripts("pi-1")).toEqual([]);
  });

  it("survives a storage that refuses to write (quota / disabled)", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => writeChatTranscript("pi-1", "chat_a", [frame(1, "hi")])).not.toThrow();
    // The read still works (nothing was written), and the panel keeps rendering
    // from the wire — persistence is best-effort by design.
    expect(readChatTranscripts("pi-1")).toEqual([]);
  });

  it("forgets an agent on request", () => {
    writeChatTranscript("pi-1", "chat_a", [frame(1, "hi")]);
    clearChatTranscript("pi-1");
    expect(readChatTranscripts("pi-1")).toEqual([]);
  });
});
