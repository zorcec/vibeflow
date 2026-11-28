import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { AgentChatDrawer } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * Task-scoped chat drawer (mock #3, ticket bu7y0yk3zrxwue7od8jcgtrz).
 *
 * Transport-agnostic like the Watching badge: the host passes the feed and
 * roster endpoints, so this story stubs BOTH routes before the component
 * mounts — the drawer reads history immediately and an empty roster must
 * reach its honest "no live agent" state without a flash of a composer that
 * cannot deliver.
 *
 * `WithRoster` proves the two-sided render (me vs agent by actor, never by
 * guessing from the text) with the capped `to.text` preview the notification
 * event now carries; `NoLiveAgent` pins the disabled-composer state the
 * server's 409 NO_LIVE_AGENT also flips to.
 */
const meta: Meta<typeof AgentChatDrawer> = {
  title: "Design System/Kanban/AgentChatDrawer",
  component: AgentChatDrawer,
  decorators: [themeDecorator],
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj<typeof meta>;

const FEED = "/api/notifications";
const SUBSCRIBERS = "/api/notifications/subscribers";
const TASK = "bu7y0yk3zrxwue7od8jcgtrz";

let restoreFetch: (() => void) | null = null;

/**
 * Stub the roster + feed routes until the story restores them. Installed in
 * `beforeEach` (before mount): the drawer reads history on mount, so a stub
 * installed inside `play` would arrive after the read it answers.
 */
function stubRoutes(roster: unknown, notifications: unknown[]): void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/subscribers")
      ? roster
      : {
          notifications,
          nextTs: "2026-11-28T10:00:00.000Z",
          earliestTs: "2026-11-28T09:00:00.000Z",
          gap: false,
          truncated: false,
          count: notifications.length,
          filteredCount: 0,
        };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
    restoreFetch = null;
  };
}

const ONE_AGENT = {
  total: 1,
  subscribers: [
    {
      subscriberId: "sub_story_1",
      agent: "pi-a",
      user: "zorcec",
      registeredAt: Date.now() - 600_000,
      lastSeenAt: Date.now() - 2_000,
    },
  ],
};

const EMPTY_ROSTER = { total: 0, subscribers: [] };

/** Two stored comments: the agent's reply (capped to.text preview) and mine. */
const HISTORY = [
  {
    id: "evt_story_1",
    ts: "2026-11-28T10:00:00.000Z",
    type: "task.comment",
    taskId: TASK,
    actor: "pi-a",
    agent: "pi-a",
    to: { commentId: "c-1", text: "reproduced the bug — writing the fix now" },
  },
  {
    id: "evt_story_2",
    ts: "2026-11-28T10:01:00.000Z",
    type: "task.comment",
    taskId: TASK,
    actor: "zorcec",
    to: { commentId: "c-2", text: "thanks — cover the custom-port case too" },
  },
];

export const WithRoster: Story = {
  args: { endpoint: FEED, subscribersEndpoint: SUBSCRIBERS, taskId: TASK },
  beforeEach: async () => {
    stubRoutes(ONE_AGENT, HISTORY);
  },
  play: async ({ canvasElement }) => {
    try {
      await expectNoA11yViolations(canvasElement);
      const canvas = within(canvasElement);
      // Both sides render, oldest first, from the capped preview.
      expect(canvasElement.textContent ?? "").toContain(
        "reproduced the bug — writing the fix now",
      );
      expect(canvasElement.textContent ?? "").toContain(
        "thanks — cover the custom-port case too",
      );
      // A live roster keeps the composer enabled.
      const composer = canvas.getByRole("textbox");
      expect((composer as HTMLInputElement).disabled).toBe(false);
    } finally {
      restoreFetch?.();
    }
  },
};

/** No live follower ⇒ the composer is disabled and says so — never a chat that cannot deliver. */
export const NoLiveAgent: Story = {
  args: { endpoint: FEED, subscribersEndpoint: SUBSCRIBERS, taskId: TASK },
  beforeEach: async () => {
    stubRoutes(EMPTY_ROSTER, []);
  },
  play: async ({ canvasElement }) => {
    try {
      await expectNoA11yViolations(canvasElement);
      const text = canvasElement.textContent ?? "";
      expect(text.toLowerCase()).toContain("no live agent");
      const canvas = within(canvasElement);
      const composer = canvas.getByRole("textbox");
      expect((composer as HTMLInputElement).disabled).toBe(true);
    } finally {
      restoreFetch?.();
    }
  },
};
