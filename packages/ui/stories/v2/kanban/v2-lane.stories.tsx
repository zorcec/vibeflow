import type { Meta, StoryObj } from "@storybook/react-vite";
import { V2Lane } from "@vibeflow-tools/ui/v2/kanban";
import type { TaskStatus, V2Task } from "@vibeflow-tools/ui/v2/kanban";
import { V2_USERS, childTasksOf, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Lane> = {
  title: "V2/Kanban/V2Lane",
  component: V2Lane,
  decorators: [vf2Decorator],
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof meta>;

function laneChildren(taskId: string): Map<string, V2Task[]> {
  const map = new Map<string, V2Task[]>();
  const children = childTasksOf(taskId);
  if (children.length > 0) map.set(taskId, children);
  return map;
}

function LaneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="v2-workspace" style={{ height: "100dvh", padding: 16 }}>
      <div className="v2-lanes" style={{ minWidth: 0 }}>
        {children}
      </div>
    </div>
  );
}

function laneProps(status: TaskStatus, tasks: V2Task[]) {
  return {
    lane: {
      id: status,
      label: status === "in-progress" ? "In progress" : status.charAt(0).toUpperCase() + status.slice(1),
      tone:
        status === "backlog"
          ? ("slate" as const)
          : status === "todo"
            ? ("accent" as const)
            : status === "in-progress"
              ? ("warn" as const)
              : status === "review"
                ? ("violet" as const)
                : ("ok" as const),
    },
    tasks,
    totalCount: tasks.length,
    filtersActive: false,
    users: V2_USERS,
    selectedId: "VF-1377",
    active: true,
    isDropTarget: false,
    dropBeforeId: null,
    nestTargetId: null,
    collapsedSubtasks: new Set<string>(),
    childrenByParent: laneChildren("VF-1377"),
    slide: null,
    onOpenTask: (id: string) => logV2Action("open task", id),
    onOpenChild: (id: string) => logV2Action("open child", id),
    onToggleSubtasks: (id: string) => logV2Action("toggle subtasks", id),
    onOpenMenu: (id: string) => logV2Action("open menu", id),
    onAddTask: (lane: TaskStatus) => logV2Action("add task", lane),
    onClearFilters: () => logV2Action("clear filters"),
    onGripPointerDown: () => {},
    onCardPointerDown: () => {},
    onKeyboardDrag: (id: string) => logV2Action("keyboard drag", id),
  };
}

export const InProgress: Story = {
  render: () => (
    <LaneFrame>
      <V2Lane
        {...laneProps(
          "in-progress",
          ["VF-1377", "VF-1391", "VF-1402", "VF-1409"].map((id) => getTask(id)),
        )}
      />
    </LaneFrame>
  ),
};

export const EmptyLane: Story = {
  render: () => (
    <LaneFrame>
      <V2Lane {...laneProps("review", [])} filtersActive={false} />
    </LaneFrame>
  ),
};

export const FilteredEmpty: Story = {
  render: () => (
    <LaneFrame>
      <V2Lane {...laneProps("review", [])} filtersActive />
    </LaneFrame>
  ),
};

export const Loading: Story = {
  render: () => (
    <LaneFrame>
      <V2Lane {...laneProps("in-progress", [])} loading />
    </LaneFrame>
  ),
};

export const Done: Story = {
  render: () => (
    <LaneFrame>
      <V2Lane
        {...laneProps("done", ["VF-1341", "VF-1352", "VF-1359", "VF-1338"].map((id) => getTask(id)))}
        selectedId={null}
      />
    </LaneFrame>
  ),
};
