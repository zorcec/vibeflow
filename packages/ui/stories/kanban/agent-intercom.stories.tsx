import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { AgentIntercom } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The front-door intercom launcher (ticket vu3fc89swv7ms0h52xf62hwk): a fixed
 * bottom-right chat badge that keeps the board's front door one click away.
 * Clicking opens THAT agent's chat; a board with no front door — or one that is
 * not connected (owner decision 2026-12-19, ticket zbkc70peszl0dmts6ur0htwo) —
 * renders nothing.
 */
const meta: Meta<typeof AgentIntercom> = {
  title: "Design System/Kanban/AgentIntercom",
  component: AgentIntercom,
  decorators: [themeDecorator],
  args: {
    agent: { id: "a1", name: "Orca", role: "orchestrator", live: true },
    onOpen: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const FrontDoor: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Open intercom chat with Orca" });
    await expect(button).toHaveAttribute("data-agent-intercom");
    await expect(button.style.position).toBe("fixed");
    await userEvent.click(button);
    await expect(args.onOpen).toHaveBeenCalledWith(args.agent);
    await expectNoA11yViolations(canvasElement);
  },
};

export const NoFrontDoor: Story = {
  args: { agent: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button")).toBeNull();
    await expectNoA11yViolations(canvasElement);
  },
};

export const NotConnected: Story = {
  args: { agent: { id: "a1", name: "Orca", live: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button")).toBeNull();
    await expectNoA11yViolations(canvasElement);
  },
};
