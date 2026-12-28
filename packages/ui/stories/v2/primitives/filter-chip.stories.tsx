import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { FilterChip } from "@vibeflow-tools/ui/v2";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof FilterChip> = {
  title: "V2/Primitives/FilterChip",
  component: FilterChip,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function FilterBarDemo() {
  const [active, setActive] = useState("all");
  const filters = [
    { id: "all", label: "All" },
    { id: "mine", label: "My tasks" },
    { id: "p0", label: "P0", tone: "danger" as const },
    { id: "bug", label: "Bugs" },
    { id: "verified", label: "Verified", tone: "ok" as const },
  ];
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {filters.map((filter) => (
        <FilterChip
          key={filter.id}
          label={filter.label}
          tone={filter.tone}
          active={active === filter.id}
          onToggle={() => {
            setActive(filter.id);
            logV2Action("filter changed", filter.id);
          }}
        />
      ))}
    </div>
  );
}

export const FilterBar: Story = {
  render: () => <FilterBarDemo />,
};

export const Disabled: Story = {
  args: { label: "Verified", active: false, tone: "ok", disabled: true, onToggle: () => {} },
};
