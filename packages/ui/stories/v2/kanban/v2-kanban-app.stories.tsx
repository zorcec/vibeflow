import type { Meta, StoryObj } from "@storybook/react-vite";
import { V2KanbanApp } from "@vibeflow-tools/ui/v2/kanban";
import { boardFixtures } from "../fixtures";
import { logV2Action } from "../decorators";

const meta: Meta<typeof V2KanbanApp> = {
  title: "V2/Kanban/V2KanbanApp",
  component: V2KanbanApp,
  parameters: { layout: "fullscreen", v2NoFrame: true },
};
export default meta;
type Story = StoryObj<typeof meta>;

function AppStory({
  theme = "light",
  selected = null,
  mode,
  activeLane,
  createLane,
  collapsedSubtasks,
  empty = false,
  loading = false,
}: {
  theme?: "light" | "dark";
  selected?: string | null;
  mode?: "view" | "create" | "edit";
  activeLane?: "backlog" | "todo" | "in-progress" | "review" | "done";
  createLane?: "backlog" | "todo" | "in-progress" | "review" | "done";
  collapsedSubtasks?: readonly string[];
  empty?: boolean;
  loading?: boolean;
}) {
  const data = boardFixtures();
  return (
    <V2KanbanApp
      boardName="Checkout flow"
      live
      users={data.users}
      tasks={empty ? [] : data.tasks}
      comments={empty ? {} : data.comments}
      files={empty ? {} : data.files}
      currentUserId={data.currentUserId}
      initialTheme={theme}
      initialSelectedTaskId={selected}
      initialPanelMode={mode}
      initialActiveLane={activeLane ?? "in-progress"}
      initialCreateLane={createLane ?? "todo"}
      initialCollapsedSubtasks={collapsedSubtasks}
      loading={loading}
      onAction={(event) => logV2Action("kanban action", event)}
      onSettings={() => logV2Action("open board settings")}
    />
  );
}

export const DesktopLight: Story = {
  render: () => <AppStory selected="VF-1377" mode="view" />,
};

export const DesktopDark: Story = {
  render: () => <AppStory theme="dark" selected="VF-1377" mode="view" />,
};

export const DetailEditable: Story = {
  render: () => <AppStory selected="VF-1377" mode="view" activeLane="in-progress" />,
};

export const DetailEdit: Story = {
  render: () => <AppStory selected="VF-1377" mode="edit" />,
};

export const CreateForm: Story = {
  render: () => (
    <AppStory mode="create" activeLane="todo" createLane="todo" />
  ),
};

export const SubtasksCollapsed: Story = {
  render: () => (
    <AppStory
      selected="VF-1377"
      mode="view"
      collapsedSubtasks={["VF-1377"]}
    />
  ),
};

export const EmptyBoard: Story = {
  render: () => <AppStory empty activeLane="todo" />,
};

export const Loading: Story = {
  render: () => <AppStory loading activeLane="in-progress" />,
};

export const MobileBoard: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <AppStory activeLane="in-progress" />,
};

export const MobileDetail: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <AppStory selected="VF-1377" mode="view" activeLane="in-progress" />,
};

export const MobileCreate: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <AppStory mode="create" activeLane="todo" createLane="todo" />,
};

export const DarkDetail: Story = {
  render: () => (
    <AppStory theme="dark" selected="VF-1377" mode="view" activeLane="review" />
  ),
};
