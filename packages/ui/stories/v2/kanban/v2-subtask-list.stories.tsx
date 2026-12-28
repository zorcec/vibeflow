import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2SubtaskList } from "@vibeflow-tools/ui/v2/kanban";
import type { TaskStatus, V2Task } from "@vibeflow-tools/ui/v2/kanban";
import { V2_USERS, childTasksOf, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2SubtaskList> = {
  title: "V2/Kanban/V2SubtaskList",
  component: V2SubtaskList,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function SubtaskListDemo() {
  const parent = getTask("VF-1377");
  const [children, setChildren] = useState<V2Task[]>(() => childTasksOf("VF-1377"));
  return (
    <div style={{ maxWidth: 440 }}>
      <V2SubtaskList
        parent={parent}
        children={children}
        users={V2_USERS}
        onOpenTask={(id) => logV2Action("open subtask", id)}
        onChangeStatus={(id, status) => {
          setChildren((current) =>
            current.map((child) =>
              child.id === id ? { ...child, status } : child,
            ),
          );
          logV2Action("subtask status", { id, status });
        }}
        onUnlink={(id) => {
          setChildren((current) => current.filter((child) => child.id !== id));
          logV2Action("unlink subtask", id);
        }}
        onAdd={(title) => {
          const index = children.length + 1;
          const code = `VF-1377.${index}`;
          const child: V2Task = {
            id: code,
            code,
            title,
            status: parent.status === "done" ? "todo" : parent.status,
            priority: "Medium",
            type: "Task",
            assigneeId: "MK",
            assigneeName: "Mira Kavanagh",
            tags: [],
            links: [{ type: "parent", taskId: parent.id }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          setChildren((current) => [...current, child]);
          logV2Action("add subtask", title);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <SubtaskListDemo />,
};

export const Empty: Story = {
  render: () => {
    const parent = getTask("VF-1396");
    return (
      <div style={{ maxWidth: 440 }}>
        <V2SubtaskList
          parent={parent}
          children={[]}
          users={V2_USERS}
          onOpenTask={(id) => logV2Action("open subtask", id)}
          onChangeStatus={(id: string, status: TaskStatus) => logV2Action("status", { id, status })}
          onUnlink={(id: string) => logV2Action("unlink", id)}
          onAdd={(title: string) => logV2Action("add subtask", title)}
        />
      </div>
    );
  },
};
