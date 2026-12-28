import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Chip } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Chip> = {
  title: "V2/Primitives/Chip",
  component: Chip,
  decorators: [vf2Decorator],
  args: { onClick: () => logV2Action("chip click") },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const States: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <Chip {...args}>Default</Chip>
      <Chip {...args} pressed>Pressed</Chip>
      <Chip {...args} dotTone="danger">P0</Chip>
      <Chip {...args} count={12} pressed>With count</Chip>
      <Chip {...args} disabled>Disabled</Chip>
    </div>
  ),
};

function ChipToggleDemo() {
  const [pressed, setPressed] = useState(false);
  return (
    <Chip
      pressed={pressed}
      dotTone="ok"
      onClick={() => {
        setPressed((value) => !value);
        logV2Action("chip toggled", !pressed);
      }}
    >
      Verified
    </Chip>
  );
}

export const Toggle: Story = {
  render: () => <ChipToggleDemo />,
};
