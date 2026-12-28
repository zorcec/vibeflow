import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button, Input, Popover } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Popover> = {
  title: "V2/Primitives/Popover",
  component: Popover,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function PopoverDemo() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("Checkout flow");
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Board filter"
      side="bottom"
      align="start"
      trigger={<Button variant="secondary">Board options</Button>}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <strong style={{ fontSize: 12 }}>Board name</strong>
        <Input
          value={name}
          aria-label="Board name"
          onChange={(event) => {
            setName(event.currentTarget.value);
            logV2Action("popover board name", event.currentTarget.value);
          }}
        />
      </div>
    </Popover>
  );
}

export const Default: Story = {
  render: () => <PopoverDemo />,
};
