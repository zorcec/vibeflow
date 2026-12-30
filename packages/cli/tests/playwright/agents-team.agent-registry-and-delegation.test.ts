/**
 * Playwright/CLI e2e — feature `agents-team.agent-registry-and-delegation`:
 * registry commands apply role defaults, set models, refuse unsafe add/remove
 * operations, delegate a briefed ticket, and list a hosted board roster.
 */
import { describe, it, expect } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli, seedGitUser } from "../e2e/mcp-helpers.js";
import { setupSaaSMode } from "../helpers/saas-auth.js";

describe("agent registry and delegation", () => {
  it("applies role defaults, sets models, refuses unsafe mutations, delegates a brief and lists a hosted roster", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "agent-registry-"));
    const home = mkdtempSync(join(tmpdir(), "agent-registry-home-"));
    let server: Server | null = null;
    try {
      seedGitUser(projectDir);
      const lead = await spawnCli(["agents", "add", "--name", "Lead", "--role", "orchestrator", "--json"], { cwd: projectDir, home });
      expect(lead.code, lead.stderr).toBe(0);
      expect(JSON.parse(lead.stdout)).toMatchObject({ name: "Lead", role: "orchestrator", notify: true });

      const secondOrchestrator = await spawnCli(["agents", "add", "--name", "Lead2", "--role", "orchestrator", "--json"], { cwd: projectDir, home });
      expect(secondOrchestrator.code).not.toBe(0);
      expect(secondOrchestrator.stdout + secondOrchestrator.stderr).toContain("already has an orchestrator");

      const ada = await spawnCli(["agents", "add", "--name", "Ada", "--json"], { cwd: projectDir, home });
      expect(ada.code, ada.stderr).toBe(0);
      expect(JSON.parse(ada.stdout)).toMatchObject({ name: "Ada", role: "worker", notify: false });

      const model = await spawnCli(["agents", "model", "Ada", "demo/model-v1", "--json"], { cwd: projectDir, home });
      expect(model.code, model.stderr).toBe(0);
      const list = await spawnCli(["agents", "list", "--json"], { cwd: projectDir, home });
      expect(list.code, list.stderr).toBe(0);
      const local = JSON.parse(list.stdout) as { agents: Array<{ name: string; role: string; model: string | null }>; orchestrator: string | null };
      expect(local.orchestrator).toBe("Lead");
      expect(local.agents.find((a) => a.name === "Ada")?.model).toBe("demo/model-v1");

      const duplicate = await spawnCli(["agents", "add", "--name", "ada", "--json"], { cwd: projectDir, home });
      expect(duplicate.code).not.toBe(0);
      expect(duplicate.stdout + duplicate.stderr).toContain("already exists on this board");
      const missingRemove = await spawnCli(["agents", "remove", "Ghost", "--force", "--json"], { cwd: projectDir, home });
      expect(missingRemove.code).not.toBe(0);
      expect(missingRemove.stdout + missingRemove.stderr).toContain("No agent");
      expect(missingRemove.stdout + missingRemove.stderr).toContain("Ghost");

      const task = await spawnCli(["tasks", "--add", "--title", "Delegated work", "--json"], { cwd: projectDir, home });
      expect(task.code, task.stderr).toBe(0);
      const taskId = (JSON.parse(task.stdout) as { task: { id: string } }).task.id;
      const delegated = await spawnCli(["agents", "delegate", taskId, "--to", "Ada", "--brief", "Ship the widget", "--json"], { cwd: projectDir, home });
      expect(delegated.code, delegated.stderr).toBe(0);
      expect(JSON.parse(delegated.stdout)).toMatchObject({ taskId, agent: "Ada", briefWritten: true });
      const got = await spawnCli(["tasks", "--get", taskId, "--json"], { cwd: projectDir, home });
      const stored = (JSON.parse(got.stdout) as { task: { agent?: string; description: string } }).task;
      expect(stored.agent).toBe("Ada");
      expect(stored.description).toContain("## Brief\n\nShip the widget");

      server = createServer((req, res) => {
        if (req.method === "GET" && (req.url ?? "").startsWith("/api/v0/agents")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              agents: [
                { id: "ag_1", name: "Orca", role: "orchestrator", harness: "pi", harnessVersion: null, model: null, notify: true, settings: {}, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", live: true, status: "available" },
                { id: "ag_2", name: "PC", role: "worker", harness: "pi", harnessVersion: null, model: "demo/model-v1", notify: false, settings: {}, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", live: false, status: "unavailable" },
              ],
              orchestrator: "Orca",
              frontDoor: { id: "ag_1", name: "Orca" },
            }),
          );
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
      });
      await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const apiUrl = `http://127.0.0.1:${port}`;

      const onlineProject = mkdtempSync(join(tmpdir(), "agent-registry-online-"));
      const onlineHome = mkdtempSync(join(tmpdir(), "agent-registry-online-home-"));
      try {
        mkdirSync(join(onlineHome, ".vibeflow"), { recursive: true });
        mkdirSync(join(onlineProject, ".vibeflow"), { recursive: true });
        const credentialsPath = join(onlineHome, ".vibeflow", "credentials.json");
        writeFileSync(credentialsPath, JSON.stringify({ [apiUrl]: { token: "vbf_pat_registry_test", workspaceId: "board-xyz", account: null, updatedAt: "2026-12-01T00:00:00.000Z" } }));
        chmodSync(credentialsPath, 0o600);
        writeFileSync(join(onlineProject, ".vibeflow", "settings.json"), JSON.stringify({ workspace: { apiUrl, id: "board-xyz" } }));
        const onlineList = await spawnCli(["agents", "list", "--json"], {
          cwd: onlineProject,
          home: onlineHome,
          env: { VIBEFLOW_API_URL: apiUrl, VIBEFLOW_HOOKS: "0" },
        });
        expect(onlineList.code, onlineList.stderr).toBe(0);
        const hosted = JSON.parse(onlineList.stdout) as { source: string; agents: Array<{ name: string; live: boolean }>; orchestrator: string };
        expect(hosted.source).toBe("online");
        expect(hosted.orchestrator).toBe("Orca");
        expect(hosted.agents.map((a) => [a.name, a.live])).toEqual([["Orca", true], ["PC", false]]);
      } finally {
        rmSync(onlineProject, { recursive: true, force: true });
        rmSync(onlineHome, { recursive: true, force: true });
      }
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 90_000);
});
