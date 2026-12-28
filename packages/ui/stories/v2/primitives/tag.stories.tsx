import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Tag } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof Tag> = {
  title: "V2/Primitives/Tag",
  component: Tag,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { children: "payments" },
};

function RemovableTagDemo() {
  const [tags, setTags] = useState(["payments", "ios", "express"]);
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {tags.map((tag) => (
        <Tag
          key={tag}
          removable
          onRemove={() => {
            setTags((current) => current.filter((entry) => entry !== tag));
            logV2Action("tag removed", tag);
          }}
        >
          {tag}
        </Tag>
      ))}
      {tags.length === 0 ? <span style={{ fontSize: 12 }}>All tags removed</span> : null}
    </div>
  );
}

export const Removable: Story = {
  render: () => <RemovableTagDemo />,
};

export const OverflowCount: Story = {
  args: { children: "+2", className: "v2-tag-more" },
};
