/**
 * Playwright/CLI e2e — feature `cli-mcp.online-auth-and-credentials`:
 * device login rotates a fresh token for the first project, reuses the live
 * machine credential for a second project, auth status never prints the secret
 * and logout from a nested directory clears the enclosing project.
 */
import { describe, it, expect } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";
import { spawnCli } from "../e2e/mcp-helpers.js";

const TOKEN = "vbf_pat_online_auth_e2e_secret_1234567890";
const BOARD = { id: "board-auth", name: "Auth Board", slug: "auth", role: "owner" };

function runCliWithStdin(args: string[], opts: { cwd: string; home: string; env?: Record<string, string>; stdin?: string }) {
  return new Promise<{ stdout: string; stderr: string; code: number | null }>((resolveDone) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      cwd: opts.cwd,
      env: isolatedCliEnv({ home: opts.home, cwd: opts.cwd, env: { VIBEFLOW_NO_BROWSER: "1", ...(opts.env ?? {}) } }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveDone({ stdout, stderr, code });
    });
    if (opts.stdin !== undefined) child.stdin.write(opts.stdin);
    child.stdin.end();
  });
}

describe("online auth and credentials", () => {
  it("rotates and reuses the machine token, reports status without secrets and logs out from a nested directory", async () => {
    let minted = 0;
    const polls: Array<Record<string, unknown>> = [];
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const finish = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      const url = req.url ?? "";
      if (req.method === "POST" && url === "/api/v0/auth/device-init") {
        finish(200, { deviceCode: "auth-dev-code", userCode: "AUTH-1", verificationUrl: "http://127.0.0.1/auth-verify", expiresIn: 20 });
        return;
      }
      if (req.method === "POST" && url === "/api/v0/auth/device-poll") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          const parsed = (body ? JSON.parse(body) : {}) as Record<string, unknown>;
          polls.push(parsed);
          if (parsed.rotate === true) {
            minted += 1;
            finish(200, { token: TOKEN });
            return;
          }
          finish(200, { reused: true, tokenId: "pat-live", name: "field-box (Linux)" });
        });
        return;
      }
      if (req.method === "GET" && url === "/api/v0/me") {
        if (req.headers.authorization === `Bearer ${TOKEN}`) {
          finish(200, { id: "user_auth", name: "Auth", email: "auth@example.com", image: null });
          return;
        }
        finish(401, { error: "unauthorized", code: "UNAUTHENTICATED" });
        return;
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        finish(401, { error: "unauthorized", code: "UNAUTHENTICATED" });
        return;
      }
      if (req.method === "GET" && url === "/api/v0/boards") {
        finish(200, { items: [BOARD], nextCursor: null });
        return;
      }
      if (req.method === "GET" && url === "/api/v0/settings") {
        finish(200, { settings: {} });
        return;
      }
      if (req.method === "GET" && url.startsWith("/api/v0/tasks")) {
        finish(200, { items: [], nextCursor: null });
        return;
      }
      finish(404, { error: "not found" });
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const apiUrl = `http://127.0.0.1:${port}`;
    const home = mkdtempSync(join(tmpdir(), "online-auth-home-"));
    const projectOne = mkdtempSync(join(tmpdir(), "online-auth-one-"));
    const projectTwo = mkdtempSync(join(tmpdir(), "online-auth-two-"));
    try {
      for (const dir of [projectOne, projectTwo]) {
        mkdirSync(join(dir, ".vibeflow"), { recursive: true });
        writeFileSync(join(dir, ".vibeflow", "settings.json"), "{}", "utf8");
      }

      const first = await runCliWithStdin(["login"], {
        cwd: projectOne,
        home,
        env: { VIBEFLOW_API_URL: apiUrl },
        stdin: "n\n",
      });
      expect(first.code, first.stderr).toBe(0);
      expect(first.stdout).toContain("Logged in successfully. Now operating in online mode.");
      expect(minted).toBe(1);
      expect(polls.some((body) => body.rotate === true)).toBe(true);
      const credentialsPath = join(home, ".vibeflow", "credentials.json");
      expect(existsSync(credentialsPath)).toBe(true);
      const firstCredential = (JSON.parse(readFileSync(credentialsPath, "utf8")) as Record<string, { token: string }>)[apiUrl];
      expect(firstCredential?.token).toBe(TOKEN);
      const firstPointer = JSON.parse(readFileSync(join(projectOne, ".vibeflow", "settings.json"), "utf8")) as { workspace?: { id: string } };
      expect(firstPointer.workspace?.id).toBe(BOARD.id);

      const pollsBeforeReuse = polls.length;
      const second = await runCliWithStdin(["login"], {
        cwd: projectTwo,
        home,
        env: { VIBEFLOW_API_URL: apiUrl },
        stdin: "n\n",
      });
      expect(second.code, second.stderr).toBe(0);
      expect(minted).toBe(1);
      expect(polls.slice(pollsBeforeReuse).some((body) => body.rotate === true)).toBe(false);
      const secondCredential = (JSON.parse(readFileSync(credentialsPath, "utf8")) as Record<string, { token: string }>)[apiUrl];
      expect(secondCredential?.token).toBe(TOKEN);
      const secondPointer = JSON.parse(readFileSync(join(projectTwo, ".vibeflow", "settings.json"), "utf8")) as { workspace?: { id: string } };
      expect(secondPointer.workspace?.id).toBe(BOARD.id);

      const nested = join(projectTwo, "packages", "demo");
      mkdirSync(nested, { recursive: true });
      const status = await spawnCli(["auth", "status"], {
        cwd: nested,
        home,
        env: { VIBEFLOW_API_URL: apiUrl, VIBEFLOW_CLI_SKIP_REFRESH: "1", VIBEFLOW_HOOKS: "0" },
      });
      expect(status.code, status.stderr).toBe(0);
      expect(status.stdout).toContain("Online");
      expect(status.stdout).toContain(BOARD.id);
      expect(status.stdout).toContain(apiUrl);
      expect(status.stdout).not.toContain(TOKEN);

      const logout = await spawnCli(["auth", "logout", "--unlink"], {
        cwd: nested,
        home,
        env: { VIBEFLOW_API_URL: apiUrl, VIBEFLOW_CLI_SKIP_REFRESH: "1", VIBEFLOW_HOOKS: "0" },
      });
      expect(logout.code, logout.stderr).toBe(0);
      expect(logout.stdout).toContain("Logged out. Now operating in local mode.");
      const afterLogout = existsSync(credentialsPath)
        ? (JSON.parse(readFileSync(credentialsPath, "utf8")) as Record<string, unknown>)
        : {};
      expect(afterLogout[apiUrl]).toBeUndefined();
      const clearedPointer = JSON.parse(readFileSync(join(projectTwo, ".vibeflow", "settings.json"), "utf8")) as { workspace?: unknown };
      expect(clearedPointer.workspace).toBeUndefined();
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(home, { recursive: true, force: true });
      rmSync(projectOne, { recursive: true, force: true });
      rmSync(projectTwo, { recursive: true, force: true });
    }
  }, 120_000);
});
