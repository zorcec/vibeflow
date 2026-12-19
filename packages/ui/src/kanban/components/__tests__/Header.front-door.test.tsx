// @vitest-environment jsdom
/**
 * The front door in the shared header (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh).
 *
 * The contract is structural, not visual:
 *   - a board WITH a CONNECTED front door renders ONE chat badge for it;
 *   - a board without one — or whose orchestrator is offline / presence unknown —
 *     renders NO agent affordance at all (owner decision 2026-12-19, ticket
 *     zbkc70peszl0dmts6ur0htwo);
 *   - no second, thinner roster (ticket g0m65q4f79wpmvoj9dbooyte deleted the
 *     Watching badge: the Team panel is the roster now);
 *   - the header never invents an agent to put in that gap.
 */
import React from "react";
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Header } from "../Header";

const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../kanban.css");

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = readFileSync(cssPath, "utf-8");
  document.head.appendChild(style);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderHeader(props: {
  frontDoor?: { id?: string; name: string; live?: boolean; role?: string };
  onOpenFrontDoor?: (agent: { id?: string; name: string }) => void;
}) {
  return render(
    <Header
      projectName="Front door board"
      searchQuery=""
      taskSummary="1 open"
      onSearchChange={vi.fn()}
      onSettings={vi.fn()}
      {...(props.frontDoor ? { frontDoor: props.frontDoor } : {})}
      {...(props.onOpenFrontDoor ? { onOpenFrontDoor: props.onOpenFrontDoor } : {})}
    />,
  );
}

describe("Header front door", () => {
  it("renders one chat badge for the connected front door", () => {
    const view = renderHeader({ frontDoor: { id: "a1", name: "Ada", live: true } });
    expect(view.container.querySelectorAll("[data-front-door]").length).toBe(1);
    expect(screen.getByText("Ada")).toBeInTheDocument();
    // No handler passed here, so the badge's accessible name is just the agent's.
    expect(screen.getByRole("button", { name: "Ada" })).toBeInTheDocument();
  });

  it("hides the chat badge while the front door is not connected", () => {
    const offline = renderHeader({
      frontDoor: { id: "a1", name: "Ada", live: false },
    });
    expect(offline.container.querySelector("[data-front-door]")).toBeNull();
    offline.unmount();

    // Absent live is "presence unknown" (a seed-only front door) — not connected.
    const unknown = renderHeader({ frontDoor: { name: "Bo" } });
    expect(unknown.container.querySelector("[data-front-door]")).toBeNull();
  });

  it("renders no agent affordance at all when no front door was chosen", () => {
    const view = renderHeader({});
    expect(view.container.querySelector("[data-front-door]")).toBeNull();
    // The badge that used to fill this gap is GONE (ticket
    // g0m65q4f79wpmvoj9dbooyte): the roster is the Team panel, so a board with
    // no front door gets no header chip and no invented agent.
    expect(view.container.querySelector("#watching-badge")).toBeNull();
    // …and nothing in the actions group offers a chat with an agent it was never
    // given. (The header's own buttons — shortcuts, settings, the menu trigger —
    // are the host's `extraActions` and are not agent affordances.)
    expect(
      Array.from(view.container.querySelectorAll(".kb-header-actions button")).filter(
        (button) => (button.getAttribute("aria-label") ?? "").startsWith("Open chat with"),
      ),
    ).toEqual([]);
  });

  it("opens the chat for THAT agent when clicked", async () => {
    const onOpenFrontDoor = vi.fn();
    renderHeader({
      frontDoor: { id: "a1", name: "Ada", live: true },
      onOpenFrontDoor,
    });
    await userEvent.click(screen.getByRole("button", { name: /Open chat with Ada/ }));
    expect(onOpenFrontDoor).toHaveBeenCalledWith({ id: "a1", name: "Ada", live: true });
  });
});
