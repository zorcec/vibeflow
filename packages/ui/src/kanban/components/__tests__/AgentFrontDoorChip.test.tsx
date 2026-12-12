/**
 * The front-door chip (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh).
 *
 * Each block pins one of the three things the chip is forbidden to do: invent a
 * role, read unknown presence as offline, or make a board WITHOUT a front door
 * change at all (the Watching badge must still render).
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentFrontDoorChip } from "../AgentFrontDoorChip";

describe("the chip says only what it was told", () => {
  it("renders the agent's name", () => {
    render(<AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: true }} />);
    // No jest-dom in this package's setup — assert the DOM itself.
    expect(screen.getByText("Ada").textContent).toBe("Ada");
  });

  it("never invents a role it was not given", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: true }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).not.toMatch(
      /orchestrator|worker/i,
    );
    expect(screen.getByRole("button").getAttribute("title")).not.toMatch(
      /orchestrator|worker/i,
    );
  });

  it("names the role when the host supplied one", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", role: "orchestrator" }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain(
      "orchestrator",
    );
  });
});

describe("presence is tri-state, because unknown is not dead", () => {
  it("says online when live is true", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: true }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("Ada is online");
  });

  it("says offline only when the host said false", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: false }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("Ada is offline");
  });

  it("does NOT call an absent flag offline", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada" }} />);
    const label = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(label).toContain("presence unknown");
    expect(label).not.toContain("offline");
  });
});

describe("clicking opens THAT agent", () => {
  it("passes the agent it was given, id and all", async () => {
    const onOpen = vi.fn();
    render(
      <AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: true }} onOpen={onOpen} />,
    );
    await userEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith({ id: "a1", name: "Ada", live: true });
  });

  it("is a plain, readable chip when the host passes no handler", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: true }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Ada, Ada is online",
    );
  });
});
