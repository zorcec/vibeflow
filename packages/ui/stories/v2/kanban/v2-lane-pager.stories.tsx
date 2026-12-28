import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2LanePager } from "@vibeflow-tools/ui/v2/kanban";
import type { TaskStatus } from "@vibeflow-tools/ui/v2/kanban";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2LanePager> = {
  title: "V2/Kanban/V2LanePager",
  component: V2LanePager,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const COUNTS: Record<TaskStatus, number> = {
  backlog: 6,
  todo: 5,
  "in-progress": 4,
  review: 3,
  done: 11,
};

function LanePagerDemo() {
  const [active, setActive] = useState<TaskStatus>("in-progress");
  return (
    <div style={{ width: 390, border: "1px solid var(--v2-border)", borderRadius: 12, overflow: "hidden" }}>
      <V2LanePager
        activeLane={active}
        counts={COUNTS}
        onSelect={(next) => {
          setActive(next);
          logV2Action("active lane", next);
        }}
        dropLane={active === "review" ? "todo" : null}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <LanePagerDemo />,
};
