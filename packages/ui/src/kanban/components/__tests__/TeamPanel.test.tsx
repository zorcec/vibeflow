// @vitest-environment jsdom
/**
 * The Team panel (ADR-0008 item 6; ADR-0009; tickets plzvokfpxhgr5md8k260n3ef,
 * zbkc70peszl0dmts6ur0htwo).
 *
 * Owner decision (2026-12-19): the panel is MINIMAL — agents as compact rows in
 * a narrow panel, not cards. The assertions cover:
 *
 *  - BEHAVIOUR the human drives: a REFUSED act keeps what was typed (the fix is
 *    usually one character away) and the board's named refusal
 *    (`AGENT_NAME_TAKEN`) is shown verbatim rather than replaced by "something
 *    went wrong". There is NO add form (ticket odt4voc9wd858a0gx4g1fa2f) —
 *    agents are created with `vibeflow agents add`, and the panel only renders
 *    that command;
 *  - LAYOUT the browser measured: the row is one compact hairline-separated
 *    line (no card box), all icon actions live in one non-shrinking group, and
 *    the panel stays 320px wide. jsdom has no layout engine, so this pins the
 *    CSS contract; the rendering itself is verified in a real browser.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { TeamPanel } from "../TeamPanel";
import type { TeamAgent, TeamRefusal } from "../use-agents";
import type { LiveSession } from "../use-live-sessions";

afterEach(() => cleanup());

function agent(over: Partial<TeamAgent> & { id: string; name: string }): TeamAgent {
  return {
    role: "worker",
    harness: "pi",
    harnessVersion: null,
    model: null,
    notify: false,
    settings: {},
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    live: false,
    ...over,
  };
}

const AGENTS: TeamAgent[] = [
  agent({ id: "a1", name: "Ada", role: "orchestrator", notify: true }),
  agent({ id: "a2", name: "ProbeWorker" }),
  agent({ id: "a3", name: "ProbeIdle", live: true }),
];

interface Overrides {
  agents?: TeamAgent[];
  orchestrator?: string | null;
  refusal?: TeamRefusal | null;
  sessions?: readonly LiveSession[];
  onPromote?: (agentId: string) => Promise<boolean>;
  onRemove?: (agentId: string) => Promise<boolean>;
  onToggleNotify?: (agentId: string, notify: boolean) => Promise<boolean>;
  onSetModel?: (agentId: string, model: string | null) => Promise<boolean>;
  onSetNotificationFilter?: (
    agentId: string,
    filter: Record<string, string | string[]> | null,
  ) => Promise<boolean>;
  adSlot?: React.ReactNode;
}

function renderPanel(over: Overrides = {}) {
  const props = {
    agents: over.agents ?? AGENTS,
    orchestrator: over.orchestrator ?? "Ada",
    loading: false,
    refusal: over.refusal ?? null,
    onPromote: over.onPromote ?? vi.fn(async () => true),
    onRemove: over.onRemove ?? vi.fn(async () => true),
    onToggleNotify: over.onToggleNotify ?? vi.fn(async () => true),
    onSetModel: over.onSetModel ?? vi.fn(async () => true),
    // Both boards pass it, so the DEFAULT roster renders the chip — the layout
    // contract below therefore sees the real row, not a stripped one.
    onSetNotificationFilter: over.onSetNotificationFilter ?? vi.fn(async () => true),
    onOpenChat: vi.fn(),
    onClearRefusal: vi.fn(),
    onClose: vi.fn(),
    ...(over.adSlot !== undefined ? { adSlot: over.adSlot } : {}),
    ...(over.sessions !== undefined ? { sessions: over.sessions } : {}),
  };
  render(<TeamPanel {...props} />);
  return props;
}

/** The row that owns `name` — keyed by the row's own data attribute, never by row text. */
function rowFor(name: string): HTMLElement {
  const row = screen
    .getAllByRole("listitem")
    .find((li) => li.getAttribute("data-agent-row") === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row as HTMLElement;
}

describe("TeamPanel — what the panel shows", () => {
  it("states the identity rule in one short line", () => {
    renderPanel();
    expect(screen.getByText(/unique per board/i)).toBeTruthy();
    expect(screen.getByText(/cannot be taken over while streaming/i)).toBeTruthy();
  });

  it("renders one row per agent, with the name visible as text", () => {
    renderPanel();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    for (const name of ["Ada", "ProbeWorker", "ProbeIdle"]) {
      expect(within(rowFor(name)).getByText(name)).toBeDefined();
    }
  });

  it("marks the orchestrator row 'front door' and offers no promotion there", () => {
    renderPanel();
    expect(within(rowFor("Ada")).getByText("front door")).toBeDefined();
    expect(within(rowFor("Ada")).queryByRole("button", { name: /^Promote/ })).toBeNull();
  });

  it("names whose front door a promotion replaces", () => {
    renderPanel();
    const promote = within(rowFor("ProbeWorker")).getByRole("button", {
      name: "Promote ProbeWorker (replaces Ada)",
    });
    expect(promote.getAttribute("title")).toContain("Ada becomes a worker");
  });

  it("disables Remove on a streaming agent and says why", () => {
    renderPanel();
    const remove = within(rowFor("ProbeIdle")).getByRole("button", {
      name: "ProbeIdle is streaming — stop it first",
    });
    expect((remove as HTMLButtonElement).disabled).toBe(true);
    const idleRemove = within(rowFor("ProbeWorker")).getByRole("button", {
      name: "Remove ProbeWorker",
    });
    expect((idleRemove as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows each agent's status and keeps harness/meta in the row tooltip", () => {
    renderPanel();
    expect(within(rowFor("ProbeWorker")).getByText("unavailable")).toBeDefined();
    expect(within(rowFor("ProbeIdle")).getByText("available")).toBeDefined();
    expect(rowFor("Ada").getAttribute("title")).toContain("wakes on work");
    expect(rowFor("ProbeWorker").getAttribute("title")).toContain("not woken");
  });

  it("renders exactly ONE status indicator per row for working / available / unavailable", () => {
    renderPanel({
      agents: [
        agent({ id: "w1", name: "Working", status: "working", live: true }),
        agent({ id: "w2", name: "Idle", status: "available", live: true }),
        agent({ id: "w3", name: "Dead", status: "unavailable", live: false }),
      ],
    });
    for (const [name, status] of [
      ["Working", "working"],
      ["Idle", "available"],
      ["Dead", "unavailable"],
    ] as const) {
      const row = rowFor(name);
      // One dot and one status label — no second online/offline badge.
      const dots = row.querySelectorAll(`[data-agent-status="${status}"]`);
      expect(dots).toHaveLength(1);
      expect(row.querySelectorAll("[data-agent-status]")).toHaveLength(1);
      expect(row.querySelector(`[data-agent-status-label="${status}"]`)?.textContent).toBe(status);
      expect(within(row).queryByText(/online|offline/)).toBeNull();
    }
  });

  it("shows the board's named refusal verbatim, not a generic failure", () => {
    renderPanel({
      refusal: {
        code: "AGENT_NAME_TAKEN",
        message: 'An agent named "Ada" already exists on this board.',
      },
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("AGENT_NAME_TAKEN");
    expect(alert.textContent).toContain('An agent named "Ada" already exists on this board.');
  });
});

/**
 * The CLI is the ONLY door that adds an agent (ticket odt4voc9wd858a0gx4g1fa2f):
 * the panel's name input + Add button duplicated `vibeflow agents add` and the
 * MCP surface has no add-agent tool, so the UI door was removed. What must stay
 * is pinned here: no name box anywhere, and the copyable command — now the only
 * discovery path — in the empty state.
 */
describe("TeamPanel — the CLI is the only way to add an agent", () => {
  it("offers NO name input and NO Add button anywhere in the panel", () => {
    renderPanel();
    const panel = screen.getByRole("dialog", { name: "Team" });
    expect(within(panel).queryByLabelText("New agent name")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Add" })).toBeNull();
    // The roster's own acts are untouched: chat, notify, promote, remove, model.
    expect(within(rowFor("ProbeWorker")).queryByRole("button", { name: "Chat with ProbeWorker" })).not.toBeNull();
    expect(within(rowFor("ProbeWorker")).queryByRole("switch")).not.toBeNull();
    expect(within(rowFor("ProbeWorker")).queryByRole("button", { name: /^Promote/ })).not.toBeNull();
    expect(within(rowFor("ProbeWorker")).queryByRole("button", { name: "Remove ProbeWorker" })).not.toBeNull();
    expect(within(rowFor("ProbeWorker")).queryByRole("button", { name: "Model for ProbeWorker: default" })).not.toBeNull();
  });

  it("shows the copyable `vibeflow agents add` command in the empty state", () => {
    renderPanel({ agents: [] });
    expect(screen.getByText("No agents yet.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Copy: vibeflow agents add --name <name>" }),
    ).toBeTruthy();
  });
});

describe("TeamPanel — minimal rows, not cards", () => {
  it("is a small panel with compact hairline-separated rows", () => {
    renderPanel();
    const panel = screen.getByRole("dialog", { name: "Team" });
    expect(panel.style.width).toBe("320px");
    expect(panel.style.padding).toBe("10px");

    const row = rowFor("ProbeWorker");
    // One line: hairline under it, no card box / background.
    expect(row.style.padding).toBe("5px 2px");
    expect(row.style.borderBottom).toContain("1px solid");
    expect(row.style.borderRadius).toBe("");
    expect(row.style.background).toBe("transparent");
  });

  it("keeps every action in one non-shrinking icon group and never squeezes the name", () => {
    renderPanel();
    const row = rowFor("ProbeWorker");
    // The model chip and the filter chip are their own affordances on the row
    // (not among the four icons): chat, notify (switch), promote, remove stay
    // in one group.
    const modelChip = within(row).getByRole("button", {
      name: "Model for ProbeWorker: default",
    });
    const filterChip = within(row).getByRole("button", {
      name: "Notification filter for ProbeWorker: no filter",
    });
    const actions = [
      ...within(row).getAllByRole("button"),
      within(row).getByRole("switch"),
    ].filter((element) => element !== modelChip && element !== filterChip);
    expect(actions).toHaveLength(4);
    const group = actions[0]?.parentElement as HTMLElement;
    for (const action of actions) {
      expect(action.parentElement).toBe(group);
    }
    expect(group.style.flexShrink).toBe("0");
    expect(modelChip.parentElement).toBe(row);
    expect(filterChip.parentElement).toBe(row);

    // The identifier is the only shrinkable child, with ellipsis overflow.
    const nameSpan = within(row).getByText("ProbeWorker");
    expect(nameSpan.style.minWidth).toBe("0px");
    expect(nameSpan.style.textOverflow).toBe("ellipsis");
  });
});

describe("TeamPanel — the per-agent model field", () => {
  it("shows the model spec when set and 'default' when the row carries none", () => {
    renderPanel({
      agents: [
        agent({ id: "a1", name: "Ada", role: "orchestrator", model: "opencode-go/mimo-v2.6-flash" }),
        agent({ id: "a2", name: "Bo", model: null }),
      ],
      orchestrator: "Ada",
    });
    expect(
      within(rowFor("Ada")).getByRole("button", {
        name: "Model for Ada: opencode-go/mimo-v2.6-flash",
      }).textContent,
    ).toBe("opencode-go/mimo-v2.6-flash");
    expect(
      within(rowFor("Bo")).getByRole("button", { name: "Model for Bo: default" }).textContent,
    ).toBe("default");
  });

  it("reveals an inline editor on the row, sets the trimmed model, and closes on success", async () => {
    const user = userEvent.setup();
    const onSetModel = vi.fn(async () => true);
    renderPanel({ onSetModel });

    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Model for ProbeWorker: default",
      }),
    );
    const editor = rowFor("ProbeWorker").querySelector('[data-model-editor="ProbeWorker"]');
    expect(editor).not.toBeNull();
    const input = within(rowFor("ProbeWorker")).getByLabelText("Model for ProbeWorker");
    await user.type(input, "  provider/id:max  ");
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", { name: "Set model for ProbeWorker" }),
    );

    expect(onSetModel).toHaveBeenCalledWith("a2", "provider/id:max");
    expect(rowFor("ProbeWorker").querySelector('[data-model-editor="ProbeWorker"]')).toBeNull();
  });

  it("Clear sends null (harness default) and closes on success", async () => {
    const user = userEvent.setup();
    const onSetModel = vi.fn(async () => true);
    renderPanel({
      onSetModel,
      agents: [agent({ id: "a2", name: "ProbeWorker", model: "provider/id" })],
    });

    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Model for ProbeWorker: provider/id",
      }),
    );
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", { name: "Clear model for ProbeWorker" }),
    );

    expect(onSetModel).toHaveBeenCalledWith("a2", null);
    expect(rowFor("ProbeWorker").querySelector('[data-model-editor="ProbeWorker"]')).toBeNull();
  });

  it("keeps the editor open when the board refuses the model, and renders AGENT_MODEL_INVALID", async () => {
    const user = userEvent.setup();
    const onSetModel = vi.fn(async () => false);
    renderPanel({
      onSetModel,
      refusal: {
        code: "AGENT_MODEL_INVALID",
        message:
          "A model cannot contain whitespace inside — write one token (provider/id, optionally :<thinking>).",
      },
    });

    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Model for ProbeWorker: default",
      }),
    );
    const input = within(rowFor("ProbeWorker")).getByLabelText("Model for ProbeWorker");
    await user.type(input, "two tokens");
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", { name: "Set model for ProbeWorker" }),
    );

    expect(onSetModel).toHaveBeenCalledWith("a2", "two tokens");
    // The refusal surface shows the named code and the board's sentence.
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("AGENT_MODEL_INVALID");
    expect(alert.textContent).toContain("A model cannot contain whitespace inside");
    // A refusal keeps the editor open with what was typed so it can be fixed.
    expect(rowFor("ProbeWorker").querySelector('[data-model-editor="ProbeWorker"]')).not.toBeNull();
    expect((input as HTMLInputElement).value).toBe("two tokens");
  });
});

describe("TeamPanel — the notification-filter editor (d7hb4f5i)", () => {
  /** Open the inline editor on `name`'s row (the chip, by its aria-label prefix). */
  const openEditor = async (
    user: ReturnType<typeof userEvent.setup>,
    name: string,
  ): Promise<HTMLElement> => {
    const row = rowFor(name);
    await user.click(
      within(row).getByRole("button", { name: new RegExp(`^Notification filter for ${name}`) }),
    );
    return row;
  };

  it("shows the row's stored filter on the chip and reads the SERVER's value back in the editor", async () => {
    const user = userEvent.setup();
    renderPanel({
      agents: [
        agent({
          id: "a2",
          name: "ProbeWorker",
          notificationFilter: { type: ["task.comment"], status: "in-progress" },
        }),
      ],
    });
    const row = rowFor("ProbeWorker");
    expect(
      within(row).getByRole("button", {
        name: "Notification filter for ProbeWorker: type=task.comment, status=in-progress",
      }).textContent,
    ).toBe("type=task.comment, status=in-progress");

    await openEditor(user, "ProbeWorker");
    const editor = row.querySelector('[data-filter-editor="ProbeWorker"]');
    expect(editor).not.toBeNull();
    // The stored value AS THE SERVER ANSWERED IT. The panel never resolves the
    // effective filter — flags and filter files beat this row, and only the
    // server owns that ladder.
    expect(row.querySelector("[data-filter-stored]")?.textContent).toBe(
      "stored: type=task.comment, status=in-progress",
    );
    // The one-line precedence hint the ticket asks for.
    expect(editor?.textContent).toContain("CLI flags / filter files override this row.");
  });

  it("sets ONE dimension at a time, applied to the row's own stored filter", async () => {
    const user = userEvent.setup();
    const onSetNotificationFilter = vi.fn(async () => true);
    renderPanel({
      onSetNotificationFilter,
      agents: [
        agent({ id: "a2", name: "ProbeWorker", notificationFilter: { status: "in-progress" } }),
      ],
    });
    await openEditor(user, "ProbeWorker");
    const input = within(rowFor("ProbeWorker")).getByLabelText(
      "Set one notification filter dimension for ProbeWorker",
    );
    await user.type(input, "type=task.comment,task.patch");
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Set notification filter dimension for ProbeWorker",
      }),
    );
    // The OTHER dimension survives: one change touches one dimension.
    expect(onSetNotificationFilter).toHaveBeenCalledWith("a2", {
      status: "in-progress",
      type: ["task.comment", "task.patch"],
    });
  });

  it("`dim=` clears ONE dimension and leaves the rest of the stored filter", async () => {
    const user = userEvent.setup();
    const onSetNotificationFilter = vi.fn(async () => true);
    renderPanel({
      onSetNotificationFilter,
      agents: [
        agent({
          id: "a2",
          name: "ProbeWorker",
          notificationFilter: { type: "task.comment", status: "in-progress" },
        }),
      ],
    });
    await openEditor(user, "ProbeWorker");
    const input = within(rowFor("ProbeWorker")).getByLabelText(
      "Set one notification filter dimension for ProbeWorker",
    );
    await user.type(input, "type=");
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Set notification filter dimension for ProbeWorker",
      }),
    );
    expect(onSetNotificationFilter).toHaveBeenCalledWith("a2", { status: "in-progress" });
  });

  it("clearing the LAST dimension sends null, so the row answers null and not an empty object", async () => {
    const user = userEvent.setup();
    const onSetNotificationFilter = vi.fn(async () => true);
    renderPanel({
      onSetNotificationFilter,
      agents: [
        agent({ id: "a2", name: "ProbeWorker", notificationFilter: { type: "task.comment" } }),
      ],
    });
    await openEditor(user, "ProbeWorker");
    const input = within(rowFor("ProbeWorker")).getByLabelText(
      "Set one notification filter dimension for ProbeWorker",
    );
    await user.type(input, "type=");
    await user.click(
      within(rowFor("ProbeWorker")).getByRole("button", {
        name: "Set notification filter dimension for ProbeWorker",
      }),
    );
    expect(onSetNotificationFilter).toHaveBeenCalledWith("a2", null);
  });

  it("keeps the editor open on a refusal and shows the board's own words", async () => {
    const user = userEvent.setup();
    const onSetNotificationFilter = vi.fn(async () => false);
    renderPanel({
      onSetNotificationFilter,
      refusal: {
        code: "INVALID_FILTER",
        message:
          'notificationFilter names an unknown dimension "bogus". A stored filter is refused rather than ignored.',
      },
    });
    const row = rowFor("ProbeWorker");
    await openEditor(user, "ProbeWorker");
    const input = within(row).getByLabelText(
      "Set one notification filter dimension for ProbeWorker",
    );
    await user.type(input, "bogus=x");
    await user.click(
      within(row).getByRole("button", {
        name: "Set notification filter dimension for ProbeWorker",
      }),
    );

    expect(onSetNotificationFilter).toHaveBeenCalledWith("a2", { bogus: ["x"] });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("INVALID_FILTER");
    expect(alert.textContent).toContain('unknown dimension "bogus"');
    // A refusal keeps the editor open with what was typed.
    expect(row.querySelector('[data-filter-editor="ProbeWorker"]')).not.toBeNull();
    expect((input as HTMLInputElement).value).toBe("bogus=x");
  });

  it("a draft with no `=` is never sent — the editor says how to write it", async () => {
    const user = userEvent.setup();
    const onSetNotificationFilter = vi.fn(async () => true);
    renderPanel({ onSetNotificationFilter });
    await openEditor(user, "ProbeWorker");
    const row = rowFor("ProbeWorker");
    const input = within(row).getByLabelText(
      "Set one notification filter dimension for ProbeWorker",
    );
    await user.type(input, "type");
    await user.click(
      within(row).getByRole("button", {
        name: "Set notification filter dimension for ProbeWorker",
      }),
    );

    expect(onSetNotificationFilter).not.toHaveBeenCalled();
    const editor = row.querySelector('[data-filter-editor="ProbeWorker"]');
    expect(editor?.textContent).toContain("Use dim=value[,value]");
    // The precedence hint stays even while the input is being corrected.
    expect(editor?.textContent).toContain("CLI flags / filter files override this row.");
  });
});

/**
 * The LIVE SESSIONS section (ticket o7o4oj8sn3djgfr0j3wavbuq) — what the deleted
 * Watching badge showed and the panel, which lists ROWS, used to hide.
 *
 * The properties that make it safe are pinned here: a session is named and
 * labelled (so a human can tell it from an agent the board knows), an agent that
 * HAS a row appears ONCE as a row, and the section disappears when there is
 * nothing unregistered to say — which is every board that never runs a bare
 * attach.
 */
describe("TeamPanel — live sessions that have no row", () => {
  it("lists an unregistered session with its label and the SAME chat entry a row has", async () => {
    const user = userEvent.setup();
    const props = renderPanel({
      sessions: [{ name: "pi-1479", harness: "pi-extension", pid: 1479 }],
    });
    const section = screen.getByRole("group", { name: "Live sessions" });
    expect(within(section).getByText("pi-1479")).toBeDefined();
    expect(within(section).getByText("unregistered session")).toBeDefined();
    // Harness/pid live in the row tooltip, not a second verbose line.
    const sessionRow = section.querySelector('[data-live-session="pi-1479"]') as HTMLElement;
    expect(sessionRow.getAttribute("title")).toContain("pi-extension");
    expect(sessionRow.getAttribute("title")).toContain("pid 1479");

    await user.click(within(section).getByRole("button", { name: "Chat with pi-1479" }));
    expect(props.onOpenChat).toHaveBeenCalledWith("pi-1479");
  });

  it("shows an agent that HAS a row ONCE — as a row, never twice", () => {
    // Both spellings: a name is an identifier case-insensitively (ADR-0008
    // item 3), so neither may grow a second entry beside the row.
    renderPanel({ sessions: [{ name: "ProbeWorker" }, { name: " probeWorker " }] });
    expect(screen.queryByRole("group", { name: "Live sessions" })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("hides the section when every live socket has a row, and when none is passed", () => {
    renderPanel({
      sessions: [{ name: "Ada" }, { name: "ProbeWorker" }, { name: "ProbeIdle" }],
    });
    expect(screen.queryByRole("group", { name: "Live sessions" })).toBeNull();
    cleanup();
    // A host that reads no roster passes nothing: the panel is what it was.
    renderPanel();
    expect(screen.queryByRole("group", { name: "Live sessions" })).toBeNull();
  });

  it("offers nothing but the chat — a session is shown, never written", () => {
    renderPanel({ sessions: [{ name: "pi-1500" }] });
    const section = screen.getByRole("group", { name: "Live sessions" });
    expect(within(section).getAllByRole("button")).toHaveLength(1);
    expect(within(section).queryByRole("switch")).toBeNull();
    expect(within(section).queryByText(/notify/i)).toBeNull();
    // Harness/pid are omitted, never invented, when the board reports none.
    const sessionRow = section.querySelector('[data-live-session="pi-1500"]') as HTMLElement;
    expect(sessionRow.getAttribute("title")).toBeNull();
  });
});

/**
 * The footer slot (ticket qns74pma). The panel is ONE component on both boards,
 * so the online-version advertisement must be the LOCAL host's node, never
 * something the component prints: the hosted board passes nothing and the
 * panel is unchanged there.
 */
describe("TeamPanel — the footer slot belongs to the HOST", () => {
  const ad = (
    <p>
      one orchestrator + one worker here; the online board runs a full team{" "}
      <a href="https://app.vibeflow.tools">app.vibeflow.tools</a>
    </p>
  );

  it("renders no advertisement when the host passes no slot (hosted board)", () => {
    renderPanel();
    expect(screen.queryByText(/online board runs a full team/)).toBeNull();
    expect(document.querySelector('a[href*="app.vibeflow.tools"]')).toBeNull();
  });

  it("renders the host's slot verbatim when one is passed (local board)", () => {
    renderPanel({ adSlot: ad });
    const panel = screen.getByRole("dialog", { name: "Team" });
    expect(within(panel).getByText(/online board runs a full team/)).toBeDefined();
    expect(
      within(panel).getByRole("link", { name: "app.vibeflow.tools" }).getAttribute("href"),
    ).toBe("https://app.vibeflow.tools");
  });

  it("shows the local cap's NAMED refusal beside the online link", () => {
    // The cap is the BOARD's (registry#addAgent), so the panel only renders what
    // the board said: the code as data, the sentence as prose. The way out is
    // the host's slot, which is why the two are asserted together here.
    renderPanel({
      adSlot: ad,
      refusal: {
        code: "LOCAL_TEAM_FULL",
        message:
          "A local board runs one orchestrator + one worker. Existing agents stay listed — remove one to add another, or run a full team on the online board at https://app.vibeflow.tools.",
      },
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("LOCAL_TEAM_FULL");
    expect(alert.textContent).toContain("one orchestrator + one worker");
    expect(alert.textContent).toContain("https://app.vibeflow.tools");
    // The three pre-existing rows are still LISTED — the cap never hides a row.
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
