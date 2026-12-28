import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Textarea } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Textarea> = {
  title: "V2/Primitives/Textarea",
  component: Textarea,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function TextareaDemo() {
  const [value, setValue] = useState(
    "Safari 17.4 rejects createPaymentIntent when the express sheet opens from a cold WebView cache.",
  );
  return (
    <div style={{ maxWidth: 380 }}>
      <Textarea
        autoExpand
        minHeight={84}
        value={value}
        aria-label="Description"
        placeholder="Add context, links, acceptance criteria…"
        onChange={(event) => {
          setValue(event.currentTarget.value);
          logV2Action("textarea changed", event.currentTarget.value);
        }}
      />
    </div>
  );
}

export const AutoExpand: Story = {
  render: () => <TextareaDemo />,
};

export const States: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 380 }}>
      <Textarea placeholder="Resizable textarea" aria-label="Resizable" />
      <Textarea defaultValue="Bad value" error="Description is too long." aria-label="Error textarea" />
      <Textarea defaultValue="Disabled" disabled aria-label="Disabled textarea" />
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <TextareaDemo />,
};
