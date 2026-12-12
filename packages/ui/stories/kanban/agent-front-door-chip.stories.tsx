import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { AgentFrontDoorChip } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The board's front door (ADR-0008 item 5): ONE agent, its presence, and a click
 * that opens that agent's chat.
 *
 * The three presence stories are the point of the component: `live` is
 * TRI-STATE. Unknown is not offline — a header that read an unloaded presence as
 * "offline" would flip a live agent to dead on every slow first paint.
 */
const meta: Meta<typeof AgentFrontDoorChip> = {
  title: "Design System/Kanban/AgentFrontDoorChip",
  component: AgentFrontDoorChip,
  decorators: [themeDecorator],
  args: { agent: { id: "a1", name: "Ada", role: "orchestrator", live: true } },
};

export default meta;
type Story = StoryObj<typeof AgentFrontDoorChip>;

export const Online: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button")).toHaveAccessibleName(/Ada, orchestrator, online/);
    await expectNoA11yViolations(canvasElement);
  },
};

export const Offline: Story = {
  args: { agent: { id: "a1", name: "Ada", role: "orchestrator", live: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button")).toHaveAccessibleName(/Ada, orchestrator, offline/);
  },
};

export const PresenceUnknown: Story = {
  args: { agent: { id: "a1", name: "Ada" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Unknown must NEVER read as offline.
    await expect(canvas.getByRole("button")).toHaveAccessibleName(/presence unknown/);
    await expectNoA11yViolations(canvasElement);
  },
};

export const SeedOnlyNoRole: Story = {
  args: { agent: { name: "Bo", live: true } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // A front door seeded from config has no row and therefore no role: the chip
    // must not invent one.
    await expect(canvas.getByRole("button")).not.toHaveAccessibleName(/orchestrator|worker/);
  },
};
