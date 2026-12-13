/**
 * `tasks --add --decompose` REFUSES BY NAME — and writes nothing
 * (workflow §12.1 stage 4; ticket ovji0sfj2lslkhsldjurh8qc).
 *
 * The unit suite pins the checker's decision; this suite proves the CLI actually
 * enforces it, in a temp project, by spawning the built binary. That distinction
 * matters here: a checker that is never called is exactly the "comment + a skill
 * sentence" the ticket says is not a proof.
 *
 * Every refusal is asserted THREE ways: the named code in `--json`, a non-zero
 * exit, and an unchanged board — a refusal that created the child anyway would
 * pass a code-only assertion.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnCliIsolated } from "./spawn-isolated.js";

const BODY = [
  "## Outcome",
  "The worker ships the thing.",
  "",
  "## Constraints",
  "public repo only; ADR-0008.",
  "",
  "## Acceptance",
  "`pnpm test` green on the touched suites.",
  "",
  "## Evidence",
  "the failing test first, then the passing one.",
].join("\n");

let cliHome: string;
let projectDir: string;

beforeEach(() => {
  cliHome = mkdtempSync(join(tmpdir(), "vf-decompose-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "vf-decompose-proj-"));
});

afterEach(() => {
  rmSync(cliHome, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
});

async function runCli(args: string[]) {
  return spawnCliIsolated(args, {
    cwd: projectDir,
    home: cliHome,
    timeoutMs: 30_000,
  });
}

/** The one task list, read back from the board (the write's own store). */
async function boardTitles(): Promise<string[]> {
  const listed = await runCli(["tasks", "--json", "--children"]);
  expect(listed.code, `stderr: ${listed.stderr}`).toBe(0);
  const payload = JSON.parse(listed.stdout) as {
    tasks: Array<{ title: string }>;
  };
  return payload.tasks.map((task) => task.title);
}

/** Create the epic every decomposed child needs, plus one registered agent. */
async function seedEpicAndAgent(): Promise<string> {
  const epic = await runCli(["tasks", "--add", "--title", "Epic", "--json"]);
  expect(epic.code, `stderr: ${epic.stderr}`).toBe(0);
  const epicId = (JSON.parse(epic.stdout) as { task: { id: string } }).task.id;
  const agent = await runCli(["agents", "add", "--name", "ada"]);
  expect(agent.code, `stderr: ${agent.stderr}`).toBe(0);
  return epicId;
}

function refusalOf(stderr: string): { code: string; message: string } {
  const parsed = JSON.parse(stderr) as {
    ok: boolean;
    error: { code: string; message: string };
  };
  expect(parsed.ok).toBe(false);
  return parsed.error;
}

describe("a decomposed child cannot be created broken", () => {
  it("without its epic — DECOMPOSE_NO_PARENT", async () => {
    await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "child",
      "--assignee",
      "ada",
      "--description",
      BODY,
      "--json",
    ]);
    expect(res.code).toBe(2);
    expect(refusalOf(res.stderr).code).toBe("DECOMPOSE_NO_PARENT");
    // Nothing was written: the board still holds only the epic.
    expect(await boardTitles()).toEqual(["Epic"]);
  });

  it("without an owner — DECOMPOSE_NO_ASSIGNEE", async () => {
    const epicId = await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "child",
      "--parent",
      epicId,
      "--description",
      BODY,
      "--json",
    ]);
    expect(res.code).toBe(2);
    expect(refusalOf(res.stderr).code).toBe("DECOMPOSE_NO_ASSIGNEE");
    expect(await boardTitles()).toEqual(["Epic"]);
  });

  it("with an owner nothing can claim — DECOMPOSE_UNKNOWN_ASSIGNEE", async () => {
    const epicId = await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "child",
      "--parent",
      epicId,
      "--assignee",
      "ghost",
      "--description",
      BODY,
      "--json",
    ]);
    expect(res.code).toBe(2);
    const refusal = refusalOf(res.stderr);
    expect(refusal.code).toBe("DECOMPOSE_UNKNOWN_ASSIGNEE");
    expect(refusal.message).toContain("ghost");
    expect(await boardTitles()).toEqual(["Epic"]);
  });

  it("already in motion — DECOMPOSE_NOT_TODO", async () => {
    const epicId = await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "child",
      "--parent",
      epicId,
      "--assignee",
      "ada",
      "--set-status",
      "in-progress",
      "--description",
      BODY,
      "--json",
    ]);
    expect(res.code).toBe(2);
    expect(refusalOf(res.stderr).code).toBe("DECOMPOSE_NOT_TODO");
    expect(await boardTitles()).toEqual(["Epic"]);
  });

  it("with nothing to prove — DECOMPOSE_MISSING_SECTIONS names the missing section", async () => {
    const epicId = await seedEpicAndAgent();
    const bodyWithoutEvidence = BODY.split("\n")
      .filter((line) => line.trimEnd() !== "## Evidence")
      .join("\n");
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "child",
      "--parent",
      epicId,
      "--assignee",
      "ada",
      "--description",
      bodyWithoutEvidence,
      "--json",
    ]);
    expect(res.code).toBe(2);
    const refusal = refusalOf(res.stderr);
    expect(refusal.code).toBe("DECOMPOSE_MISSING_SECTIONS");
    expect(refusal.message).toContain("## Evidence");
    expect(await boardTitles()).toEqual(["Epic"]);
  });

  it("`--assignee` alone is refused for an unknown name — AGENT_NOT_FOUND", async () => {
    // The same field `delegate_task` writes: an assignment to nobody is invisible
    // work on every path, not only on the decomposed one.
    await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--title",
      "plain",
      "--assignee",
      "ghost",
      "--json",
    ]);
    expect(res.code).toBe(2);
    expect(refusalOf(res.stderr).code).toBe("AGENT_NOT_FOUND");
    expect(await boardTitles()).toEqual(["Epic"]);
  });
});

describe("a complete child is created with the shape the workflow promises", () => {
  it("carries its epic, its assignee and the todo status — readable back", async () => {
    const epicId = await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "Ship the child",
      "--parent",
      epicId,
      "--assignee",
      "  ADA ",
      "--description",
      BODY,
      "--json",
    ]);
    expect(res.code, `stderr: ${res.stderr}`).toBe(0);
    const createdId = (JSON.parse(res.stdout) as { task: { id: string } }).task.id;

    const read = await runCli(["tasks", "--get", createdId, "--json"]);
    expect(read.code, `stderr: ${read.stderr}`).toBe(0);
    const task = (JSON.parse(read.stdout) as {
      task: {
        id: string;
        status: string;
        parent?: { id: string; title: string } | null;
        agent?: string;
        description?: string;
      };
    }).task;

    // The four parts of the promise, read from the WRITE's own store.
    expect(task.parent?.id).toBe(epicId);
    // The registry's canonical spelling, not the raw flag.
    expect(task.agent).toBe("ada");
    expect(task.status).toBe("todo");
    expect(task.description).toContain("## Evidence");
  });

  it("the dry-run preview carries the same assignee the write stores", async () => {
    const epicId = await seedEpicAndAgent();
    const res = await runCli([
      "tasks",
      "--add",
      "--decompose",
      "--title",
      "Ship the child",
      "--parent",
      epicId,
      "--assignee",
      "ada",
      "--description",
      BODY,
      "--dry-run",
      "--json",
    ]);
    expect(res.code, `stderr: ${res.stderr}`).toBe(0);
    const payload = JSON.parse(res.stdout) as { task: { agent?: string } };
    expect(payload.task.agent).toBe("ada");
    // A preview writes nothing.
    expect(await boardTitles()).toEqual(["Epic"]);
  });
});
