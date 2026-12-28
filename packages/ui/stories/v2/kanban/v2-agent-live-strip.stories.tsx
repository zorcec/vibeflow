import type { Meta, StoryObj } from "@storybook/react-vite";
import { V2AgentLiveStrip } from "@vibeflow-tools/ui/v2/kanban";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof V2AgentLiveStrip> = {
  title: "V2/Kanban/V2AgentLiveStrip",
  component: V2AgentLiveStrip,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <div style={{ maxWidth: 440, display: "flex", flexDirection: "column", gap: 10 }}>
      <V2AgentLiveStrip agent="working" />
      <V2AgentLiveStrip agent="editing" />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => (
    <div style={{ maxWidth: 440 }}>
      <V2AgentLiveStrip agent="working" />
    </div>
  ),
};
