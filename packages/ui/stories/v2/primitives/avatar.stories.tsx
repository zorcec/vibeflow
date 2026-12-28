import type { Meta, StoryObj } from "@storybook/react-vite";
import { Avatar } from "@vibeflow-tools/ui/v2";
import { vf2Decorator } from "../decorators";

const meta: Meta<typeof Avatar> = {
  title: "V2/Primitives/Avatar",
  component: Avatar,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

export const Tones: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <Avatar name="Mira Kavanagh" initials="MK" tone="blue" />
      <Avatar name="Sam Oduya" initials="SO" tone="green" />
      <Avatar name="Ana Petrova" initials="AP" tone="amber" />
      <Avatar name="Mei Lin" initials="ML" tone="violet" />
      <Avatar name="Tomás Rivera" initials="TR" tone="pink" />
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <Avatar name="Small" initials="SM" tone="blue" size="sm" />
      <Avatar name="Medium" initials="MD" tone="green" size="md" />
      <Avatar name="Large" initials="LG" tone="violet" size="lg" />
    </div>
  ),
};
