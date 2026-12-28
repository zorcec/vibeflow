import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { InlineInput } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof InlineInput> = {
  title: "V2/Primitives/InlineInput",
  component: InlineInput,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function InlineInputDemo() {
  const [value, setValue] = useState("fix/VF-1377-safari-intent");
  return (
    <div style={{ width: 240 }}>
      <InlineInput
        mono
        value={value}
        aria-label="Branch"
        placeholder="branch name"
        onChange={(event) => {
          setValue(event.currentTarget.value);
          logV2Action("inline input", event.currentTarget.value);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <InlineInputDemo />,
};

export const ReadOnly: Story = {
  args: { mono: true, defaultValue: "fix/VF-1377-safari-intent", readOnly: true, "aria-label": "Branch" },
};
