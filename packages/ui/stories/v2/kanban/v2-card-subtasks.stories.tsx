import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2CardSubtasks } from "@vibeflow-tools/ui/v2/kanban";
import { childTasksOf, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2CardSubtasks> = {
  title: "V2/Kanban/V2CardSubtasks",
  component: V2CardSubtasks,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function CardSubtasksDemo() {
  const [expanded, setExpanded] = useState(true);
  const task = getTask("VF-1377");
  return (
    <div className="v2-lane is-active" style={{ width: 288, height: "auto" }}>
      <div className="v2-lane-list" style={{ overflow: "visible" }}>
        <article className="v2-task-card" style={{ cursor: "default" }}>
          <h3 className="v2-card-title" style={{ marginTop: 0 }}>{task.title}</h3>
          <V2CardSubtasks
            task={task}
            children={childTasksOf("VF-1377")}
            expanded={expanded}
            onToggle={(id) => {
              setExpanded((value) => !value);
              logV2Action("toggle subtasks", id);
            }}
            onOpenChild={(id) => logV2Action("open child", id)}
          />
        </article>
      </div>
    </div>
  );
}

export const ExpandedCollapsible: Story = {
  render: () => <CardSubtasksDemo />,
};
