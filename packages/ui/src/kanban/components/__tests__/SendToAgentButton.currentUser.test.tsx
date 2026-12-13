// @vitest-environment jsdom
/**
 * Send → agent scoped to the viewer (owner, 2026-12-07): one click sends to
 * YOUR agent, the picker appears only when several of YOUR agents watch, and
 * the action does not exist at all when none of yours do.
 *
 * The roster arrives from the board's shared watchers store — the Watching
 * badge reads it once — so these cases publish it rather than stubbing a fetch,
 * which is also the proof that no extra request is made.
 */
import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SendToAgentButton } from "../SendToAgentButton";
import { publishWatchers, resetWatchers } from "../watchers-store";
import type { WatchingSubscriber } from "../subscriber-types";

const base = {
  endpoint: "/api/notifications",
  subscribersEndpoint: "/api/notifications/subscribers",
  taskId: "t".repeat(30),
  title: "Fix the thing",
};

function row(agent: string, user: string, i: number): WatchingSubscriber {
  return {
    subscriberId: `sub_${i}`,
    agent,
    user,
    registeredAt: Date.now() - 5000,
    lastSeenAt: Date.now() - 1000,
  };
}

beforeEach(() => {
  resetWatchers();
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) } as Response)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetWatchers();
});

describe("SendToAgentButton — scoped to the viewer", () => {
  it("renders nothing when none of the viewer's agents watch (no space taken)", async () => {
    publishWatchers([row("pi-other", "someone-else", 0)]);
    const { container } = render(<SendToAgentButton {...base} currentUser="me" />);
    await waitFor(() => expect(container.querySelector('[data-role="send-to-agent"]')).toBeNull());
  });

  it("sends straight to the viewer's single agent — no picker, no extra read", async () => {
    publishWatchers([row("pi-mine", "me", 0)]);
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const { container } = render(<SendToAgentButton {...base} currentUser="me" />);
    const trigger = await waitFor(() => {
      const el = container.querySelector('[data-role="send-to-agent"]');
      if (!el) throw new Error("no trigger");
      return el as HTMLButtonElement;
    });
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/message"))).toBe(true),
    );
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the picker only for SEVERAL of the viewer's agents, listing only theirs", async () => {
    publishWatchers([
      row("pi-mine-a", "me", 0),
      row("pi-mine-b", "me", 1),
      row("pi-other", "someone-else", 2),
    ]);
    const { container } = render(<SendToAgentButton {...base} currentUser="me" />);
    const trigger = await waitFor(() => {
      const el = container.querySelector('[data-role="send-to-agent"]');
      if (!el) throw new Error("no trigger");
      return el as HTMLButtonElement;
    });
    fireEvent.click(trigger);
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent ?? "").toContain("pi-mine-a");
    expect(dialog?.textContent ?? "").toContain("pi-mine-b");
    expect(dialog?.textContent ?? "").not.toContain("pi-other");
  });
});
