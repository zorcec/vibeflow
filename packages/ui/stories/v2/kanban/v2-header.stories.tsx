import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2Header } from "@vibeflow-tools/ui/v2/kanban";
import { V2_USERS, V2_CURRENT_USER } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Header> = {
  title: "V2/Kanban/V2Header",
  component: V2Header,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function HeaderDemo() {
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  return (
    <div className="vf2" data-vf2-theme={theme} style={{ width: "min(1100px, calc(100vw - 48px))" }}>
      <V2Header
        boardName="Checkout flow"
        live
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
          logV2Action("search changed", next);
        }}
        onClearSearch={() => setQuery("")}
        users={V2_USERS}
        currentUserId={V2_CURRENT_USER}
        theme={theme}
        onToggleTheme={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
        onNewTask={() => logV2Action("new task")}
        onSettings={() => logV2Action("settings")}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <HeaderDemo />,
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => <HeaderDemo />,
};
