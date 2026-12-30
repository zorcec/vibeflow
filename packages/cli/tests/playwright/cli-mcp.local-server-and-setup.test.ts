/**
 * Playwright/CLI e2e — feature `cli-mcp.local-server-and-setup`:
 * serve/kanban resolve a project root, kanban dev mode serves the on-disk
 * bundle, setup installs the pi extension and telemetry reports/switches off.
 */
import { describe, it, expect } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli, ensureTaskDirs } from "../e2e/mcp-helpers.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";
import { getFreePort } from "../ports.js";

function waitFor(child: ChildProcess, needles: string[], timeoutMs = 25_000): Promise<{ stdout: string; stderr: string; all: string }> {
  return new Promise((resolveWait, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${needles.join("/")}; stdout=${stdout} stderr=${stderr}`)), timeoutMs);
    const check = () => {
      const all = `${stdout}${stderr}`;
      if (needles.every((needle) => all.includes(needle))) {
        clearTimeout(timer);
        resolveWait({ stdout, stderr, all });
      }
    };
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
      check();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
      check();
    });
    child.once("exit", (code) => {
      check();
      if (!needles.every((needle) => `${stdout}${stderr}`.includes(needle))) {
        clearTimeout(timer);
        reject(new Error(`server exited ${code}: ${stderr}`));
      }
    });
  });
}

describe("local server and setup", () => {
  it("serves a resolved project root in dev mode and installs setup while telemetry can be switched off", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "local-server-proj-"));
    const bareDir = mkdtempSync(join(tmpdir(), "local-server-bare-"));
    const home = mkdtempSync(join(tmpdir(), "local-server-home-"));
    const children: ChildProcess[] = [];
    try {
      ensureTaskDirs(projectDir);
      const setup = await spawnCli(["setup", "pi", "--json"], { cwd: projectDir, home });
      expect(setup.code, setup.stderr).toBe(0);
      const setupPayload = JSON.parse(setup.stdout) as { installed: boolean; path: string };
      expect(setupPayload.installed).toBe(true);
      expect(existsSync(setupPayload.path)).toBe(true);
      expect(readFileSync(setupPayload.path, "utf8")).toContain("// vibeflow-cli:");

      const telemetryStatus = await spawnCli(["telemetry", "--status"], { cwd: projectDir, home });
      expect(telemetryStatus.code, telemetryStatus.stderr).toBe(0);
      expect(telemetryStatus.stdout).toContain("Telemetry status:");
      const telemetryOff = await spawnCli(["telemetry", "--disable"], { cwd: projectDir, home });
      expect(telemetryOff.code, telemetryOff.stderr).toBe(0);
      expect(telemetryOff.stdout).toContain("Telemetry disabled");

      const servePort = await getFreePort();
      const serveChild = spawn(process.execPath, [CLI_ENTRY, "serve", "--project", projectDir, "-p", String(servePort), "--no-open"], {
        cwd: bareDir,
        env: isolatedCliEnv({ home, cwd: bareDir }),
        stdio: ["ignore", "pipe", "pipe"],
      });
      children.push(serveChild);
      const served = await waitFor(serveChild, ["Project root:", resolve(projectDir), "Vibeflow running"]);
      expect(served.all).toContain("Vibeflow running");
      const created = await spawnCli(["tasks", "--add", "--title", "Served task", "--json"], { cwd: projectDir, home });
      expect(created.code, created.stderr).toBe(0);
      const tasksRes = await fetch(`http://127.0.0.1:${servePort}/api/tasks`);
      expect(tasksRes.status).toBe(200);
      expect(await tasksRes.text()).toContain("Served task");
      serveChild.kill("SIGKILL");
      await new Promise<void>((resolveExit) => serveChild.once("close", () => resolveExit()));

      const devBundle = join(projectDir, "dev-bundle.js");
      writeFileSync(devBundle, "/* kanban dev marker */", "utf8");
      const kanbanPort = await getFreePort();
      const kanbanChild = spawn(
        process.execPath,
        [CLI_ENTRY, "kanban", "--project", projectDir, "--dev", "--no-open", "--no-changelog", "-p", String(kanbanPort)],
        {
          cwd: bareDir,
          env: isolatedCliEnv({ home, cwd: bareDir, env: { VIBEFLOW_KANBAN_DEV_BUNDLE: devBundle } }),
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      children.push(kanbanChild);
      await waitFor(kanbanChild, ["Kanban board ready", `Project root: ${resolve(projectDir)}`]);
      const board = await (await fetch(`http://127.0.0.1:${kanbanPort}/kanban`)).text();
      expect(board).toContain("/__vibeflow__/kanban-dev.js");
      const assetRes = await fetch(`http://127.0.0.1:${kanbanPort}/__vibeflow__/kanban-dev.js`);
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get("cache-control")).toBe("no-store");
      expect(await assetRes.text()).toContain("kanban dev marker");
      expect(existsSync(join(bareDir, ".vibeflow"))).toBe(false);
      kanbanChild.kill("SIGKILL");
      await new Promise<void>((resolveExit) => kanbanChild.once("close", () => resolveExit()));
    } finally {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(bareDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 90_000);
});
