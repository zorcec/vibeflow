import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TagInput } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof TagInput> = {
  title: "V2/Primitives/TagInput",
  component: TagInput,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function TagInputDemo() {
  const [tags, setTags] = useState(["payments", "ios"]);
  return (
    <div style={{ maxWidth: 340 }}>
      <TagInput
        value={tags}
        placeholder="payments, ios"
        aria-label="Tags"
        onChange={(next) => {
          setTags(next);
          logV2Action("tags changed", next);
        }}
      />
      <p style={{ marginTop: 10, fontSize: 12 }}>{tags.length} tags</p>
    </div>
  );
}

export const Field: Story = {
  render: () => <TagInputDemo />,
};

export const Inline: Story = {
  render: () => {
    const [tags, setTags] = useState(["express", "checkout"]);
    return (
      <div style={{ maxWidth: 300 }}>
        <TagInput variant="inline" value={tags} onChange={setTags} aria-label="Tags" />
      </div>
    );
  },
};

export const Empty: Story = {
  args: {
    value: [],
    onChange: () => {},
    placeholder: "Add tags, comma separated",
    "aria-label": "Tags",
  },
};
