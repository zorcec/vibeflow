// @vitest-environment jsdom
/**
 * Ticket lt8fmsxxhpgnitsvdavrxfme — the kanban app crashed on render with
 *
 *   render-error (dashboard) boundary=kanban-app: Objects are not valid as a
 *   React child (found: object with keys {code, message})
 *
 * That shape is a REFUSAL envelope, and the ONLY place in the board's whole
 * render tree that prints a refusal value as a React child is the Team panel's
 * `{props.refusal.message}` line. So an envelope reached it whole:
 * `useAgents` read `body.error` as if it were the sentence, but the board
 * nests the refusal on some routes (`{ error: { code, message } }` — the shape
 * `chat-client.ts` was taught to read for the same reason). The object became
 * `refusal.message`, and because the panel sits inside the `kanban-app`
 * boundary, painting it took the WHOLE board down.
 *
 * Both halves are pinned here:
 *  1. `useAgents` never stores a non-string in `message` — nested envelope,
 *     flat envelope, or garbage: the sentence is a string and the code stays
 *     data.
 *  2. `TeamPanel` renders the message as text even if a caller hands it an
 *     object anyway (an older host, a third surface), so one bad refusal can
 *     never crash the board again.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { TeamPanel } from "../TeamPanel";
import {
  useAgents,
  type TeamAgent,
  type UseAgentsResult,
} from "../use-agents";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const agent: TeamAgent = {
  id: "a1",
  name: "Ada",
  role: "orchestrator",
  harness: "pi",
  harnessVersion: null,
  model: null,
  notify: true,
  settings: {},
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
  live: false,
};

/** A fetch whose GET lists one agent and whose POST refuses with `refusal`. */
function stubFetch(refusal: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === undefined || init.method === "GET") {
        return new Response(
          JSON.stringify({ agents: [agent], orchestrator: agent.name }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(refusal), {
        status: 409,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

/** Render the hook and hand back its latest result. */
function renderAgentsHook(): { current: () => UseAgentsResult } {
  const ref: { current: UseAgentsResult | null } = { current: null };
  function Probe(): React.ReactElement {
    ref.current = useAgents({ endpoint: "/api/v0/agents" });
    return <span>probe</span>;
  }
  render(<Probe />);
  return {
    current: () => {
      if (ref.current === null) throw new Error("hook not rendered");
      return ref.current;
    },
  };
}

function renderPanel(refusal: unknown): void {
  render(
    <TeamPanel
      agents={[agent]}
      orchestrator={agent.name}
      loading={false}
      refusal={refusal as never}
      onAdd={vi.fn(async () => false)}
      onPromote={vi.fn(async () => true)}
      onRemove={vi.fn(async () => true)}
      onToggleNotify={vi.fn(async () => true)}
      onOpenChat={vi.fn()}
      onClearRefusal={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

describe("useAgents keeps a refusal readable", () => {
  it("reads the board's NESTED refusal envelope as text, not as an object", async () => {
    stubFetch({
      error: {
        code: "AGENT_NAME_TAKEN",
        message: 'An agent named "Ada" already exists on this board.',
      },
    });
    const hook = renderAgentsHook();
    await act(async () => {
      await hook.current().add("Ada");
    });

    const refusal = hook.current().refusal;
    expect(refusal).not.toBeNull();
    // The regression: this used to be the {code, message} OBJECT itself.
    expect(typeof refusal!.message).toBe("string");
    expect(refusal!.message).toBe('An agent named "Ada" already exists on this board.');
    expect(refusal!.code).toBe("AGENT_NAME_TAKEN");
  });

  it("still reads the FLAT envelope the agents routes answer today", async () => {
    stubFetch({
      error: 'An agent named "Ada" already exists on this board.',
      code: "AGENT_NAME_TAKEN",
    });
    const hook = renderAgentsHook();
    await act(async () => {
      await hook.current().add("Ada");
    });

    const refusal = hook.current().refusal;
    expect(refusal!.message).toBe('An agent named "Ada" already exists on this board.');
    expect(refusal!.code).toBe("AGENT_NAME_TAKEN");
  });

  it("never leaves a non-string in the message slot, whatever the body says", async () => {
    stubFetch({ error: { nothing: "useful" }, code: 42 });
    const hook = renderAgentsHook();
    await act(async () => {
      await hook.current().add("Ada");
    });

    const refusal = hook.current().refusal;
    expect(typeof refusal!.message).toBe("string");
    expect(refusal!.message.length).toBeGreaterThan(0);
    // A non-string code falls back to the transport status, never `[object]`.
    expect(typeof refusal!.code).toBe("string");
    expect(refusal!.code).toBe("HTTP_409");
  });
});

describe("TeamPanel survives a refusal it should never have been handed", () => {
  it("renders the MESSAGE (not the object) and shows the code as data", () => {
    // The exact production shape: the object rendered whole was
    // `{code, message}`. Before the fix this render threw
    // "Objects are not valid as a React child" and took the whole
    // kanban-app boundary down with it.
    renderPanel({
      code: "AGENT_NAME_TAKEN",
      message: {
        code: "AGENT_NAME_TAKEN",
        message: 'An agent named "Ada" already exists on this board.',
      },
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain('An agent named "Ada" already exists on this board.');
    expect(alert.textContent).not.toContain("[object Object]");
    // The code stays DATA: a chip with the code in it, never in the sentence.
    expect(alert.querySelector("code")?.textContent).toBe("AGENT_NAME_TAKEN");
    expect(alert.querySelector("[data-code]")?.getAttribute("data-code")).toBe(
      "AGENT_NAME_TAKEN",
    );
  });

  it("keeps a well-formed refusal rendering exactly as before", async () => {
    const user = userEvent.setup();
    renderPanel({
      code: "AGENT_NAME_TAKEN",
      message: 'An agent named "Ada" already exists on this board.',
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain('An agent named "Ada" already exists on this board.');
    expect(alert.querySelector("code")?.textContent).toBe("AGENT_NAME_TAKEN");
    await user.click(screen.getByRole("button", { name: "Dismiss refusal" }));
  });
});
