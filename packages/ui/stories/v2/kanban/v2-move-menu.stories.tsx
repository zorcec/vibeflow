import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { V2MoveMenu } from "@vibeflow-tools/ui/v2/kanban";
import type { TaskStatus, V2Task } from "@vibeflow-tools/ui/v2/kanban";
import { getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2MoveMenu> = {
  title: "V2/Kanban/V2MoveMenu",
  component: V2MoveMenu,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function MoveMenuDemo() {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState<V2Task>(() => getTask("VF-1377"));
  return (
    <div style={{ paddingBottom: 220 }}>
      <button
        ref={triggerRef}
        type="button"
        className="v2-panel-move"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Move
      </button>
      <V2MoveMenu
        open={open}
        anchor={triggerRef.current}
        task={task}
        onClose={() => setOpen(false)}
        onMove={(status: TaskStatus) => {
          setTask((current) => ({ ...current, status }));
          logV2Action("move task", status);
        }}
        onOpenDetails={() => logV2Action("open details", task.id)}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <MoveMenuDemo />,
};
