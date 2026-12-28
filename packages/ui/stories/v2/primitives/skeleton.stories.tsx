import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof Skeleton> = {
  title: "V2/Primitives/Skeleton",
  component: Skeleton,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const LaneLoading: Story = {
  render: () => (
    <div className="v2-lane is-active" style={{ width: 288, padding: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Skeleton height={68} />
        <Skeleton height={58} />
        <Skeleton height={64} />
      </div>
    </div>
  ),
};

export const Line: Story = {
  args: { width: 180, height: 12, radius: 6 },
};
