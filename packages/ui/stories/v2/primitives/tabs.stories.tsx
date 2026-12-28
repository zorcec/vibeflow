import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Tabs } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Tabs> = {
  title: "V2/Primitives/Tabs",
  component: Tabs,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function TabsDemo() {
  const [value, setValue] = useState("details");
  return (
    <div style={{ maxWidth: 420 }}>
      <Tabs
        value={value}
        onValueChange={(next) => {
          setValue(next);
          logV2Action("tab changed", next);
        }}
        aria-label="Task sections"
        tabs={[
          { id: "details", label: "Details", panel: <p style={{ margin: 0 }}>Title, description and metadata.</p> },
          { id: "comments", label: "Activity", panel: <p style={{ margin: 0 }}>2 comments and 4 file events.</p> },
          { id: "files", label: "Files", panel: <p style={{ margin: 0 }}>4 attached files.</p> },
        ]}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <TabsDemo />,
};

export const ManualActivation: Story = {
  render: () => (
    <Tabs
      value="details"
      onValueChange={() => {}}
      activationMode="manual"
      aria-label="Manual tabs"
      tabs={[
        { id: "details", label: "Details", panel: "Details panel" },
        { id: "activity", label: "Activity", panel: "Activity panel" },
        { id: "disabled", label: "Disabled", panel: "Hidden", disabled: true },
      ]}
    />
  ),
};
