import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Select } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Select> = {
  title: "V2/Primitives/Select",
  component: Select,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in-progress", label: "In progress" },
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
];

function SelectDemo() {
  const [value, setValue] = useState("in-progress");
  return (
    <div style={{ maxWidth: 280, display: "flex", flexDirection: "column", gap: 12 }}>
      <Select
        value={value}
        options={OPTIONS}
        onValueChange={(next) => {
          setValue(next);
          logV2Action("select changed", next);
        }}
        aria-label="Status"
      />
    </div>
  );
}

export const Field: Story = {
  render: () => <SelectDemo />,
};

export const Variants: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 300 }}>
      <Select value="todo" options={OPTIONS} onValueChange={() => {}} aria-label="Field select" />
      <Select
        variant="inline"
        value="review"
        options={OPTIONS}
        onValueChange={() => {}}
        aria-label="Inline select"
      />
      <div>
        <Select
          variant="pill"
          tone="warn"
          value="in-progress"
          options={OPTIONS}
          onValueChange={() => {}}
          aria-label="Status"
        />
      </div>
      <Select
        value=""
        placeholder="Placeholder"
        options={OPTIONS}
        onValueChange={() => {}}
        error="Pick a lane to continue."
        aria-label="Errored select"
      />
      <Select
        value="done"
        options={OPTIONS}
        onValueChange={() => {}}
        disabled
        aria-label="Disabled select"
      />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <SelectDemo />,
};
