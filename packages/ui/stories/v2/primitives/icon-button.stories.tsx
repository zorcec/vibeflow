import type { Meta, StoryObj } from "@storybook/react-vite";
import { Moon, Plus, Settings, Sun } from "lucide-react";
import { IconButton } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof IconButton> = {
  title: "V2/Primitives/IconButton",
  component: IconButton,
  decorators: [vf2Decorator],
  args: { label: "Action", onClick: () => logV2Action("icon button click") },
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Ghost: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: 8 }}>
      <IconButton {...args} label="New task"><Plus className="v2-ic" /></IconButton>
      <IconButton {...args} label="Settings"><Settings className="v2-ic" /></IconButton>
      <IconButton {...args} label="Theme"><Moon className="v2-ic" /></IconButton>
    </div>
  ),
};

export const SizesAndVariants: Story = {
  render: (args) => (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <IconButton {...args} label="Small" size="sm"><Plus className="v2-ic v2-ic-sm" /></IconButton>
      <IconButton {...args} label="Primary" variant="primary"><Plus className="v2-ic" /></IconButton>
      <IconButton {...args} label="Active" active><Sun className="v2-ic" /></IconButton>
      <IconButton {...args} label="Disabled" disabled><Settings className="v2-ic" /></IconButton>
    </div>
  ),
};
