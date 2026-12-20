import chalk from "chalk";
import { resolve } from "node:path";
import { deleteCredential } from "./credentials.js";
import {
  deleteProjectPointer,
  readProjectPointer,
  type ProjectWorkspacePointer,
} from "./project-pointer.js";
import { findEnclosingProject } from "./project-auth.js";

/**
 * The linked project for `dir`, resolved the same way `resolveProjectAuth`
 * does (ADR-0005): the directory's own pointer first, else the nearest
 * ancestor that holds one. Without the walk-up, `auth logout` in a
 * subdirectory of a linked project answered "not linked — nothing to log
 * out" while `kanban` and `tasks` resolved online through that ancestor's
 * pointer, so the project could not be logged out from the subdirectory at
 * all (ticket jqo1ywl9m2g6yfrdd0bfnh69).
 */
function resolveLinkedProject(
  dir: string,
): { pointer: ProjectWorkspacePointer; projectDir: string } | null {
  const own = readProjectPointer(dir);
  if (own) return { pointer: own, projectDir: dir };
  const enclosing = findEnclosingProject(dir);
  if (enclosing === null) return null;
  try {
    const pointer = readProjectPointer(enclosing);
    return pointer ? { pointer, projectDir: enclosing } : null;
  } catch {
    return null;
  }
}

/**
 * Project-scoped logout (ADR-0005): removes ONLY the credential for the
 * current project's linked apiUrl. Other projects' entries in the shared
 * store are untouched. The repo pointer stays by default — and a pointer
 * without a credential is the state every task command REFUSES (NOT_CONNECTED,
 * never silent local), so the message says so instead of claiming local mode;
 * pass `--unlink` to remove the pointer too and really work locally.
 */
export async function logout(
  projectDir?: string,
  opts?: { unlink?: boolean },
): Promise<void> {
  const dir = resolve(projectDir ?? ".");
  const linked = resolveLinkedProject(dir);
  if (!linked) {
    console.log(
      chalk.yellow("  This project is not linked to a board — nothing to log out."),
    );
    console.log(
      chalk.dim("  Run `vibeflow login` in this project to link it."),
    );
    return;
  }
  const { pointer, projectDir: pointerDir } = linked;
  await deleteCredential(pointer.apiUrl);
  if (opts?.unlink === true) {
    deleteProjectPointer(pointerDir);
    console.log(chalk.green("  Logged out. Now operating in local mode."));
    if (pointerDir !== dir) {
      console.log(
        chalk.dim(`  Removed the board pointer from ${pointerDir}.`),
      );
    }
    return;
  }
  // The pointer remains, so this project now names a board it cannot
  // authenticate to: task commands refuse instead of silently writing
  // locally. Saying "now operating in local mode" here was the same lie as
  // the silent online write (ticket 73cb9048).
  console.log(chalk.green("  Logged out — the credential is gone."));
  console.log(
    chalk.yellow(
      `  This project is still linked to board ${pointer.id}, so task commands will refuse until you re-link.`,
    ),
  );
  if (pointerDir !== dir) {
    console.log(
      chalk.dim(
        `  The board pointer lives in ${pointerDir} — run \`vibeflow login\` there or \`vibeflow auth logout --unlink\` to work locally.`,
      ),
    );
    return;
  }
  console.log(
    chalk.dim(
      "  Run `vibeflow login` in this project to link it again, or `vibeflow auth logout --unlink` to work locally.",
    ),
  );
}
