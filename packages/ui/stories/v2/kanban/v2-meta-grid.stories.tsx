import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2MetaGrid } from "@vibeflow-tools/ui/v2/kanban";
import type { V2Task } from "@vibeflow-tools/ui/v2/kanban";
import { V2_TASKS, V2_USERS, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2MetaGrid> = {
  title: "V2/Kanban/V2MetaGrid",
  component: V2MetaGrid,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const PARENTS = V2_TASKS.filter(
  (task) => !task.links?.some((link) => link.type === "parent") && task.id !== "VF-1377",
);

function MetaGridDemo() {
  const [task, setTask] = useState<V2Task>(() => getTask("VF-1377"));
  return (
    <div style={{ maxWidth: 440 }}>
      <V2MetaGrid
        task={task}
        users={V2_USERS}
        parentCandidates={PARENTS}
        subtaskProgress={{ done: 3, total: 7 }}
        fileCount={4}
        onPatch={(patch, fields) => {
          setTask((current) => ({ ...current, ...patch }));
          logV2Action("meta patch", fields);
        }}
        onParentChange={(parentId) => {
          setTask((current) => ({
            ...current,
            links: [
              ...(current.links ?? []).filter((link) => link.type !== "parent"),
              ...(parentId ? [{ type: "parent" as const, taskId: parentId }] : []),
            ],
          }));
          logV2Action("parent change", parentId);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <MetaGridDemo />,
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <MetaGridDemo />,
};
