import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof Badge> = {
  title: "V2/Primitives/Badge",
  component: Badge,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Tones: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <Badge tone="neutral">Neutral</Badge>
      <Badge tone="slate" dot>Slate</Badge>
      <Badge tone="accent" dot>Accent</Badge>
      <Badge tone="ok" dot>Verified</Badge>
      <Badge tone="warn" dot>Warning</Badge>
      <Badge tone="danger" dot>Blocked</Badge>
      <Badge tone="violet" dot>Review</Badge>
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <Badge size="sm" tone="accent">Small</Badge>
      <Badge size="md" tone="accent">Medium</Badge>
    </div>
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <Badge tone="ok" dot>Verified</Badge>,
};
