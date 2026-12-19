import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { AgentFrontDoorChip } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The board's front door as the CHAT badge (owner decision 2026-12-19, ticket
 * zbkc70peszl0dmts6ur0htwo): a chat glyph and the agent's name, no status dot,
 * shown ONLY while the orchestrator is connected.
 *
 * `Offline` and `PresenceUnknown` are the point: a front door that is not
 * connected renders nothing — a seed-only front door has no row behind it, so
 * its presence is unknown and it is NOT shown as connected.
 */
const meta: Meta<typeof AgentFrontDoorChip> = {
  title: "Design System/Kanban/AgentFrontDoorChip",
  component: AgentFrontDoorChip,
  decorators: [themeDecorator],
  args: {
    agent: { id: "a1", name: "Ada", role: "orchestrator", live: true },
    onOpen: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof AgentFrontDoorChip>;

export const Online: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Open chat with Ada" });
    await expect(button).toHaveAttribute("data-front-door");
    await expect(button).not.toHaveAttribute("title", /online|offline/);
    // Styled like the other header actions (ticket u5klse9cwx5dfu411kxvmkxo):
    // ghost Button, h-7 rounded-lg, kb-action-btn.
    await expect(button).toHaveClass(/\bh-7\b/);
    await expect(button).toHaveClass(/\brounded-lg\b/);
    await expect(button).toHaveClass(/\bkb-action-btn\b/);
    await expectNoA11yViolations(canvasElement);
  },
};

export const Offline: Story = {
  args: { agent: { id: "a1", name: "Ada", role: "orchestrator", live: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Not connected → no badge at all.
    await expect(canvas.queryByRole("button")).toBeNull();
    await expectNoA11yViolations(canvasElement);
  },
};

export const PresenceUnknown: Story = {
  args: { agent: { id: "a1", name: "Ada" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Unknown presence is not connected either.
    await expect(canvas.queryByRole("button")).toBeNull();
    await expectNoA11yViolations(canvasElement);
  },
};

export const SeedOnlyNoRole: Story = {
  args: { agent: { name: "Bo", live: true } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // A front door seeded from config (but connected) has no row and therefore
    // no role: the badge must not invent one.
    const button = canvas.getByRole("button", { name: "Open chat with Bo" });
    await expect(button).not.toHaveAccessibleName(/orchestrator|worker/);
  },
};
