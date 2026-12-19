/**
 * The front-door chat badge (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh,
 * zbkc70peszl0dmts6ur0htwo).
 *
 * Owner decision (2026-12-19): the badge is the CHAT badge (chat glyph + name,
 * no status dot) and it exists ONLY while the orchestrator is connected. Each
 * block pins one of those properties: no dot, connected-only, never invents a
 * role, and clicking opens the agent it was given.
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentFrontDoorChip } from "../AgentFrontDoorChip";

describe("the chat badge says only what it was told", () => {
  it("renders the agent's name with the chat glyph (no status dot)", () => {
    render(<AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: true }} />);
    expect(screen.getByText("Ada").textContent).toBe("Ada");
    const button = screen.getByRole("button");
    // Exactly one glyph (the chat icon) and one text child; the old status dot
    // is gone (owner: "without the dot").
    expect(button.querySelectorAll("svg")).toHaveLength(1);
    expect(button.querySelectorAll("span")).toHaveLength(1);
    expect(button.querySelector('[title="online"], [title="offline"]')).toBeNull();
  });

  it("is hidden while the orchestrator is NOT connected", () => {
    const offline = render(
      <AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: false }} />,
    );
    expect(offline.container.querySelector("[data-front-door]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    offline.unmount();

    // Absent live = presence unknown, which is not connected either (a seed-only
    // front door has no row behind it).
    const unknown = render(<AgentFrontDoorChip agent={{ name: "Ada" }} />);
    expect(unknown.container.querySelector("[data-front-door]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never invents a role it was not given", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: true }} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-label")).not.toMatch(/orchestrator|worker/i);
    expect(button.getAttribute("title")).not.toMatch(/orchestrator|worker/i);
  });

  it("names the role in its tooltip when the host supplied one", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", role: "orchestrator", live: true }} />);
    expect(screen.getByRole("button").getAttribute("title")).toContain("orchestrator");
  });
});

describe("clicking opens THAT agent", () => {
  it("passes the agent it was given, id and all", async () => {
    const onOpen = vi.fn();
    render(
      <AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: true }} onOpen={onOpen} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open chat with Ada" }));
    expect(onOpen).toHaveBeenCalledWith({ id: "a1", name: "Ada", live: true });
  });

  it("is a plain, readable badge when the host passes no handler", () => {
    render(<AgentFrontDoorChip agent={{ name: "Ada", live: true }} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Ada");
  });
});

describe("the chat badge looks like the other header buttons", () => {
  it("renders through the ghost Button primitive with the header action classes", () => {
    render(
      <AgentFrontDoorChip agent={{ id: "a1", name: "Ada", live: true }} onOpen={vi.fn()} />,
    );
    const button = screen.getByRole("button", { name: "Open chat with Ada" });
    // Same contract as HeaderActionButton (ticket u5klse9cwx5dfu411kxvmkxo):
    // ghost Button, h-7 rounded-lg, kb-action-btn colours, header padding.
    for (const cls of ["h-7", "rounded-lg", "kb-action-btn", "gap-1.5", "px-3"]) {
      expect(button.className).toContain(cls);
    }
    // Ghost variant: transparent border/background utilities from the primitive.
    expect(button.className).toContain("border-transparent");
    expect(button.className).toContain("bg-transparent");
    // The old bespoke pill shape is gone.
    expect(button.style.borderRadius).toBe("");
    expect(button.getAttribute("style")).toBeNull();
  });
});
