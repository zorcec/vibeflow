// @vitest-environment jsdom
/**
 * Send → agent, scoped to the viewer (owner, 2026-12-07): "when clicked it
 * should send to the user agent without the picker; picker only when there are
 * multiple agents of the same user watching; if there are no user agents
 * watching, hide the action and take no space".
 *
 * Three states, one rule each — and the rule is enforced on the ROSTER, so an
 * agent belonging to somebody else can never be picked or sent to.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SendToAgentButton } from "../SendToAgentButton";

const SUBS = "/api/notifications/subscribers";

function roster(rows: Array<{ agent: string; user: string }>) {
  return {
    total: rows.length,
    subscribers: rows.map((row, i) => ({
      subscriberId: `sub_${i}`,
      agent: row.agent,
      user: row.user,
      registeredAt: Date.now() - 5000,
      lastSeenAt: Date.now() - 1000,
    })),
  };
}

function stubFetch(body: unknown) {
  const fetchMock = vi.fn((url: string) => {
    if (String(url).includes(SUBS)) {
      return Promise.resolve({ ok: true, json: async () => body } as Response);
    }
    return Promise.resolve({ ok: true, json: async () => ({ ok: true }) } as Response);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const base = {
  endpoint: "/api/notifications",
  subscribersEndpoint: SUBS,
  taskId: "t".repeat(30),
  title: "Fix the thing",
};

afterEach(() => vi.unstubAllGlobals());

describe("SendToAgentButton — scoped to the viewer", () => {
  it("renders NOTHING when the viewer has no agent watching (no space taken)", async () => {
    stubFetch(roster([{ agent: "pi-other", user: "someone-else" }]));
    const { container } = render(<SendToAgentButton {...base} currentUser="me" />);
    await waitFor(() =>
      expect(container.querySelector('[data-role="send-to-agent"]')).toBeNull(),
    );
  });

  it("sends straight to the viewer's single agent — no picker", async () => {
    const fetchMock = stubFetch(roster([{ agent: "pi-mine", user: "me" }]));
    const { container } = render(<SendToAgentButton {...base} currentUser="me" />);
    const trigger = await waitFor(() => {
      const el = container.querySelector('[data-role="send-to-agent"]');
      if (!el) throw new Error("no trigger");
      return el as HTMLButtonElement;
    });
    fireEvent.click(trigger);
    await waitFor(() => {
      const posted = fetchMock.mock.calls.find(([url]) => String(url).includes("/message"));
      expect(posted).toBeTruthy();
    });
    // No dialog opened: the click WAS the send.
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the picker only when SEVERAL of the viewer's agents watch", async () => {
    stubFetch(
      roster([
        { agent: "pi-mine-a", user: "me" },
        { agent: "pi-mine-b", user: "me" },
        { agent: "pi-other", user: "someone-else" },
      ]),
    );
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
