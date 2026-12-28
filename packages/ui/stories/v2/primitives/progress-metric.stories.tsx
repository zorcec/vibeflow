import type { Meta, StoryObj } from "@storybook/react-vite";
import { ProgressMetric } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof ProgressMetric> = {
  title: "V2/Primitives/ProgressMetric",
  component: ProgressMetric,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Values: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 18, alignItems: "center" }}>
      <ProgressMetric done={0} total={0} />
      <ProgressMetric done={2} total={5} />
      <ProgressMetric done={3} total={7} />
      <ProgressMetric done={5} total={5} />
      <ProgressMetric done={3} total={7} suffix="complete" />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <ProgressMetric done={2} total={5} />,
};
