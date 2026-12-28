import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { EmptyState } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof EmptyState> = {
  title: "V2/Primitives/EmptyState",
  component: EmptyState,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const LaneEmpty: Story = {
  args: {
    title: "No tasks in Review",
    description: "Drop a task here or add one.",
    action: {
      label: (
        <>
          <Plus aria-hidden="true" className="v2-ic v2-ic-sm" />
          Add task
        </>
      ),
      onClick: () => logV2Action("empty state add"),
    },
  },
  render: (args) => (
    <div className="v2-lane is-active" style={{ width: 288, padding: 10 }}>
      <EmptyState {...args} />
    </div>
  ),
};

export const FilteredEmpty: Story = {
  args: {
    title: "No matching tasks",
    description: "Try another filter or search.",
    action: { label: "Clear filters", onClick: () => logV2Action("clear filters") },
  },
};

export const ErrorState: Story = {
  args: {
    tone: "error",
    title: "Couldn’t load Review",
    description: "The board timed out. Your tasks are safe.",
    action: { label: "Retry", onClick: () => logV2Action("retry") },
  },
};
