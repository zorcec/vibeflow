import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LanePager } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof LanePager> = {
  title: "V2/Primitives/LanePager",
  component: LanePager,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const ITEMS = [
  { id: "backlog", label: "Backlog", count: 6, tone: "slate" as const },
  { id: "todo", label: "Todo", count: 5, tone: "accent" as const },
  { id: "in-progress", label: "In progress", count: 4, tone: "warn" as const },
  { id: "review", label: "Review", count: 3, tone: "violet" as const },
  { id: "done", label: "Done", count: 11, tone: "ok" as const },
];

function LanePagerDemo() {
  const [value, setValue] = useState("in-progress");
  return (
    <div style={{ width: 390, border: "1px solid var(--v2-border)", borderRadius: 12, overflow: "hidden" }}>
      <LanePager
        items={ITEMS}
        value={value}
        dropId={value === "review" ? "todo" : null}
        onValueChange={(next) => {
          setValue(next);
          logV2Action("lane pager", next);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <LanePagerDemo />,
};
