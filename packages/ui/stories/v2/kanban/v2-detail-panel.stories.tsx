import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import {
  V2DetailPanel,
  useV2Kanban,
  type V2PanelMode,
  type V2Theme,
} from "@vibeflow-tools/ui/v2/kanban";
import { boardFixtures } from "../fixtures";
import { logV2Action } from "../decorators";

const meta: Meta<typeof V2DetailPanel> = {
  title: "V2/Kanban/V2DetailPanel",
  component: V2DetailPanel,
  parameters: { layout: "fullscreen", v2NoFrame: true },
};
export default meta;
type Story = StoryObj<typeof meta>;

function DetailHarness({
  mode = "view",
  selected = "VF-1377",
  theme = "light",
}: {
  mode?: V2PanelMode;
  selected?: string | null;
  theme?: V2Theme;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [data] = useState(() => boardFixtures());
  const controller = useV2Kanban({
    tasks: [...data.tasks],
    users: data.users,
    comments: data.comments,
    files: data.files,
    currentUserId: data.currentUserId,
    initialSelectedTaskId: selected,
    initialPanelMode: mode,
    initialTheme: theme,
    rootRef,
    onAction: (event) => logV2Action("detail action", event),
  });
  const selectedComments = controller.selectedId
    ? controller.commentsFor(controller.selectedId)
    : [];
  const selectedFiles = controller.selectedId
    ? controller.filesFor(controller.selectedId)
    : [];
  return (
    <div
      ref={rootRef}
      className="vf2 v2-app"
      data-v2-theme={controller.theme}
    >
      <main className="v2-workspace">
        <div className="v2-spacer" />
        <V2DetailPanel
          mode={controller.panelMode}
          task={controller.selectedTask}
          allTasks={controller.tasks}
          users={controller.users}
          currentUserId={controller.currentUserId}
          draft={controller.draft}
          formError={controller.formError}
          savedTick={controller.savedTick}
          comments={selectedComments}
          files={selectedFiles}
          onClose={controller.closePanel}
          onEdit={() => controller.openEditPanel()}
          onCancelForm={controller.cancelForm}
          onDraftChange={controller.setDraft}
          onSubmitForm={controller.submitForm}
          onPatch={(patch, fields) => {
            if (controller.selectedId) {
              controller.updateTask(controller.selectedId, patch, fields);
            }
          }}
          onParentChange={controller.reparentTask}
          onOpenTask={controller.selectTask}
          onMoveTask={(id, status) => controller.moveTask(id, status, null)}
          onAddSubtask={controller.addSubtask}
          onChangeChildStatus={(id, status) =>
            controller.updateTask(id, { status }, ["status"])
          }
          onUnlinkChild={controller.unlinkSubtask}
          onAddComment={controller.addComment}
          onDeleteComment={controller.deleteComment}
          onUploadFiles={controller.uploadFiles}
          onDeleteFile={controller.deleteFile}
        />
      </main>
    </div>
  );
}

export const View: Story = {
  render: () => <DetailHarness />,
};

export const Dark: Story = {
  render: () => <DetailHarness theme="dark" />,
};

export const EditForm: Story = {
  render: () => <DetailHarness mode="edit" />,
};

export const CreateForm: Story = {
  render: () => <DetailHarness mode="create" selected={null} />,
};

export const ChildTaskBreadcrumb: Story = {
  render: () => <DetailHarness selected="VF-1377.4" />,
};
