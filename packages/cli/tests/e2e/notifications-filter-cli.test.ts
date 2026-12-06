/**
 * `vibeflow notifications filter` end to end (ticket tivwxtc4o741ui8vz0q1igw5):
 * the command that finally SETS a filter without a text editor.
 *
 * Every assertion goes through the BUILT CLI in a temp project + temp HOME, so
 * the flags, the precedence the follower runs, the file on disk and the
 * commander wiring (`notifications filter` is a SUBCOMMAND of a command that
 * also has an action) are exercised the way a user calls them.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCliIsolated } from "./spawn-isolated.js";
import { ensureTaskDirs } from "../../src/core/tasks.js";

let cliHome: string;
let projectDir: string;

beforeEach(() => {
  cliHome = mkdtempSync(join(tmpdir(), "vf-filter-cli-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "vf-filter-cli-proj-"));
  ensureTaskDirs(projectDir);
});

afterEach(() => {
  rmSync(cliHome, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
});

/** The unit setup pins `VIBEFLOW_EVENTS=0`; the spawned CLI opts back in. */
const EVENTS_ON = { VIBEFLOW_EVENTS: "1" };

async function runCli(args: string[]) {
  return spawnCliIsolated(args, {
    cwd: projectDir,
    home: cliHome,
    env: EVENTS_ON,
    timeoutMs: 30_000,
  });
}

const projectFile = () => join(projectDir, ".vibeflow", "notifications-filter.json");
const userFile = () => join(cliHome, ".vibeflow", "notifications-filter.json");

describe("vibeflow notifications filter (e2e)", () => {
  it("shows 'no filter' on a clean project", async () => {
    const run = await runCli(["notifications", "filter"]);
    expect(run.code, `stderr: ${run.stderr}`).toBe(0);
    expect(run.stdout).toContain("no filter");
  });

  it("--set writes the project file and --show reports the source", async () => {
    const set = await runCli([
      "notifications",
      "filter",
      "--set",
      "type=task.comment,task.update",
    ]);
    expect(set.code, `stderr: ${set.stderr}`).toBe(0);
    expect(JSON.parse(readFileSync(projectFile(), "utf8"))).toEqual({
      type: ["task.comment", "task.update"],
    });

    const show = await runCli(["notifications", "filter", "--show"]);
    expect(show.code, `stderr: ${show.stderr}`).toBe(0);
    expect(show.stdout).toContain("type = task.comment|task.update");
    expect(show.stdout).toContain("(project)");
  });

  it("--add appends and dedupes, --unset removes, --clear empties but keeps unknown keys", async () => {
    await runCli(["notifications", "filter", "--set", "type=task.comment"]);
    const add = await runCli([
      "notifications",
      "filter",
      "--add",
      "type=!task.update",
      "--add",
      "type=task.comment",
    ]);
    expect(add.code, `stderr: ${add.stderr}`).toBe(0);
    expect(JSON.parse(readFileSync(projectFile(), "utf8"))).toEqual({
      type: ["task.comment", "!task.update"],
    });

    const unset = await runCli(["notifications", "filter", "--unset", "type"]);
    expect(unset.code, `stderr: ${unset.stderr}`).toBe(0);
    expect(JSON.parse(readFileSync(projectFile(), "utf8"))).toEqual({});

    writeFileSync(projectFile(), JSON.stringify({ type: ["task.comment"], mine: 1 }), "utf8");
    const clear = await runCli(["notifications", "filter", "--clear"]);
    expect(clear.code, `stderr: ${clear.stderr}`).toBe(0);
    expect(JSON.parse(readFileSync(projectFile(), "utf8"))).toEqual({ mine: 1 });
  });

  it("refuses an unknown dimension and an invalid value without writing", async () => {
    const unknown = await runCli(["notifications", "filter", "--set", "nope=1"]);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("Unknown filter dimension");

    const bare = await runCli(["notifications", "filter", "--set", "type=!"]);
    expect(bare.code).toBe(2);
    expect(bare.stderr.toLowerCase()).toContain("needs a value");
    // Nothing was created by either refusal.
    expect(() => readFileSync(projectFile(), "utf8")).toThrow();
  });

  it("--check exits 2 on a broken file and 0 on a good one", async () => {
    writeFileSync(projectFile(), "{ nope", "utf8");
    const broken = await runCli(["notifications", "filter", "--check"]);
    expect(broken.code).toBe(2);
    expect(broken.stderr).toContain("not valid JSON");

    writeFileSync(projectFile(), JSON.stringify({ type: ["task.comment"] }), "utf8");
    const good = await runCli(["notifications", "filter", "--check"]);
    expect(good.code, `stderr: ${good.stderr}`).toBe(0);
    expect(good.stdout).toContain("is valid");
  });

  it("--global writes the user-level file", async () => {
    const glob = await runCli([
      "notifications",
      "filter",
      "--global",
      "--set",
      "taskType=Research",
    ]);
    expect(glob.code, `stderr: ${glob.stderr}`).toBe(0);
    expect(JSON.parse(readFileSync(userFile(), "utf8"))).toEqual({
      taskType: ["Research"],
    });
    // The project file was NOT touched.
    expect(() => readFileSync(projectFile(), "utf8")).toThrow();
  });

  it("bare `notifications` still reads the feed (the subcommand did not shadow the action)", async () => {
    const add = await runCli(["tasks", "--add", "--title", "Wiring guard"]);
    expect(add.code, `stderr: ${add.stderr}`).toBe(0);
    const feed = await runCli(["notifications", "--local", "--json"]);
    expect(feed.code, `stderr: ${feed.stderr}`).toBe(0);
    const payload = JSON.parse(feed.stdout) as { count: number; notifications: { type: string }[] };
    expect(payload.count).toBeGreaterThanOrEqual(1);
    expect(payload.notifications[0]!.type).toBe("task.create");
  });
});
