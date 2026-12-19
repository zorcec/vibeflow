import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { expectNoA11yViolations } from "../a11y";
import { TeamPanel } from "../../src";
import { themeDecorator } from "../../.storybook/ThemeDecorator";

/**
 * The Team panel (ADR-0008 items 2 and 5, ADR-0009; ticket qns74pma) — ONE
 * component on both boards.
 *
 * The stories that matter are `LocalBoard`/`HostedBoard`: the local one passes the
 * optional footer slot that advertises the online board, the hosted one passes
 * nothing and renders the identical panel. That slot is the only per-host
 * difference; the local CAP is the board's (it refuses a third agent with
 * `LOCAL_TEAM_FULL`), so the panel only ever renders the refusal it is handed —
 * see `FullTeam`. `LiveSessions` covers the socket-with-no-row case (ticket
 * o7o4oj8sn3djgfr0j3wavbuq).
 */
const agents = [
  {
    id: "a1",
    name: "Ada",
    role: "orchestrator" as const,
    harness: "pi" as const,
    harnessVersion: "1.4.0",
    model: "opencode-go/mimo-v2.6-flash" as string | null,
    notify: true,
    settings: {},
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    live: true,
    status: "available" as const,
  },
  {
    id: "a2",
    name: "Bo",
    role: "worker" as const,
    harness: "pi" as const,
    harnessVersion: null,
    model: null as string | null,
    notify: false,
    settings: {},
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    live: false,
    status: "unavailable" as const,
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
    onSetModel: noop,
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
    // No sessions prop ⇒ no live-sessions section at all: a board with no stray
    // sockets renders exactly what it rendered before ticket
    // o7o4oj8sn3djgfr0j3wavbuq.
    await expect(canvas.queryByRole("group", { name: "Live sessions" })).toBeNull();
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

/**
 * The per-agent model field: the row shows the model spec or `default` and
 * reveals an inline editor on click. Deterministic (no focus kept after the
 * click), and axe-clean like every story.
 */
export const ModelField: Story = {
  args: {
    onSetModel: fn(async () => true),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    // Ada carries a model; Bo has none and reads `default`.
    await expect(
      canvas.getByRole("button", { name: "Model for Ada: opencode-go/mimo-v2.6-flash" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Model for Bo: default" }),
    ).toBeInTheDocument();

    // The row reveals an inline editor; Set sends the trimmed model.
    await userEvent.click(canvas.getByRole("button", { name: "Model for Bo: default" }));
    const input = canvas.getByLabelText("Model for Bo");
    await userEvent.type(input, "opencode-go/deepseek-v4.1-flash");
    await userEvent.click(canvas.getByRole("button", { name: "Set model for Bo" }));
    await expect(args.onSetModel).toHaveBeenCalledWith(
      "a2",
      "opencode-go/deepseek-v4.1-flash",
    );
    // Success closes the editor.
    await expect(canvas.queryByLabelText("Model for Bo")).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    await expectNoA11yViolations(canvasElement);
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

/**
 * A live socket with NO row (ticket o7o4oj8sn3djgfr0j3wavbuq) — the one job the
 * deleted Watching badge still had.
 *
 * `pi-1479` is the alias an unnamed attach presents: it streams, it is chatable,
 * and it registers NOTHING by design (`register-attach.ts`: an alias names THIS
 * PROCESS, a name names an agent), so the roster has no row for it. Bo HAS a row,
 * so Bo must appear ONCE — as a row, never twice, under any casing.
 */
export const LiveSessions: Story = {
  args: {
    sessions: [
      { name: "pi-1479", harness: "pi-extension", pid: 1479 },
      { name: "Bo" },
      { name: "bo " },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const section = canvas.getByRole("group", { name: "Live sessions" });
    await expect(within(section).getByText("pi-1479")).toBeInTheDocument();
    await expect(within(section).getByText("unregistered session")).toBeInTheDocument();
    // Harness/pid live in the row tooltip — shown when reported, never invented.
    const sessionRow = section.querySelector('[data-live-session="pi-1479"]') as HTMLElement;
    await expect(sessionRow.getAttribute("title")).toContain("pi-extension");
    await expect(sessionRow.getAttribute("title")).toContain("pid 1479");
    // ONE NAME, ONE ENTRY: both spellings of Bo have a row, so the section holds
    // the ONE unregistered session and nothing else.
    await expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    await expect(
      within(section).getByRole("button", { name: "Chat with pi-1479" }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(canvasElement);
  },
};

/** The three server-derived statuses, one indicator per row (ticket xfa97qigae8um1hkqrmsz9b5). */
export const Statuses: Story = {
  args: {
    agents: [
      { ...agents[0], id: "s1", name: "Working", status: "working", live: true },
      { ...agents[0], id: "s2", name: "Idle", status: "available", live: true },
      { ...agents[1], id: "s3", name: "Dead", status: "unavailable", live: false },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const [name, status] of [
      ["Working", "working"],
      ["Idle", "available"],
      ["Dead", "unavailable"],
    ] as const) {
      const row = canvas.getByText(name).closest("li") as HTMLElement;
      await expect(within(row).getByText(status)).toBeInTheDocument();
      await expect(row.querySelectorAll("[data-agent-status]")).toHaveLength(1);
    }
    await expectNoA11yViolations(canvasElement);
  },
};
