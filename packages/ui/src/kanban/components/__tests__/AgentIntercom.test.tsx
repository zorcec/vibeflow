// @vitest-environment jsdom
/**
 * The front-door intercom launcher (ticket vu3fc89swv7ms0h52xf62hwk).
 *
 * Pinned here: it is a fixed bottom-right button for the front-door agent,
 * clicking opens THAT agent, it hides while that agent's chat is already open,
 * and a board with no front door renders nothing at all (never invents one).
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { AgentIntercom } from "../AgentIntercom";

describe("AgentIntercom", () => {
  it("renders nothing when the board has no front door", () => {
    const onOpen = vi.fn();
    const view = render(<AgentIntercom agent={null} onOpen={onOpen} />);
    expect(view.container.querySelector("[data-agent-intercom]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();

    const absent = render(<AgentIntercom onOpen={onOpen} />);
    expect(absent.container.querySelector("[data-agent-intercom]")).toBeNull();
  });

  it("renders a fixed bottom-right launcher for the front-door agent", () => {
    render(
      <AgentIntercom agent={{ id: "a1", name: "Orca", live: true }} onOpen={vi.fn()} />,
    );
    const button = screen.getByRole("button", { name: "Open intercom chat with Orca" });
    expect(button).toHaveAttribute("data-agent-intercom");
    expect(button).toHaveAttribute("data-agent-name", "Orca");
    expect(button.style.position).toBe("fixed");
    expect(button.style.right).toBe("20px");
    expect(button.style.bottom).toBe("20px");
  });

  it("opens the front-door agent's chat when clicked, passing the full agent", async () => {
    const onOpen = vi.fn();
    const agent = { id: "a1", name: "Orca", live: true, role: "orchestrator" };
    render(<AgentIntercom agent={agent} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "Open intercom chat with Orca" }));
    expect(onOpen).toHaveBeenCalledWith(agent);
  });

  it("renders nothing while the front door is not connected", () => {
    const offline = render(
      <AgentIntercom agent={{ id: "a1", name: "Orca", live: false }} onOpen={vi.fn()} />,
    );
    expect(offline.container.querySelector("[data-agent-intercom]")).toBeNull();
    offline.unmount();

    const unknown = render(<AgentIntercom agent={{ name: "Orca" }} onOpen={vi.fn()} />);
    expect(unknown.container.querySelector("[data-agent-intercom]")).toBeNull();
  });

  it("hides while that agent's chat is already open", () => {
    const view = render(
      <AgentIntercom agent={{ id: "a1", name: "Orca", live: true }} open onOpen={vi.fn()} />,
    );
    expect(view.container.querySelector("[data-agent-intercom]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
