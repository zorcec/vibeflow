import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { IconButton, Tooltip } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Tooltip> = {
  title: "V2/Primitives/Tooltip",
  component: Tooltip,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Top: Story = {
  render: () => (
    <Tooltip content="Add a new task to Todo">
      <IconButton label="New task" onClick={() => logV2Action("tooltip trigger")}>
        <Plus className="v2-ic" />
      </IconButton>
    </Tooltip>
  ),
};

export const Sides: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 24, padding: 24 }}>
      <Tooltip content="Left hint" side="left">
        <button type="button" className="v2-btn v2-btn-secondary">Left</button>
      </Tooltip>
      <Tooltip content="Bottom hint" side="bottom">
        <button type="button" className="v2-btn v2-btn-secondary">Bottom</button>
      </Tooltip>
      <Tooltip content="Right hint" side="right">
        <button type="button" className="v2-btn v2-btn-secondary">Right</button>
      </Tooltip>
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Tooltip content="Never shown" disabled>
      <button type="button" className="v2-btn v2-btn-secondary">No hint</button>
    </Tooltip>
  ),
};
