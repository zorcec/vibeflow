/**
 * A refusal's hint must belong to ITS code (ticket nxh5kls4v7fecaji2wehp7sm).
 *
 * `agents add` printed the duplicate-name hint under every registry refusal, so
 * the correct `ORCHESTRATOR_EXISTS` refusal ("this board already has one") was
 * followed by an explanation of identifiers — an answer to a question the user
 * did not ask, in the seconds where they are learning the model. The hint is
 * now mapped by code; a code without a specific hint gets one line, never
 * somebody else's.
 *
 * Both directions are pinned: the identifiers hint must survive under
 * `AGENT_NAME_TAKEN` (a generic-hint regression in either direction is a bug),
 * and it must be ABSENT under `ORCHESTRATOR_EXISTS`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seedGitUser, spawnCli } from "./mcp-helpers.js";

const IDENTIFIERS_HINT =
  "Names are identifiers: an existing name means a different agent, not a second one.";
const PROMOTE_HINT =
  "One front door per board: `vibeflow agents promote <name>` demotes the current orchestrator and promotes its successor in the same write.";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function freshProject(): { dir: string; home: string } {
  const dir = mkdtempSync(join(tmpdir(), "agents-hint-e2e-"));
  const home = mkdtempSync(join(tmpdir(), "agents-hint-home-"));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });
  seedGitUser(dir);
  return { dir, home };
}

describe("agents add — the hint is chosen by the refusal code", () => {
  it("a duplicate NAME explains identifiers", async () => {
    const { dir, home } = freshProject();
    expect((await spawnCli(["agents", "add", "--name", "Ada"], { cwd: dir, home })).code).toBe(0);

    const res = await spawnCli(["agents", "add", "--name", "  ADA "], { cwd: dir, home });
    expect(res.code).toBe(2);
    // A refusal is stderr (the human line and the hint); an envelope is stderr
    // too, so `--json` callers get a machine refusal and stdout stays clean.
    expect(res.stderr).toContain('An agent named "Ada" already exists');
    expect(res.stderr).toContain(IDENTIFIERS_HINT);
    expect(res.stderr).not.toContain("One front door per board");
  });

  it("a second ORCHESTRATOR explains the promotion, NOT identifiers", async () => {
    const { dir, home } = freshProject();
    expect(
      (await spawnCli(["agents", "add", "--name", "Lead", "--role", "orchestrator"], { cwd: dir, home }))
        .code,
    ).toBe(0);

    const res = await spawnCli(
      ["agents", "add", "--name", "Lead2", "--role", "orchestrator"],
      { cwd: dir, home },
    );
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("This board already has an orchestrator");
    expect(res.stderr).toContain(PROMOTE_HINT);
    // The bug: this line used to appear here, where it explains nothing.
    expect(res.stderr).not.toContain(IDENTIFIERS_HINT);
    expect(res.stderr).not.toContain("Names are identifiers");
  });

  it("--json carries the same per-code suggestion", async () => {
    const { dir, home } = freshProject();
    await spawnCli(["agents", "add", "--name", "Lead", "--role", "orchestrator"], { cwd: dir, home });

    const clash = await spawnCli(["agents", "add", "--name", "lead", "--json"], { cwd: dir, home });
    expect(clash.code).toBe(2);
    expect((JSON.parse(clash.stderr) as { error: { suggestion: string } }).error.suggestion).toBe(
      IDENTIFIERS_HINT,
    );

    const second = await spawnCli(
      ["agents", "add", "--name", "Lead2", "--role", "orchestrator", "--json"],
      { cwd: dir, home },
    );
    const body = JSON.parse(second.stderr) as {
      ok: boolean;
      error: { code: string; suggestion: string };
    };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("E_USAGE");
    expect(body.error.suggestion).toBe(PROMOTE_HINT);
  });
});

/**
 * The SAME rule for `agents run` (ticket c7ajkzjswqkt3j0oxbc0ju6z).
 *
 * `core/agents/run.ts` used to build its hint from its own if/else whose DEFAULT
 * branch was the identifiers sentence. It is now the one map, read by code — so
 * a refusal `agents run` did not anticipate cannot come out explained as a
 * naming conflict. This asserts through the binary because the sentence a user
 * reads is the artifact, not the branch.
 */
describe("agents run — the hint comes from the same map", () => {
  it("an unusable name explains the NAME, never the identifiers rule", async () => {
    const { dir, home } = freshProject();
    const res = await spawnCli(
      ["agents", "run", "--name", "x".repeat(70)],
      { cwd: dir, home },
    );

    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain("A name is 1–64 characters");
    expect(res.stderr).not.toContain("Names are identifiers");
    expect(res.stderr).not.toContain("One front door per board");
  });
});
