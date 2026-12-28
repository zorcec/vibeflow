import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { Menu } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Menu> = {
  title: "V2/Primitives/Menu",
  component: Menu,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function MenuDemo() {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("in-progress");
  const lanes = [
    { id: "backlog", label: "Backlog", tone: "slate" as const },
    { id: "todo", label: "Todo", tone: "accent" as const },
    { id: "in-progress", label: "In progress", tone: "warn" as const },
    { id: "review", label: "Review", tone: "violet" as const },
    { id: "done", label: "Done", tone: "ok" as const },
  ];
  return (
    <div>
      <button
        ref={triggerRef}
        type="button"
        className="v2-btn v2-btn-secondary"
        onClick={() => setOpen((value) => !value)}
      >
        Move task
      </button>
      <Menu
        open={open}
        anchor={triggerRef.current}
        onClose={() => setOpen(false)}
        label="Move task"
        heading="Move to lane"
        items={[
          ...lanes.map((lane) => ({
            id: lane.id,
            label: lane.label,
            tone: lane.tone,
            current: lane.id === current,
            onSelect: () => {
              setCurrent(lane.id);
              logV2Action("menu move", lane.id);
            },
          })),
          {
            id: "details",
            label: "Open details",
            separatorBefore: true,
            onSelect: () => logV2Action("menu open details"),
          },
        ]}
      />
      <p style={{ marginTop: 12, fontSize: 12 }}>Current lane: {current}</p>
    </div>
  );
}

export const Default: Story = {
  render: () => <MenuDemo />,
};
