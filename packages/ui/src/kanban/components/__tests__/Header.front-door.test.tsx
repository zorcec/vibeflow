// @vitest-environment jsdom
/**
 * The front door in the shared header (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh).
 *
 * The contract is structural, not visual:
 *   - a board WITH a front door renders ONE chip for that agent;
 *   - a board WITHOUT one renders the Watching badge exactly as before (no
 *     regression for every board that has not chosen a front door yet);
 *   - the two never appear together, because two "who is the agent" affordances
 *     in one header is the ambiguity this feature removes.
 */
import React from "react";
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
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
  watching?: { endpoint: string };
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
      {...(props.watching ? { watching: props.watching } : {})}
    />,
  );
}

describe("Header front door", () => {
  it("renders one chip for the chosen agent", () => {
    const view = renderHeader({ frontDoor: { id: "a1", name: "Ada", live: true } });
    expect(view.container.querySelectorAll("[data-front-door]").length).toBe(1);
    expect(screen.getByText("Ada")).toBeInTheDocument();
  });

  it("does not render the Watching badge alongside it", () => {
    const view = renderHeader({
      frontDoor: { name: "Ada", live: true },
      watching: { endpoint: "/api/v0/notifications/subscribers" },
    });
    expect(view.container.querySelector("[data-front-door]")).not.toBeNull();
    // Two "who is the agent" affordances in one header is the ambiguity this
    // feature exists to remove.
    expect(view.container.querySelector("#watching-badge")).toBeNull();
  });

  it("keeps today's Watching badge when no front door was chosen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ total: 0, subscribers: [] }),
      })),
    );
    const view = renderHeader({
      watching: { endpoint: "/api/v0/notifications/subscribers" },
    });
    expect(view.container.querySelector("[data-front-door]")).toBeNull();
    // The badge registers with the board on mount, so it appears after a tick.
    await waitFor(() =>
      expect(view.container.querySelector("#watching-badge")).not.toBeNull(),
    );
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
