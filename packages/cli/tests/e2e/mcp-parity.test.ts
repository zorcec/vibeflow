/**
 * MCP e2e — MCP-from-manifest parity (spec §2.8, Phase 5-completed).
 *
 * src/mcp/server.ts registers the 12 tools FROM src/mcp/manifest.ts —
 * name, description, input schema (zod raw shape) and annotations are all
 * passed through at registration, so schema/key/annotation drift is
 * structurally impossible. This suite asserts that over the wire via
 * tools/list.
 *
 * Existing static drift coverage lives in tests/unit/mcp/drift.test.ts — this
 * suite covers parity via tools/list over HTTP.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { manifest } from "../../src/mcp/manifest.js";
import {
  bootMcpServer,
  newClient,
  initialize,
  listTools,
  callTool,
  type McpClient,
  type McpTestEnv,
} from "./mcp-helpers.js";

interface ToolDef {
  name: string;
  description: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: unknown;
}

describe("MCP-from-manifest parity", () => {
  let env: McpTestEnv;
  let client: McpClient;
  let tools: ToolDef[];

  beforeAll(async () => {
    env = await bootMcpServer();
    client = newClient(env.mcpUrl);
    await initialize(client);
    const res = await listTools(client);
    expect(res.status).toBe(200);
    const body = await res.json();
    tools = body.result.tools as ToolDef[];
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("1: names parity — tools/list === manifest, exactly 18, no extras", () => {
    const listed = tools.map((t) => t.name).sort();
    const manifestNames = manifest.map((m) => m.name).sort();
    expect(listed).toEqual(manifestNames);
    // Ticket 53b622fc: export_prompt was REMOVED (breaking) — 12 became 11.
    // Then `pull` was added (board -> local additive sync), back to 12.
    // Then `get_file` (attachment download, mirror of attach_file), now 13.
    // Then the agents/team tools took it to 17, and `steer_agent` (P2-5) to 18.
    expect(tools.length).toBe(18);
  });

  it("1b: push_tasks is absent from tools/list (hidden CLI push, no MCP tool)", () => {
    const listed = tools.map((t) => t.name);
    expect(listed).not.toContain("push_tasks");
  });

  it("1c: export_prompt is absent from tools/list (removed, ticket 53b622fc)", () => {
    const listed = tools.map((t) => t.name);
    expect(listed).not.toContain("export_prompt");
  });

  it("2: descriptions parity — server copies manifest descriptions verbatim", () => {
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const m of manifest) {
      const tool = byName.get(m.name);
      expect(tool, `tool ${m.name} missing from tools/list`).toBeDefined();
      expect(tool!.description).toBe(m.description);
    }
  });

  it("2b: attach_file description names the research-report recovery", () => {
    // A description is the ONLY documentation an MCP client gets, and
    // RESEARCH_REPORT_REQUIRED refuses a Research task with no .md attached.
    // The recovery is attach_file, so the wire text must say so — equality
    // with the manifest (2 above) cannot catch a manifest that never said it.
    const listed = tools.find((t) => t.name === "attach_file")?.description ?? "";
    expect(listed).toContain(".md");
    expect(listed).toContain("RESEARCH_REPORT_REQUIRED");
    expect(listed).toContain("Research");
  });

  it("3: light schema check — invalid documented field rejected with -32602", async () => {
    // One intentionally invalid documented field per tool: if the server
    // ACCEPTS it, the HTTP schema drifted from the manifest-documented shape.
    const invalidArgs: Record<string, Record<string, unknown>> = {
      list_tasks: { limit: -1 },
      get_task: { id: 123 },
      create_task: { title: 123 },
      update_task: {
        id: "ffffffffffffffffffffffffffff00",
        status: "bogus",
      },
      claim_next_task: { dryRun: "yes" },
      add_comment: { id: 123, comment: "x" },
      attach_file: { id: 123, filename: "a.md", contentB64: "aGk=" },
      get_file: { id: 123, filename: "a.md" },
      // `limit` is a bounded integer in the manifest; a string must be refused
      // rather than silently defaulted to the feed's own page size.
      get_notifications: { limit: "not-a-number" },
      verify_task: { id: 123, url: "http://ok" },
      // `port` is a bounded integer in the manifest; a string must be refused
      // rather than coerced into a NaN bind.
      start_kanban: { port: "not-a-port" },
      // `preferRemote` is a boolean in the manifest; a string must be refused.
      pull: { preferRemote: "yes" },
      // `agent` is a non-empty string; a number must be refused, and the refusal
      // happens before any lookup (so no board state is touched).
      delegate_task: { taskId: "abc", agent: 42 },
      list_agents: { nonsense: true },
      // `agent` is a non-empty string on `steer_agent` too; a number must be
      // refused BEFORE any registry lookup, so a bad probe cannot deliver a
      // line into a running turn.
      steer_agent: { agent: 42, text: "x" },
    };
    for (const m of manifest) {
      const bad = invalidArgs[m.name];
      if (!bad) {
        // A tool with no documented fields (get_project) has nothing whose
        // type could drift — but then its schema must really be empty, so a
        // probe-less tool with properties still fails here.
        const tool = tools.find((t) => t.name === m.name);
        expect(tool, `tool ${m.name} missing from tools/list`).toBeDefined();
        expect(
          Object.keys(tool!.inputSchema?.properties ?? {}),
          `${m.name}: no invalid-args probe exists because it documents no fields, yet its schema has properties`,
        ).toEqual([]);
        continue;
      }
      const res = await callTool(client, m.name, bad);
      expect(res.status, m.name).toBe(200);
      const body = await res.json();
      const text = body.result?.content?.[0]?.text ?? "";
      const rejected =
        body.error?.code === -32602 || text.startsWith("MCP error -32602");
      expect(rejected, `${m.name} accepted invalid args: ${text.slice(0, 80)}`).toBe(
        true,
      );
    }
  });

  it("4: inputSchema key parity — keys equal the manifest zod shape", () => {
    // The server derives inputSchema from the manifest's zod raw shape at
    // registration time (server.ts registration loop), so this key-set
    // assertion is strict: a hand-copied schema would have to drift in both
    // places at once to pass.
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const m of manifest) {
      const tool = byName.get(m.name)!;
      const listedKeys = Object.keys(tool.inputSchema?.properties ?? {}).sort();
      const shape = (m.input as Record<string, unknown>) ?? {};
      const manifestKeys = Object.keys(shape).sort();
      expect(listedKeys, m.name).toEqual(manifestKeys);
    }
  });

  it("5: annotations parity — annotations equal manifest.annotations", () => {
    // Phase 5 flip: server.tool(...) now receives tool.annotations from the
    // manifest, so tools/list must echo exactly what the manifest declares.
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const m of manifest) {
      const tool = byName.get(m.name);
      expect(tool, `tool ${m.name} missing from tools/list`).toBeDefined();
      expect(tool!.annotations, m.name).toEqual(m.annotations);
    }
  });
});
