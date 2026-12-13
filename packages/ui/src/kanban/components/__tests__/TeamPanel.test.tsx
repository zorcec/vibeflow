// @vitest-environment jsdom
/**
 * The Team panel (ADR-0009; ticket plzvokfpxhgr5md8k260n3ef).
 *
 * Two kinds of assertion, both from the browser proof that was missing when the
 * panel landed:
 *
 *  - BEHAVIOUR the human drives: a successful Add clears the box, a REFUSED Add
 *    keeps what was typed (the fix is usually one character of that same name),
 *    and the board's named refusal (`AGENT_NAME_TAKEN`) is shown verbatim rather
 *    than replaced by "something went wrong".
 *  - LAYOUT the browser measured: with four actions plus "Promote · replaces
 *    <name>" on the row, the only shrinkable child used to be the name block, so
 *    the NAME — the identifier the panel exists to show — rendered as "A.". The
 *    row wraps now, and the actions live in one non-shrinking group. jsdom has no
 *    layout engine, so this pins the CSS contract that the wrap depends on; the
 *    rendering itself was verified in a real browser (screenshot in the ticket).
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
  onAdd?: (name: string) => Promise<boolean>;
  onPromote?: (agentId: string) => Promise<boolean>;
  onRemove?: (agentId: string) => Promise<boolean>;
  onToggleNotify?: (agentId: string, notify: boolean) => Promise<boolean>;
  adSlot?: React.ReactNode;
}

function renderPanel(over: Overrides = {}) {
  const props = {
    agents: over.agents ?? AGENTS,
    orchestrator: over.orchestrator ?? "Ada",
    loading: false,
    refusal: over.refusal ?? null,
    onAdd: over.onAdd ?? vi.fn(async () => true),
    onPromote: over.onPromote ?? vi.fn(async () => true),
    onRemove: over.onRemove ?? vi.fn(async () => true),
    onToggleNotify: over.onToggleNotify ?? vi.fn(async () => true),
    onOpenChat: vi.fn(),
    onClearRefusal: vi.fn(),
    onClose: vi.fn(),
    ...(over.adSlot !== undefined ? { adSlot: over.adSlot } : {}),
    ...(over.sessions !== undefined ? { sessions: over.sessions } : {}),
  };
  render(<TeamPanel {...props} />);
  return props;
}

/** The row that owns `name` — matched on the name span, never on whole-row text. */
function rowFor(name: string): HTMLElement {
  // The row's first child is the presence dot (an empty span); the NAME lives in
  // the identity block, the row's second child.
  const row = screen
    .getAllByRole("listitem")
    .find((li) => li.children[1]?.querySelector("span")?.textContent === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row as HTMLElement;
}

describe("TeamPanel — what the panel shows", () => {
  it("states BOTH halves of the identity rule (a row's name, and a live session's)", () => {
    // COPY, deliberately: the refusal itself is the board's (proven over real
    // sockets in `stream-agent-identity.test.ts`). What a human needs before they
    // ever hit it is that a name is not just a unique ROW — a name that is
    // already streaming cannot be taken over by a second machine (S12.2).
    renderPanel();
    expect(screen.getByText(/unique per board, case-insensitively/)).toBeTruthy();
    expect(screen.getByText(/cannot be taken over by a second machine/)).toBeTruthy();
    expect(screen.getByText(/refused by name until that session stops/)).toBeTruthy();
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
    // The accessible name CONTAINS the visible phrase and adds the agent in
    // parentheses — axe's label-content-name-mismatch rule (caught when the
    // panel moved into the shared UI) requires the visible text to be part of
    // the name, and the visible text alone does not say WHICH agent it promotes.
    const promote = within(rowFor("ProbeWorker")).getByRole("button", {
      name: "Promote · replaces Ada (ProbeWorker)",
    });
    expect(promote.textContent).toContain("Promote · replaces Ada");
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

describe("TeamPanel — the add form keeps or clears the typed name", () => {
  it("adds the trimmed name and clears the box on success", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn(async () => true);
    renderPanel({ onAdd });

    const input = screen.getByLabelText("New agent name") as HTMLInputElement;
    await user.type(input, "  ProbeAdded  ");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(onAdd).toHaveBeenCalledWith("ProbeAdded");
    expect(input.value).toBe("");
  });

  it("KEEPS the typed name when the board refuses it", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn(async () => false);
    renderPanel({ onAdd });

    const input = screen.getByLabelText("New agent name") as HTMLInputElement;
    await user.type(input, "Ada");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(onAdd).toHaveBeenCalledWith("Ada");
    expect(input.value).toBe("Ada");
  });

  it("does not call onAdd for a blank name", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn(async () => true);
    renderPanel({ onAdd });

    await user.type(screen.getByLabelText("New agent name"), "   ");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe("TeamPanel — the row cannot squeeze the agent name away", () => {
  it("wraps the row instead of shrinking the identity block", () => {
    renderPanel();
    const row = rowFor("ProbeWorker");
    expect(row.style.flexWrap).toBe("wrap");

    const nameSpan = within(row).getByText("ProbeWorker");
    // The identity block owns the name; it keeps a flexible BASIS (so it holds
    // width) instead of being the one child that absorbs the overflow.
    const identity = nameSpan.parentElement?.parentElement as HTMLElement;
    expect(identity.style.flex).toBe("1 1 160px");
  });

  it("keeps every action in one non-shrinking group", () => {
    renderPanel();
    const row = rowFor("ProbeWorker");
    // chat, promote, remove are buttons; the notify toggle is the switch.
    const actions = [
      ...within(row).getAllByRole("button"),
      within(row).getByRole("switch"),
    ];
    expect(actions).toHaveLength(4);
    // One container holds all of them, it never shrinks, and it wraps as a unit.
    const group = actions[0]?.parentElement as HTMLElement;
    for (const action of actions) {
      expect(action.parentElement).toBe(group);
    }
    expect(group.style.flexShrink).toBe("0");
    expect(group.style.flexWrap).toBe("wrap");
    // The row's own children are exactly: dot, identity block, actions group.
    expect(row.children).toHaveLength(3);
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
    expect(within(section).getByText(/pi-extension/)).toBeDefined();
    expect(within(section).getByText(/pid 1479/)).toBeDefined();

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
    expect(within(section).queryByText(/pid/)).toBeNull();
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
