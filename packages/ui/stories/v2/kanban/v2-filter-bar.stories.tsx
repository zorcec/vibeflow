import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2FilterBar } from "@vibeflow-tools/ui/v2/kanban";
import type { V2Filter } from "@vibeflow-tools/ui/v2/kanban";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2FilterBar> = {
  title: "V2/Kanban/V2FilterBar",
  component: V2FilterBar,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function FilterBarDemo() {
  const [filter, setFilter] = useState<V2Filter>("all");
  return (
    <div style={{ width: "min(760px, calc(100vw - 48px))", border: "1px solid var(--v2-border)" }}>
      <V2FilterBar
        filter={filter}
        onFilterChange={(next) => {
          setFilter(next);
          logV2Action("filter", next);
        }}
        filtersActive={filter !== "all"}
        resultCountText={filter === "all" ? "29 tasks" : "9 of 29 tasks"}
        onClear={() => {
          setFilter("all");
          logV2Action("clear filters");
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <FilterBarDemo />,
};

export const Filtered: Story = {
  args: {
    filter: "p0",
    onFilterChange: () => {},
    filtersActive: true,
    resultCountText: "3 of 29 tasks",
    onClear: () => logV2Action("clear"),
  },
};
