import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, Toast } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Toast> = {
  title: "V2/Primitives/Toast",
  component: Toast,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function ToastDemo() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("idle");
  return (
    <div>
      <Button
        onClick={() => {
          setOpen(true);
          setStatus("VF-1377 moved to Review");
        }}
      >
        Move to Review
      </Button>
      <p style={{ marginTop: 10, fontSize: 12 }}>Status: {status}</p>
      <Toast
        open={open}
        message="VF-1377 moved to Review"
        action={{
          label: "Undo",
          onClick: () => {
            setStatus("move undone");
            logV2Action("toast undo");
          },
        }}
        onDismiss={() => setOpen(false)}
      />
    </div>
  );
}

export const WithUndo: Story = {
  render: () => <ToastDemo />,
};

export const Open: Story = {
  args: {
    open: true,
    message: "VF-1377 reordered in In progress",
    onDismiss: () => {},
  },
};
