import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusPill } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof StatusPill> = {
  title: "V2/Primitives/StatusPill",
  component: StatusPill,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Tones: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <StatusPill tone="slate">Backlog</StatusPill>
      <StatusPill tone="accent">Todo</StatusPill>
      <StatusPill tone="warn">In progress</StatusPill>
      <StatusPill tone="violet">Review</StatusPill>
      <StatusPill tone="ok">Done</StatusPill>
      <StatusPill tone="danger">Blocked</StatusPill>
    </div>
  ),
};

export const NoDot: Story = {
  args: { tone: "accent", dot: false, children: "Status label" },
};
