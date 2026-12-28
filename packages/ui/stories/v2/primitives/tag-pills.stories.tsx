import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TagPills } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof TagPills> = {
  title: "V2/Primitives/TagPills",
  component: TagPills,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function TagPillsDemo() {
  const [tags, setTags] = useState(["payments", "ios", "express", "reliability"]);
  return (
    <div style={{ maxWidth: 280 }}>
      <TagPills
        tags={tags}
        onRemove={(tag) => {
          setTags((current) => current.filter((entry) => entry !== tag));
          logV2Action("pill removed", tag);
        }}
      />
      <button
        type="button"
        className="v2-btn v2-btn-ghost v2-btn-sm"
        style={{ marginTop: 10 }}
        onClick={() => setTags(["payments", "ios", "express", "reliability"])}
      >
        Reset
      </button>
    </div>
  );
}

export const Default: Story = {
  render: () => <TagPillsDemo />,
};

export const Overflow: Story = {
  args: { tags: ["payments", "ios", "express", "reliability"], max: 2 },
};
