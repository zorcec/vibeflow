import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, Sheet } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Sheet> = {
  title: "V2/Primitives/Sheet",
  component: Sheet,
  decorators: [vf2Decorator],
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof meta>;

function SheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ padding: 24 }}>
      <Button onClick={() => setOpen(true)}>Open sheet</Button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="VF-1377"
        side="bottom"
        footer={
          <Button onClick={() => setOpen(false)}>Done</Button>
        }
      >
        <p style={{ margin: 0 }}>
          A modal sheet with a grab handle and scrollable body.
        </p>
      </Sheet>
    </div>
  );
}

export const Bottom: Story = {
  render: () => <SheetDemo />,
};

export const RightOpen: Story = {
  render: () => (
    <Sheet
      open
      onOpenChange={() => logV2Action("sheet closed")}
      title="Task details"
      side="right"
    >
      <p style={{ margin: 0 }}>Right-anchored sheet for tablet layouts.</p>
    </Sheet>
  ),
};
