import type { Meta, StoryObj } from "@storybook/react-vite";
import { useMemo, useRef, useState } from "react";
import { V2Board } from "@vibeflow-tools/ui/v2/kanban";
import type { TaskStatus, V2Task } from "@vibeflow-tools/ui/v2/kanban";
import { V2_TASKS, V2_USERS } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Board> = {
  title: "V2/Kanban/V2Board",
  component: V2Board,
  decorators: [vf2Decorator],
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof meta>;

const STATUSES: TaskStatus[] = ["backlog", "todo", "in-progress", "review", "done"];

function BoardDemo() {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [activeLane, setActiveLane] = useState<TaskStatus>("in-progress");
  const [selectedId, setSelectedId] = useState<string | null>("VF-1377");
  const { laneTasks, laneTotals, childrenByParent } = useMemo(() => {
    const rootTasks = V2_TASKS.filter(
      (task) => !task.links?.some((link) => link.type === "parent"),
    );
    const grouped = {
      backlog: [] as V2Task[],
      todo: [] as V2Task[],
      "in-progress": [] as V2Task[],
      review: [] as V2Task[],
      done: [] as V2Task[],
    } as Record<TaskStatus, V2Task[]>;
    const children = new Map<string, V2Task[]>();
    for (const task of V2_TASKS) {
      const parent = task.links?.find((link) => link.type === "parent");
      if (parent) {
        const list = children.get(parent.taskId) ?? [];
        list.push(task);
        children.set(parent.taskId, list);
      }
    }
    for (const task of rootTasks) grouped[task.status].push(task);
    const totals = Object.fromEntries(
      STATUSES.map((status) => [status, grouped[status].length]),
    ) as Record<TaskStatus, number>;
    return { laneTasks: grouped, laneTotals: totals, childrenByParent: children };
  }, []);

  const noopDrag = () => {};
  return (
    <div className="v2-workspace" style={{ height: "calc(100dvh - 0px)", padding: 16 }}>
      <V2Board
        laneTasks={laneTasks}
        laneTotals={laneTotals}
        filtersActive={false}
        users={V2_USERS}
        selectedId={selectedId}
        activeLane={activeLane}
        drag={null}
        collapsedSubtasks={new Set()}
        childrenByParent={childrenByParent}
        boardScrollRef={scrollRef}
        onActiveLaneChange={setActiveLane}
        onOpenTask={(id) => {
          setSelectedId(id);
          logV2Action("open task", id);
        }}
        onOpenChild={(id) => logV2Action("open child", id)}
        onToggleSubtasks={(id) => logV2Action("toggle subtasks", id)}
        onOpenMenu={(id, anchor) => logV2Action("open menu", { id, anchor: anchor.tagName })}
        onAddTask={(lane) => logV2Action("add task", lane)}
        onClearFilters={() => logV2Action("clear filters")}
        onGripPointerDown={noopDrag}
        onCardPointerDown={noopDrag}
        onKeyboardDrag={(id) => logV2Action("keyboard drag", id)}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <BoardDemo />,
};

function EmptyBoardDemo() {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  return (
    <div className="v2-workspace" style={{ height: "100dvh", padding: 16 }}>
      <V2Board
        laneTasks={{ backlog: [], todo: [], "in-progress": [], review: [], done: [] }}
        laneTotals={{ backlog: 0, todo: 0, "in-progress": 0, review: 0, done: 0 }}
        filtersActive={false}
        users={V2_USERS}
        selectedId={null}
        activeLane="in-progress"
        drag={null}
        collapsedSubtasks={new Set()}
        childrenByParent={new Map()}
        boardScrollRef={scrollRef}
        onActiveLaneChange={() => {}}
        onOpenTask={() => {}}
        onOpenChild={() => {}}
        onToggleSubtasks={() => {}}
        onOpenMenu={() => {}}
        onAddTask={(lane) => logV2Action("add task", lane)}
        onClearFilters={() => {}}
        onGripPointerDown={() => {}}
        onCardPointerDown={() => {}}
        onKeyboardDrag={() => {}}
      />
    </div>
  );
}

export const Empty: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <EmptyBoardDemo />,
};
