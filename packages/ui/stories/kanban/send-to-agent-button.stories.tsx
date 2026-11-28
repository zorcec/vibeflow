import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { SendToAgentButton } from "../../src";
import { SEND_TO_AGENT_DISABLED_TIP } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * Send → agent button (mock #5b, ticket vk4k14rtd255cb3t4l5nixp7).
 *
 * The roster is read ON OPEN, so the stub is installed at the top of each
 * `play` — before the click that triggers it — never at mount.
 *
 * - `WithRoster` — the popover lists the live roster (agent + live tag),
 *   `aria-expanded` tracks it, and clicking is the ONLY send path (nothing
 *   fires on render);
 * - `NoLiveAgent` — an empty roster shows the honest message inside the
 *   popover and leaves the closed trigger disabled with the tooltip.
 */
const meta: Meta<typeof SendToAgentButton> = {
  title: "Design System/Kanban/SendToAgentButton",
  component: SendToAgentButton,
  decorators: [themeDecorator],
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj<typeof meta>;

const PROPS = {
  endpoint: "/api/notifications",
  subscribersEndpoint: "/api/notifications/subscribers",
  taskId: "bu7y0yk3zrxwue7od8jcgtrz",
  title: "Ship the activity line",
};

/** Stub the roster (and swallow any send) until the story restores fetch. */
function stubRoster(subscribers: unknown[]): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/subscribers")
      ? { subscribers }
      : { success: true };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

export const WithRoster: Story = {
  args: PROPS,
  play: async ({ canvasElement }) => {
    const restore = stubRoster([
      {
        subscriberId: "sub-1",
        agent: "ci-bot",
        user: "local",
        registeredAt: 1,
        lastSeenAt: 999,
        status: { text: "reviewing PR", at: 999 },
      },
    ]);
    try {
      const canvas = within(canvasElement);
      const trigger = canvas.getByRole("button", { name: "Send to agent" });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveAttribute("title", "Send to agent");
      await userEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      const dialog = await within(document.body).findByRole("dialog");
      const row = await within(dialog).findByRole("button", {
        name: /ci-bot/,
      });
      // Each row's tooltip previews the addressed text that a click sends.
      expect(row.getAttribute("title")).toMatch(/^@ci-bot Ship the activity line — /);
      await expectNoA11yViolations(document.body);
      await userEvent.keyboard("{Escape}");
      expect(within(document.body).queryByRole("dialog")).toBeNull();
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    } finally {
      restore();
    }
  },
};

export const NoLiveAgent: Story = {
  args: PROPS,
  play: async ({ canvasElement }) => {
    const restore = stubRoster([]);
    try {
      const canvas = within(canvasElement);
      const trigger = canvas.getByRole("button", { name: "Send to agent" });
      await userEvent.click(trigger);
      const dialog = await within(document.body).findByRole("dialog");
      await within(dialog).findByText(SEND_TO_AGENT_DISABLED_TIP);
      await userEvent.keyboard("{Escape}");
      // Closed with a known-empty roster ⇒ disabled + the tooltip, honest.
      expect(trigger).toBeDisabled();
      expect(trigger).toHaveAttribute("title", SEND_TO_AGENT_DISABLED_TIP);
    } finally {
      restore();
    }
  },
};
