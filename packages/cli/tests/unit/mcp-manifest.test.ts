import { describe, it, expect } from "vitest";
import { manifest } from "../../src/mcp/manifest.js";
import {
  CLI_ONLY_MCP_TOOLS,
  HOSTED_MCP_TOOL_DECLARATIONS,
} from "@vibeflow-tools/api-core/mcp-tools";

describe("MCP manifest single source", () => {

  it("partitions every declared tool into hosted or CLI-only — never both, never neither", () => {
    // The hosted surface (cloud) and the local CLI both consume this module.
    // A tool that is in NEITHER bucket is unrunnable anywhere; one in BOTH is a
    // silent fork. `pull` was added to the declarations and the hosted list was
    // not updated — the partition is what makes that impossible to ship again.
    const all = manifest.map((tool) => tool.name).sort();
    const hosted = HOSTED_MCP_TOOL_DECLARATIONS.map((tool) => tool.name);
    const cliOnly = [...CLI_ONLY_MCP_TOOLS];

    expect(hosted.filter((name) => cliOnly.includes(name))).toEqual([]);
    expect([...hosted, ...cliOnly].sort()).toEqual(all);
    expect(new Set([...hosted, ...cliOnly]).size).toBe(all.length);
  });

  it("`pull`, `get_notifications`, `list_boards`, delegation AND steer are declared CLI-only, and they exist", () => {
    // A hosted MCP server has no project directory to pull into. The exclusion
    // is declared in api-core so the hosted surface cannot answer a different
    // set of names without a decision. `list_boards` joins them for its own
    // reason (board discovery is what the LOCAL credential needs before it can
    // scope a call; see CLI_ONLY_MCP_TOOLS) — declared, never implied.
    // `list_agents` is NOT in this list any more (ticket
    // emv8rdtmca6crrma8jy6v77z): it reads the project's OWN board
    // (`/api/v0/agents` when linked), so the hosted surface declares it — which
    // is what lets a hosted `delegate_task` validate a name.
    expect([...CLI_ONLY_MCP_TOOLS]).toEqual([
      "pull",
      "get_notifications",
      "list_boards",
      // Delegation writes the local ticket store today; the hosted twin is a v0
      // write path and its own ticket.
      "delegate_task",
      // A steer is relayed into a LIVE LOCAL chat and its policy reads the local
      // registry/config/ticket store; the hosted twin rides /api/v0/stream/**
      // and is its own ticket.
      "steer_agent",
    ]);
    expect(manifest.map((tool) => tool.name)).toContain("pull");
    expect(manifest.map((tool) => tool.name)).toContain("list_boards");
    expect(
      HOSTED_MCP_TOOL_DECLARATIONS.map((tool) => tool.name),
    ).not.toContain("pull");
    expect(
      HOSTED_MCP_TOOL_DECLARATIONS.map((tool) => tool.name),
    ).not.toContain("list_boards");
    expect(manifest.map((tool) => tool.name)).toContain("list_agents");
    // The hosted surface must DECLARE it now — that is the point of the ticket:
    // a hosted board's roster is the only roster that can validate a delegate.
    expect(
      HOSTED_MCP_TOOL_DECLARATIONS.map((tool) => tool.name),
    ).toContain("list_agents");
  });

  it("has exactly 18 tools", () => {
    // Ticket 53b622fc: export_prompt was REMOVED (breaking) — 12 became 11.
    // Then `pull` was added (board -> local additive sync), back to 12. Then
    // `get_file` was added (ticket q2xx837y1ji49vwgq6504rt1: download an
    // attachment's bytes — the read mirror of attach_file), now 13.
    // `get_notifications` (ticket ae96cee7: the task-mutation feed, CLI-only)
    // makes 14, and `list_boards` (ticket hftrzxnp930w4be2m9wkwspc:
    // account-scoped board discovery, CLI-only) makes 15. The
    // count is pinned deliberately: a tool appearing or vanishing without a
    // decision should break this file, and drift.test.ts names every tool so
    // the two cannot disagree. `list_agents` (ADR-0008, ticket emv8rdtm) makes
    // 16 — the fourth verb of the agent protocol, so a delegate target can be
    // validated instead of guessed. `steer_agent` (ADR-0008 item 7, ticket
    // kr4dkgqumwwfegvmacq2w7tx) makes 18: the fifth verb, and the first one that
    // reaches a RUNNING turn instead of writing a row.
    expect(manifest.length).toBe(18);
  });

  it("export_prompt is absent (removed, ticket 53b622fc)", () => {
    expect(manifest.some((t) => t.name === "export_prompt")).toBe(false);
  });

  it("push_tasks is absent (hidden CLI push, intentionally unexposed)", () => {
    expect(manifest.some((t) => t.name === "push_tasks")).toBe(false);
  });

  it("all tool names are unique", () => {
    const names = manifest.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("every input is a ZodRawShape (plain object of ZodType)", () => {
    for (const tool of manifest) {
      expect(typeof tool.input).toBe("object");
      expect(tool.input).not.toBeNull();
      for (const [key, val] of Object.entries(tool.input)) {
        expect(typeof (val as { parse?: unknown }).parse).toBe("function");
      }
    }
  });

  it("all tools have required metadata fields", () => {
    for (const tool of manifest) {
      expect(tool.name).toBeTruthy();
      expect(tool.description).toBeTruthy();
      expect(tool.cliRef.command).toBeTruthy();
      // Scoped to the `tasks` command: a command with no options (status →
      // get_project) honestly maps to flags: []. Mirrors drift.test.ts's
      // "cliRef flags are non-empty for tasks command tools".
      if (tool.cliRef.command === "tasks") {
        expect(tool.cliRef.flags.length).toBeGreaterThan(0);
      }
    }
  });
});
