import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Input } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Input> = {
  title: "V2/Primitives/Input",
  component: Input,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function InputDemo() {
  const [value, setValue] = useState("Payment intent fails on Safari 17.4");
  return (
    <div style={{ maxWidth: 340 }}>
      <Input
        value={value}
        placeholder="What needs to be done?"
        aria-label="Task title"
        onChange={(event) => {
          setValue(event.currentTarget.value);
          logV2Action("input changed", event.currentTarget.value);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <InputDemo />,
};

export const States: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 340 }}>
      <Input placeholder="Empty input" aria-label="Empty" />
      <Input defaultValue="Searching for task" size="sm" aria-label="Small input" />
      <Input defaultValue="Bad value" error="Title is required." aria-label="Error input" />
      <Input defaultValue="Read only" readOnly aria-label="Read only input" />
      <Input defaultValue="Disabled" disabled aria-label="Disabled input" />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <InputDemo />,
};
