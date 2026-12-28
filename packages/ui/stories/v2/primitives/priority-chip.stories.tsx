import type { Meta, StoryObj } from "@storybook/react-vite";
import { PriorityChip } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof PriorityChip> = {
  title: "V2/Primitives/PriorityChip",
  component: PriorityChip,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const AllPriorities: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <PriorityChip priority="Critical" />
      <PriorityChip priority="High" />
      <PriorityChip priority="Medium" />
      <PriorityChip priority="Low" />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => (
    <div style={{ display: "flex", gap: 8 }}>
      <PriorityChip priority="Critical" />
      <PriorityChip priority="High" />
    </div>
  ),
};
