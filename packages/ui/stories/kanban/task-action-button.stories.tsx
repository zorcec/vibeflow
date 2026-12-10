import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { TaskActionButton } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The card cluster's ONE action button (owner, 2026-12-10: "all of it should
 * have 100% consistent look and feel … it should be a common component").
 *
 * Before this, the copy-id pill, the advance chevron and the send-to-agent
 * trigger each carried their own box, colour and hover well, so a row of three
 * identical-intent controls read as three different widgets. They now render
 * this component and share `.kb-task-action`: 22 px in-flow box, faint glyph,
 * lit `--t-hover` well on hover, one focus ring.
 *
 * `RevealOnHover` shows the card contract (hidden and inert at rest, revealed
 * by the card's hover); `AlwaysVisible` is the detail-panel header twin, which
 * keeps the look without the reveal.
 */
const meta: Meta<typeof TaskActionButton> = {
  title: "Design System/Kanban/TaskActionButton",
  component: TaskActionButton,
  decorators: [themeDecorator],
  parameters: { layout: "centered" },
};
export default meta;

type Story = StoryObj<typeof TaskActionButton>;

function Cluster({ alwaysVisible }: { alwaysVisible?: boolean }) {
  return (
    <div
      data-story-cluster=""
      className="flex items-center gap-0.5 rounded-lg p-2.5 border border-solid border-strong bg-card"
    >
      <TaskActionButton
        actionClassName="task-card-advance"
        alwaysVisible={alwaysVisible}
        aria-label="Move to in progress"
        title="Move to in progress"
      >
        <span aria-hidden="true">›</span>
      </TaskActionButton>
      <TaskActionButton
        actionClassName="task-card-send-to-agent"
        alwaysVisible={alwaysVisible}
        aria-label="Send to agent"
        title="Send to agent"
      >
        <span aria-hidden="true">➤</span>
      </TaskActionButton>
      <TaskActionButton
        actionClassName="card-copy-id"
        alwaysVisible={alwaysVisible}
        aria-label="Copy task id"
        title="Copy task id"
      >
        <span aria-hidden="true">⧉</span>
      </TaskActionButton>
    </div>
  );
}

export const RevealOnHover: Story = {
  render: () => <Cluster />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // All three are in the a11y tree and reachable by Tab even while invisible:
    // the reveal is opacity-only, never display/visibility.
    expect(canvas.getByRole("button", { name: "Move to in progress" })).toBeInTheDocument();
    expect(canvas.getByRole("button", { name: "Send to agent" })).toBeInTheDocument();
    expect(canvas.getByRole("button", { name: "Copy task id" })).toBeInTheDocument();
    // One shared class, so one look: no action may keep a private one.
    for (const button of canvas.getAllByRole("button")) {
      expect(button).toHaveClass("kb-task-action");
    }
    await expectNoA11yViolations(canvasElement);
  },
};

export const AlwaysVisible: Story = {
  render: () => <Cluster alwaysVisible />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const copy = canvas.getByRole("button", { name: "Copy task id" });
    expect(copy).toHaveClass("kb-task-action--always");
    expect(copy).toHaveClass("kb-task-action");
    await expectNoA11yViolations(canvasElement);
  },
};
