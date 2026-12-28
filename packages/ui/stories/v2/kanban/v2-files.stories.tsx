import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2Files } from "@vibeflow-tools/ui/v2/kanban";
import type { FileEntry } from "@vibeflow-tools/ui/v2/kanban";
import { V2_FILES } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Files> = {
  title: "V2/Kanban/V2Files",
  component: V2Files,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function FilesDemo() {
  const [files, setFiles] = useState<FileEntry[]>(() => [
    ...(V2_FILES["VF-1377"] ?? []),
  ]);
  return (
    <div style={{ maxWidth: 440 }}>
      <V2Files
        files={files}
        onUpload={(next) => {
          const entries: FileEntry[] = next.map((file) => ({
            name: file.name,
            size: file.size,
            mimeType: file.type,
            url:
              typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
                ? URL.createObjectURL(file)
                : "",
            createdAt: new Date().toISOString(),
          }));
          setFiles((current) => [...current, ...entries]);
          logV2Action("upload files", next.map((file) => file.name));
        }}
        onDelete={(name) => {
          setFiles((current) => current.filter((file) => file.name !== name));
          logV2Action("delete file", name);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <FilesDemo />,
};

export const Empty: Story = {
  render: () => (
    <div style={{ maxWidth: 440 }}>
      <V2Files
        files={[]}
        onUpload={(next) => logV2Action("upload files", next.length)}
      />
    </div>
  ),
};
