import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { CardActivityLine, CARD_ACTIVITY_IDLE_AFTER_MS } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * Card activity line (mock #5a, ticket c5n5rgg4j8dhodyllzxv1dsy).
 *
 * Presentational only — the board-scoped read lives in KanbanBoard's hook,
 * so the stories pin the honesty rules of the render itself:
 *
 * - `Fresh` — `agent · what · age` on ONE fixed-height ellipsised line with
 *   its dashed top border (tokens only);
 * - `Idle` — past 5 minutes the line reads `idle, watching`, muted: never a
 *   frozen age. (Absent delivery ⇒ NO line is pinned by the unit test — an
 *   empty story has nothing to interact with.)
 */
const meta: Meta<typeof CardActivityLine> = {
  title: "Design System/Kanban/CardActivityLine",
  component: CardActivityLine,
  decorators: [themeDecorator],
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Fresh: Story = {
  args: {
    entry: {
      agent: "ci-bot",
      text: "commented push the fix",
      at: Date.now() - 12_000,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const line = canvas.getByText("ci-bot").closest('[data-role="card-activity"]');
    expect(line).not.toBeNull();
    expect(line).toHaveAttribute("data-state", "fresh");
    await expectNoA11yViolations(canvasElement);
  },
};

export const Idle: Story = {
  args: {
    entry: {
      agent: "ci-bot",
      text: "commented",
      at: Date.now() - CARD_ACTIVITY_IDLE_AFTER_MS - 60_000,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const line = canvas.getByText("idle, watching").closest(
      '[data-role="card-activity"]',
    );
    expect(line).not.toBeNull();
    expect(line).toHaveAttribute("data-state", "idle");
    await expectNoA11yViolations(canvasElement);
  },
};
