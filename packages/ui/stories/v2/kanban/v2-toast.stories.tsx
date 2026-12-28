import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2Toast } from "@vibeflow-tools/ui/v2/kanban";
import type { V2ToastMessage } from "@vibeflow-tools/ui/v2/kanban";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Toast> = {
  title: "V2/Kanban/V2Toast",
  component: V2Toast,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function ToastDemo() {
  const [toast, setToast] = useState<V2ToastMessage | null>(null);
  const [status, setStatus] = useState("idle");
  return (
    <div style={{ paddingBottom: 60 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          className="v2-btn v2-btn-primary"
          onClick={() => {
            setStatus("moved");
            setToast({
              id: Date.now(),
              message: "VF-1377 moved to Review",
              action: {
                label: "Undo",
                onClick: () => {
                  setStatus("undone");
                  logV2Action("toast undo");
                },
              },
            });
          }}
        >
          Move to Review
        </button>
      </div>
      <p style={{ marginTop: 10, fontSize: 12 }}>Status: {status}</p>
      <V2Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export const WithUndo: Story = {
  render: () => <ToastDemo />,
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <ToastDemo />,
};
