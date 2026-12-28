import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Checkbox } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Checkbox> = {
  title: "V2/Primitives/Checkbox",
  component: Checkbox,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function CheckboxDemo() {
  const [checked, setChecked] = useState(true);
  return (
    <Checkbox
      label="Only show tasks that need attention"
      checked={checked}
      onChange={(event) => {
        setChecked(event.currentTarget.checked);
        logV2Action("checkbox changed", event.currentTarget.checked);
      }}
    />
  );
}

export const Default: Story = {
  render: () => <CheckboxDemo />,
};

export const States: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <Checkbox label="Unchecked" aria-label="Unchecked" />
      <Checkbox label="Checked" defaultChecked aria-label="Checked" />
      <Checkbox label="Disabled" disabled aria-label="Disabled" />
      <Checkbox label="Disabled checked" disabled defaultChecked aria-label="Disabled checked" />
    </div>
  ),
};
