import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { V2Comments } from "@vibeflow-tools/ui/v2/kanban";
import type { Comment } from "@vibeflow-tools/ui/v2/kanban";
import { V2_COMMENTS, V2_CURRENT_USER, V2_TASKS, V2_USERS } from "../fixtures";
import { logV2Action, vf2Decorator } from "../decorators";

const meta: Meta<typeof V2Comments> = {
  title: "V2/Kanban/V2Comments",
  component: V2Comments,
  decorators: [vf2Decorator],
};
export default meta;
type Story = StoryObj<typeof meta>;

function CommentsDemo() {
  const [comments, setComments] = useState<Comment[]>(() => [
    ...(V2_COMMENTS["VF-1377"] ?? []),
  ]);
  return (
    <div style={{ maxWidth: 440 }}>
      <V2Comments
        comments={comments}
        users={V2_USERS}
        tasks={V2_TASKS}
        currentUserId={V2_CURRENT_USER}
        onAdd={(text) => {
          setComments((current) => [
            ...current,
            {
              id: `comment-${current.length + 1}`,
              author: V2_CURRENT_USER,
              authorName: "Mira Kavanagh",
              text,
              createdAt: new Date().toISOString(),
              type: "comment",
              isOwnComment: true,
            },
          ]);
          logV2Action("add comment", text);
        }}
        onDelete={(commentId) => {
          setComments((current) =>
            current.filter((comment) => comment.id !== commentId),
          );
          logV2Action("delete comment", commentId);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <CommentsDemo />,
};

export const Empty: Story = {
  render: () => (
    <div style={{ maxWidth: 440 }}>
      <V2Comments
        comments={[]}
        users={V2_USERS}
        tasks={V2_TASKS}
        currentUserId={V2_CURRENT_USER}
        onAdd={(text) => logV2Action("add comment", text)}
        onDelete={(id) => logV2Action("delete comment", id)}
      />
    </div>
  ),
};
