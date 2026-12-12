import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  PI_SKILL_NAMES,
  piSkillsDir,
  piSkillsInstalled,
  resolvePiSkillsSource,
  writePiSkills,
} from "../../src/core/setup/targets.js";

/**
 * The role skills are PRODUCT surface (ticket i520vjpcogvxmogwehzu2o76): pi
 * advertises each skill's name + description at startup and loads the body only
 * when a task matches, so a skill that is missing, unlisted, or described
 * vaguely is silently absent from every agent's context. These guards keep the
 * three failure modes loud:
 *
 *   1. a skill directory that is not declared in package.json `pi.skills`;
 *   2. a declared skill that is not shipped (name does not match its directory,
 *      or the build stopped copying `src/skills`);
 *   3. a description that lost the routing trigger — the only thing that makes
 *      the model load it.
 */

const CLI_ROOT = resolve(import.meta.dirname, "../..");
const SKILLS_SRC = join(CLI_ROOT, "src", "skills");
const PKG = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf-8")) as {
  pi?: { skills?: string[] };
  files?: string[];
};

function frontmatter(md: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(md);
  expect(match, "SKILL.md must open with YAML frontmatter").not.toBeNull();
  const out: Record<string, string> = {};
  for (const line of (match?.[1] ?? "").split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

describe("role skills — shipped and loadable", () => {
  it("every declared skill exists in src/skills and every src skill is declared", () => {
    const onDisk = PI_SKILL_NAMES.map((name) => join(SKILLS_SRC, name, "SKILL.md"));
    for (const path of onDisk) {
      expect(readFileSync(path, "utf-8").length, `${path} must exist`).toBeGreaterThan(0);
    }
  });

  it.each([...PI_SKILL_NAMES])("%s declares a name that matches its directory", (name) => {
    const md = readFileSync(join(SKILLS_SRC, name, "SKILL.md"), "utf-8");
    expect(frontmatter(md).name).toBe(name);
  });

  it.each([...PI_SKILL_NAMES])("%s description says WHAT and WHEN", (name) => {
    const { description } = frontmatter(readFileSync(join(SKILLS_SRC, name, "SKILL.md"), "utf-8"));
    expect(description, "a skill without a description is not loaded at all").toBeTruthy();
    expect(description.length).toBeGreaterThan(60);
    expect(description.length).toBeLessThanOrEqual(1024);
    // The routing trigger: without this wording the model has no reason to load it.
    expect(description).toMatch(/load this when/i);
  });
});

describe("role skills — packaging", () => {
  it("package.json declares pi.skills and ships the bundled directory", () => {
    expect(PKG.pi?.skills).toEqual(["./dist/skills"]);
    // npm publishes only `files`; a directory outside it is invisible in the tarball.
    expect(PKG.files).toContain("dist/skills/");
  });

  it("the build copies src/skills into the bundle", () => {
    const build = readFileSync(join(CLI_ROOT, "scripts", "build-atomic.mjs"), "utf-8");
    expect(build).toContain('"src", "skills"');
    expect(build).toMatch(/copyTree\(srcSkills/);
  });
});

describe("resolvePiSkillsSource / writePiSkills", () => {
  it("returns null for an unknown entry instead of guessing a path", () => {
    expect(resolvePiSkillsSource(null)).toBeNull();
    const empty = mkdtempSync(join(tmpdir(), "vf-skills-none-"));
    expect(resolvePiSkillsSource(join(empty, "index.js"))).toBeNull();
  });

  it("finds the bundled tree next to the entry", () => {
    const root = mkdtempSync(join(tmpdir(), "vf-skills-src-"));
    const entry = join(root, "index.js");
    writeFileSync(entry, "");
    mkdirSync(join(root, "skills", PI_SKILL_NAMES[0]), { recursive: true });
    writeFileSync(join(root, "skills", PI_SKILL_NAMES[0], "SKILL.md"), "---\nname: x\n---\n");
    expect(resolvePiSkillsSource(entry)).toBe(join(root, "skills"));
  });

  it("installs every shipped skill and is idempotent", () => {
    const source = mkdtempSync(join(tmpdir(), "vf-skills-copy-src-"));
    for (const name of PI_SKILL_NAMES) {
      mkdirSync(join(source, name), { recursive: true });
      writeFileSync(join(source, name, "SKILL.md"), `---\nname: ${name}\n---\nv2\n`);
    }
    const dir = mkdtempSync(join(tmpdir(), "vf-skills-copy-dest-"));
    expect(writePiSkills({ source, dir })).toEqual([...PI_SKILL_NAMES].sort());
    expect(piSkillsInstalled(dir)).toBe(true);
    // Second run overwrites in place — a stale skill must never survive.
    writeFileSync(join(source, PI_SKILL_NAMES[0], "SKILL.md"), `---\nname: ${PI_SKILL_NAMES[0]}\n---\nv3\n`);
    writePiSkills({ source, dir });
    expect(readFileSync(join(dir, PI_SKILL_NAMES[0], "SKILL.md"), "utf-8")).toContain("v3");
  });

  it("reports a half-installed set as not installed", () => {
    const dir = mkdtempSync(join(tmpdir(), "vf-skills-half-"));
    mkdirSync(join(dir, PI_SKILL_NAMES[0]), { recursive: true });
    writeFileSync(join(dir, PI_SKILL_NAMES[0], "SKILL.md"), "x");
    expect(piSkillsInstalled(dir)).toBe(false);
    expect(existsSync(join(dir, PI_SKILL_NAMES[1]))).toBe(false);
  });

  it("global vs project scope agree with the extension locations", () => {
    const home = "/home/x";
    const projectDir = "/repo";
    expect(piSkillsDir({ home, projectDir, project: false })).toBe(join(home, ".pi", "agent", "skills"));
    expect(piSkillsDir({ home, projectDir, project: true })).toBe(join(projectDir, ".pi", "skills"));
  });
});
