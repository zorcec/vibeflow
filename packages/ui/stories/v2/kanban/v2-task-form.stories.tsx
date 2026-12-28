import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  V2TaskForm,
  draftFromTask,
  makeDraft,
  type V2TaskDraft,
} from "@vibeflow-tools/ui/v2/kanban";
import { V2_CURRENT_USER, V2_TASKS, V2_USERS, getTask } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2TaskForm> = {
  title: "V2/Kanban/V2TaskForm",
  component: V2TaskForm,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

const PARENTS = V2_TASKS.filter(
  (task) => !task.links?.some((link) => link.type === "parent"),
);

function FormDemo({
  initial,
  mode,
  error,
}: {
  initial: V2TaskDraft;
  mode: "create" | "edit";
  error?: string | null;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <div style={{ maxWidth: 480 }}>
      <V2TaskForm
        mode={mode}
        draft={draft}
        onChange={setDraft}
        onSubmit={() => logV2Action("submit task form", { mode, draft })}
        onCancel={() => logV2Action("cancel task form")}
        error={error ?? null}
        users={V2_USERS}
        parentCandidates={PARENTS}
      />
    </div>
  );
}

export const Create: Story = {
  render: () => (
    <FormDemo mode="create" initial={makeDraft(V2_USERS, V2_CURRENT_USER, "todo")} />
  ),
};

export const Edit: Story = {
  render: () => (
    <FormDemo mode="edit" initial={draftFromTask(getTask("VF-1377"))} />
  ),
};

export const ValidationError: Story = {
  render: () => (
    <FormDemo
      mode="create"
      initial={makeDraft(V2_USERS, V2_CURRENT_USER, "todo")}
      error="Title is required."
    />
  ),
};

export const Dark: Story = {
  parameters: { v2Theme: "dark" },
  render: () => (
    <FormDemo mode="edit" initial={draftFromTask(getTask("VF-1377"))} />
  ),
};
