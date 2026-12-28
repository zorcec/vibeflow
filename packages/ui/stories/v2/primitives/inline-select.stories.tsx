import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { InlineSelect } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof InlineSelect> = {
  title: "V2/Primitives/InlineSelect",
  component: InlineSelect,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const PRIORITIES = [
  { value: "Critical", label: "P0 · Critical" },
  { value: "High", label: "P1 · High" },
  { value: "Medium", label: "P2 · Medium" },
  { value: "Low", label: "P3 · Low" },
];

function InlineSelectDemo() {
  const [value, setValue] = useState("High");
  return (
    <div style={{ width: 220 }}>
      <InlineSelect
        value={value}
        options={PRIORITIES}
        aria-label="Priority"
        onValueChange={(next) => {
          setValue(next);
          logV2Action("inline select", next);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <InlineSelectDemo />,
};

export const Tones: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, width: 200 }}>
      <InlineSelect value="in-progress" tone="warn" options={[{ value: "in-progress", label: "In progress" }, { value: "review", label: "Review" }]} onValueChange={() => {}} aria-label="Status tone" />
      <InlineSelect value="done" tone="ok" options={[{ value: "done", label: "Done" }, { value: "todo", label: "Todo" }]} onValueChange={() => {}} aria-label="Done tone" />
    </div>
  ),
};
