import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { TeamPanel } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The Team panel (ADR-0009; ticket qns74pma) — ONE component on both boards.
 *
 * The stories that matter are the last two: `LocalBoard` passes the optional
 * footer slot that advertises the online board, `HostedBoard` passes nothing and
 * renders the identical panel. That slot is the only per-host difference; the
 * local CAP is the board's (it refuses a third agent with `LOCAL_TEAM_FULL`),
 * so the panel only ever renders the refusal it is handed — see `FullTeam`.
 */
const agents = [
  {
    id: "a1",
    name: "Ada",
    role: "orchestrator" as const,
    harness: "pi" as const,
    harnessVersion: "1.4.0",
    notify: true,
    settings: {},
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    live: true,
  },
  {
    id: "a2",
    name: "Bo",
    role: "worker" as const,
    harness: "pi" as const,
    harnessVersion: null,
    notify: false,
    settings: {},
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    live: false,
  },
];

const noop = async (): Promise<boolean> => true;

const meta: Meta<typeof TeamPanel> = {
  title: "Design System/Kanban/TeamPanel",
  component: TeamPanel,
  decorators: [themeDecorator],
  args: {
    agents,
    orchestrator: "Ada",
    loading: false,
    refusal: null,
    onAdd: noop,
    onPromote: noop,
    onRemove: noop,
    onToggleNotify: noop,
    onOpenChat: () => {},
    onClearRefusal: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof TeamPanel>;

/** A hosted board: the roster, no advertisement, no cap. */
export const HostedBoard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("dialog", { name: "Team" })).toBeInTheDocument();
    await expect(canvas.getAllByRole("listitem")).toHaveLength(2);
    await expect(canvas.queryByText(/online board runs a full team/)).toBeNull();
    await expectNoA11yViolations(canvasElement);
  },
};

/** A local board: the same panel, and the one line that names the way out. */
export const LocalBoard: Story = {
  args: {
    // The host's own node, with token utilities (not raw colour vars): the
    // local board's real slot is styled the same way.
    adSlot: (
      <p className="mt-2.5 text-xs leading-normal text-text-faint">
        one orchestrator + one worker here; the online board runs a full team —{" "}
        <a href="https://app.vibeflow.tools" className="text-agent">
          app.vibeflow.tools
        </a>
      </p>
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/online board runs a full team/)).toBeInTheDocument();
  },
};

/** The local cap's refusal, shown verbatim: the code as data, the sentence as prose. */
export const FullTeam: Story = {
  args: {
    refusal: {
      code: "LOCAL_TEAM_FULL",
      message:
        "This board runs a local team of one orchestrator + one worker, and it is full. Existing agents stay listed — remove one to make room, or run a full team on the online board at https://app.vibeflow.tools.",
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = canvas.getByRole("alert");
    await expect(alert).toHaveTextContent("LOCAL_TEAM_FULL");
    // Grandfathering: the rows stay LISTED; the cap refuses the next addition.
    await expect(canvas.getAllByRole("listitem")).toHaveLength(2);
  },
};

/** An empty board: what to do first, and the command that does it. */
export const Empty: Story = {
  args: { agents: [], orchestrator: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/No agents yet/)).toBeInTheDocument();
  },
};
