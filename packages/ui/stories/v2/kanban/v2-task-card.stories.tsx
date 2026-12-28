import type { Meta, StoryObj } from "@storybook/react-vite";
import { V2TaskCard } from "@vibeflow-tools/ui/v2/kanban";
import type { V2TaskCardProps } from "@vibeflow-tools/ui/v2/kanban";
import { V2_USERS, childTasksOf, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2TaskCard> = {
  title: "V2/Kanban/V2TaskCard",
  component: V2TaskCard,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function baseProps(taskId: string): V2TaskCardProps {
  const task = getTask(taskId);
  const children = childTasksOf(taskId);
  return {
    task,
    users: V2_USERS,
    childTasks: children,
    progress: {
      done: children.filter((child) => child.status === "done").length,
      total: children.length || task.subtaskTotal || 0,
    },
    fileCount: task.fileCount ?? 0,
    selected: false,
    subtasksExpanded: true,
    onOpen: (id) => logV2Action("open task", id),
    onOpenChild: (id) => logV2Action("open child", id),
    onToggleSubtasks: (id) => logV2Action("toggle subtasks", id),
    onOpenMenu: (id) => logV2Action("open menu", id),
    onGripPointerDown: () => {},
    onCardPointerDown: () => {},
    onKeyboardDrag: (id) => logV2Action("keyboard drag", id),
  };
}

function CardFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="v2-lane is-active"
      style={{ width: 288, height: "auto", maxHeight: "none", display: "flex" }}
    >
      <div className="v2-lane-list" role="list" style={{ overflow: "visible" }}>
        {children}
      </div>
    </div>
  );
}

export const Default: Story = {
  render: () => (
    <CardFrame>
      <V2TaskCard {...baseProps("VF-1377")} selected />
    </CardFrame>
  ),
};

export const WithSubtasksCollapsed: Story = {
  render: () => (
    <CardFrame>
      <V2TaskCard {...baseProps("VF-1377")} subtasksExpanded={false} />
    </CardFrame>
  ),
};

export const NestTarget: Story = {
  render: () => (
    <CardFrame>
      <V2TaskCard
        {...baseProps("VF-1364")}
        nestTarget
        nestLabel="Make subtask of “Idempotency key on the confirm endpoint”"
      />
    </CardFrame>
  ),
};

export const LongTitleOverflow: Story = {
  render: () => (
    <CardFrame>
      <V2TaskCard {...baseProps("VF-1446")} />
    </CardFrame>
  ),
};

export const DoneCard: Story = {
  render: () => (
    <CardFrame>
      <V2TaskCard {...baseProps("VF-1341")} />
    </CardFrame>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => (
    <CardFrame>
      <V2TaskCard {...baseProps("VF-1377")} />
    </CardFrame>
  ),
};
