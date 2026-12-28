import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, Dialog } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Dialog> = {
  title: "V2/Primitives/Dialog",
  component: Dialog,
  decorators: [vf2Decorator],
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof meta>;

function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ padding: 24 }}>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Delete VF-1377?"
        description="This removes the task and unlinks its 7 subtasks."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                logV2Action("dialog confirmed");
                setOpen(false);
              }}
            >
              Delete task
            </Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          Subtasks stay on the board as root tasks unless you choose recursive delete.
        </p>
      </Dialog>
    </div>
  );
}

export const Default: Story = {
  render: () => <DialogDemo />,
};

export const Open: Story = {
  render: () => (
    <Dialog
      open
      onOpenChange={() => {}}
      title="Board settings"
      description="Appearance and workflow preferences apply to every lane."
    >
      <p style={{ margin: 0 }}>Dialog content lives in the scrollable body.</p>
    </Dialog>
  ),
};
