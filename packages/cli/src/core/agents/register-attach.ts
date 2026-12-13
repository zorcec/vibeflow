/**
 * THE ATTACH REGISTERS THE AGENT — both surfaces, ONE rule
 * (ticket x03nmltjryq2sl5jlntv8mei).
 *
 * WHAT THIS REPLACES: registration was a separate act from attaching, so an
 * operator had to add the agent in the Team panel (or run `agents add`) before
 * `agents run` / `agents chat` could present it. That is the manual step the owner
 * hit first, and there is no reason for it: an authenticated attach knows the
 * name, the harness and the version, which is everything a row holds.
 *
 * WHAT IT DOES: ask the board whether it knows the name, hand that to the SHARED
 * decision (`attachRegistration` in `@vibeflow-tools/shared/agent-registry`), and
 * apply the decision to the surface that answers:
 *
 *   local  `.vibeflow/agents.json`  (`addAgent` / `updateAgent`)
 *   hosted `POST /api/v0/agents` · `PATCH /api/v0/agents/:id`
 *
 * NOTHING ABOUT THE DECISION LIVES HERE — not the default role, not the wake
 * default, not the wording of the one line. This module is the transport half;
 * `attachRegistration` is the rule. That split is what keeps the two surfaces from
 * answering the same attach differently, which they have done before (a locally
 * added worker was woken, a hosted one was muted — ticket d4ma9souslh44k6c7dy6wqh8).
 *
 * THE TWO FAILURES THAT ARE NOT THE SAME THING:
 *  - **The row does not exist and could not be created.** The attach FAILS, with
 *    the board's own code and hint (rule 8). Attaching anyway would put a live
 *    agent on a board that does not list it — the exact lie this ticket removes.
 *  - **The row exists and only the harness refresh failed** (a read-only token, a
 *    board that answered 403). The attach PROCEEDS: the row is the identity and
 *    the presence is the socket, while a stale version is cosmetic drift. Losing
 *    the refresh is reported on the log channel, never silently.
 */
import {
  AGENT_ERROR_CODES,
  attachRegistration,
  agentNameKey,
  type AgentErrorCode,
  type AgentHarness,
  type AgentRole,
  type AttachRegistration,
} from "@vibeflow-tools/shared";
import { AgentRegistryError, addAgent, findAgentByName, updateAgent } from "./registry.js";
import { agentRefusalHint } from "./refusal-hint.js";
import { createSaasAgent, fetchSaasAgents, updateSaasAgent } from "../../saas/client.js";

/**
 * The codes this module can answer with: the board's own registry vocabulary
 * plus the two facts it can learn on its own.
 *
 * `AGENT_REGISTRY_UNREADABLE` — the local file exists and cannot be read. Never
 * "no agents": a reader that cannot tell those apart will overwrite a registry
 * and delete agents a human created.
 * `AGENT_REGISTER_FAILED` — the hosted board did not answer the registration
 * (unreachable, a dead token, a refusal this build does not know). NOT flattened
 * into the shared codes: none of them happened.
 */
export type RegisterAttachRefusalCode =
  | AgentErrorCode
  | "AGENT_REGISTRY_UNREADABLE"
  | "AGENT_REGISTER_FAILED";

export interface RegisterAttachRefusal {
  ok: false;
  code: RegisterAttachRefusalCode;
  message: string;
  suggestion: string;
}

export interface RegisterAttachSuccess {
  ok: true;
  /** The shared decision, after it was applied to the surface. */
  registration: AttachRegistration;
}

export type RegisterAttachResult = RegisterAttachSuccess | RegisterAttachRefusal;

export interface RegisterAttachOptions {
  projectDir: string;
  /** Which board answers: this checkout's file, or the linked hosted board. */
  target: "local" | "online";
  /** The name the operator attached as (`--name`, or an explicit `VIBEFLOW_ACTOR`). */
  name: string;
  /** The harness this process reports. Defaults to `pi` — the harness a human is in. */
  harness?: AgentHarness | undefined;
  /** The version the attach measured, or `null` when it could not ask. */
  harnessVersion?: string | null | undefined;
  /**
   * An explicitly requested role (`--role orchestrator`). Absent ⇒ the shared rule
   * creates a `worker`; never inferred, never defaulted up.
   */
  role?: AgentRole | undefined;
  /** Diagnostics channel (stderr on the CLI). Never the protocol, never the line. */
  log?: ((line: string) => void) | undefined;
}

/** Seams, so a test never needs a board, a network or the real filesystem. */
export interface RegisterAttachDeps {
  local: {
    find: (projectDir: string, name: string) => {
      id: string;
      name: string;
      role: AgentRole;
      harness: string;
      harnessVersion: string | null;
    } | null;
    add: (
      projectDir: string,
      input: {
        name: string;
        role?: AgentRole;
        harness?: AgentHarness;
        harnessVersion?: string | null;
        notify?: boolean;
      },
    ) => { id: string; name: string; role: AgentRole; harnessVersion: string | null };
    update: (
      projectDir: string,
      id: string,
      patch: { harness?: AgentHarness; harnessVersion?: string | null },
    ) => unknown;
  };
  hosted: {
    list: (projectDir: string) => Promise<{
      ok: boolean;
      rows?: Array<{
        id: string;
        name: string;
        role: AgentRole;
        harness: string;
        harnessVersion: string | null;
      }>;
    }>;
    create: (
      projectDir: string,
      input: {
        name: string;
        role?: AgentRole;
        harness?: AgentHarness;
        harnessVersion?: string | null;
        notify?: boolean;
      },
    ) => Promise<{
      ok: boolean;
      row?: { id: string; name: string; role: AgentRole };
      code?: string | undefined;
      message?: string | undefined;
    }>;
    update: (
      projectDir: string,
      id: string,
      patch: { harness?: AgentHarness; harnessVersion?: string | null },
    ) => Promise<{ ok: boolean; code?: string | undefined; message?: string | undefined }>;
  };
}

/**
 * The real writers. Typed loosely on purpose: the shapes above are the seam a
 * test drives, and narrowing them to the registry's every field would make the
 * seam a copy of the module it stands in for.
 */
const defaultDeps: RegisterAttachDeps = {
  local: {
    find: (projectDir, name) => findAgentByName(projectDir, name),
    add: (projectDir, input) => addAgent(projectDir, input),
    update: (projectDir, id, patch) => updateAgent(projectDir, id, patch),
  },
  hosted: {
    list: async (projectDir) => {
      const result = await fetchSaasAgents(projectDir);
      return result.ok
        ? { ok: true, rows: result.data.agents }
        : { ok: false };
    },
    create: async (projectDir, input) => {
      const result = await createSaasAgent(projectDir, input);
      return result.ok
        ? { ok: true, row: result.data }
        : {
            ok: false,
            code: result.error.serverCode ?? result.error.code,
            message: result.error.message,
          };
    },
    update: async (projectDir, id, patch) => {
      const result = await updateSaasAgent(projectDir, id, patch);
      return result.ok
        ? { ok: true }
        : {
            ok: false,
            code: result.error.serverCode ?? result.error.code,
            message: result.error.message,
          };
    },
  },
};

/** Is this string a code the registry vocabulary owns? */
function isAgentErrorCode(code: string | undefined): code is AgentErrorCode {
  return code !== undefined && (AGENT_ERROR_CODES as readonly string[]).includes(code);
}

/**
 * WHICH ATTACHES REGISTER A ROW — a NAME does, a session ALIAS does not.
 *
 * `resolveAgentIdentity()` answers two different things with one field: a name a
 * human chose (`VIBEFLOW_ACTOR=ada`, source `env`) and a per-process alias
 * derived from the process tree (`pi-1479`, source `pi-session`).
 *
 *  - A NAME is an identity: `agents chat`, `agents run --name ada` and any other
 *    attach present it on the socket and the board must list it, because
 *    `delegate_task`, chat and the header chip resolve agents BY NAME. That is
 *    the manual step this ticket removes.
 *  - An ALIAS names THIS PROCESS. It dies with the session, the next one is
 *    `pi-1500`, and a row for it is a row per session that nobody can chat to
 *    again — litter on the Team panel, and a registry that grows for ever.
 *
 * So the derived alias still ATTACHES (presence is a socket, and the Watching row
 * is how a human steers it) and registers NOTHING. `agents run` is different by
 * design: `--name` is a human naming an agent, so it always registers.
 */
export function attachRegistrationName(
  identity: { id?: string | undefined; source: string } | null | undefined,
): string | null {
  if (identity === null || identity === undefined) return null;
  if (identity.source !== "env") return null;
  const name = identity.id?.trim() ?? "";
  return name === "" ? null : name;
}

/**
 * A refusal built from a board's code when the board named one, and from
 * {@link RegisterAttachRefusalCode} otherwise. The HINT always comes from the one
 * map, so a refusal cannot explain itself with another refusal's sentence
 * (ticket c7ajkzjswqkt3j0oxbc0ju6z).
 */
function refusal(
  code: RegisterAttachRefusalCode,
  message: string,
  suggestion = agentRefusalHint(code),
): RegisterAttachRefusal {
  return { ok: false, code, message, suggestion };
}

/**
 * Register (or present) `name` on the LOCAL board — `.vibeflow/agents.json`.
 *
 * The registry's own refusals travel UNCHANGED (`AGENT_NAME_INVALID`,
 * `ORCHESTRATOR_EXISTS`, …): this module answers with the code of the act, not a
 * code it invented for it. A corrupt file is `AGENT_REGISTRY_UNREADABLE`, and the
 * attach does not go on — the same rule that keeps the file from being replaced.
 */
export function registerAttachLocal(
  options: RegisterAttachOptions,
  deps: RegisterAttachDeps = defaultDeps,
): RegisterAttachResult {
  const harness = options.harness ?? "pi";
  const harnessVersion = options.harnessVersion ?? null;
  const name = options.name.trim();
  let existing: ReturnType<RegisterAttachDeps["local"]["find"]>;
  try {
    // `?? null` and not just the return: a seam that answers `undefined` means
    // "no row", and treating it as a row would read fields off nothing.
    existing = deps.local.find(options.projectDir, name) ?? null;
  } catch (err) {
    return refusal(
      "AGENT_REGISTRY_UNREADABLE",
      err instanceof Error ? err.message : String(err),
      "Fix or remove the file — the registry is never silently replaced, because that would delete agents a human created.",
    );
  }
  const decision = attachRegistration({
    name: existing?.name ?? name,
    existing,
    harness,
    harnessVersion,
    ...(options.role !== undefined ? { role: options.role } : {}),
  });

  try {
    if (existing === null) {
      // The shared decision supplies role AND the wake default: this writer does
      // not get an opinion, which is the drift this ticket closes.
      const row = deps.local.add(options.projectDir, {
        name,
        role: decision.role,
        harness: decision.harness,
        harnessVersion: decision.harnessVersion,
        ...(decision.notify === null ? {} : { notify: decision.notify }),
      });
      return {
        ok: true,
        registration: { ...decision, name: row.name, role: row.role },
      };
    }
    if (decision.refreshHarness) {
      deps.local.update(options.projectDir, existing.id, {
        harness: decision.harness,
        harnessVersion: decision.harnessVersion,
      });
    }
    return { ok: true, registration: decision };
  } catch (err) {
    if (err instanceof AgentRegistryError) {
      // The board's code, verbatim: `AGENT_ORCHESTRATOR_EXISTS` on a board that
      // already has a front door, `AGENT_NAME_TAKEN` when a race won, and
      // `AGENT_NAME_INVALID` for a name that cannot be used at all.
      return refusal(err.code, err.message);
    }
    return refusal(
      "AGENT_REGISTRY_UNREADABLE",
      err instanceof Error ? err.message : String(err),
      "Fix or remove the file — the registry is never silently replaced, because that would delete agents a human created.",
    );
  }
}

/**
 * Register (or present) `name` on the HOSTED board — `POST /api/v0/agents`.
 *
 * THE FIRST WRITE THE CLI MAKES TO THAT ROUTE, and the reason is the ticket: a
 * hosted attach had no way to make its row appear, so the Team panel was the only
 * door. The PAT is the one the attach already carries, so this is the same human
 * and the same board.
 *
 * A `AGENT_NAME_TAKEN` on the create is READ AS "the row appeared between our list
 * and our write" (two machines claiming a new name at once), not as a failure:
 * re-reading the board is the correct next step, and the socket's
 * `AGENT_ALREADY_LIVE` is then the refusal that names what actually happened
 * (rule 7 — auto-registration must not become a way around one live name).
 */
export async function registerAttachOnline(
  options: RegisterAttachOptions,
  deps: RegisterAttachDeps = defaultDeps,
): Promise<RegisterAttachResult> {
  const harness = options.harness ?? "pi";
  const harnessVersion = options.harnessVersion ?? null;
  const name = options.name.trim();
  const key = agentNameKey(name);

  const listed = await deps.hosted.list(options.projectDir);
  if (!listed.ok) {
    return refusal(
      "AGENT_REGISTER_FAILED",
      "The board could not be read, so this agent could not be registered on it.",
      "Is the board running and this project logged in? `vibeflow agents list` reads the same roster this attach needed.",
    );
  }
  const findExisting = (
    rows: NonNullable<typeof listed.rows>,
  ): (typeof rows)[number] | null =>
    rows.find((row) => agentNameKey(row.name) === key) ?? null;

  let existing = findExisting(listed.rows ?? []);
  let decision = attachRegistration({
    name: existing?.name ?? name,
    existing,
    harness,
    harnessVersion,
    ...(options.role !== undefined ? { role: options.role } : {}),
  });

  if (decision.action === "registered") {
    const created = await deps.hosted.create(options.projectDir, {
      name,
      role: decision.role,
      harness,
      harnessVersion,
      ...(decision.notify === null ? {} : { notify: decision.notify }),
    });
    if (!created.ok) {
      if (created.code === "AGENT_NAME_TAKEN") {
        // A racing attach created it: read the board again and present THAT row.
        const again = await deps.hosted.list(options.projectDir);
        existing = again.ok ? findExisting(again.rows ?? []) : null;
        if (existing !== null) {
          decision = attachRegistration({
            name: existing.name,
            existing,
            harness,
            harnessVersion,
            ...(options.role !== undefined ? { role: options.role } : {}),
          });
        } else {
          return refusal(
            "AGENT_REGISTER_FAILED",
            "The board said this name is taken, then did not list it — the registry changed under this attach.",
            "Run `vibeflow agents list` to see what the board holds now, then attach again.",
          );
        }
      } else if (isAgentErrorCode(created.code)) {
        // RULE 8: the board refused the row, so there is no row and there is no
        // attach. Passing through the board's code and the one hint map is what
        // makes this the same refusal the Team panel and `agents add` show.
        return refusal(created.code, created.message ?? "The board refused the registration.");
      } else {
        return refusal(
          "AGENT_REGISTER_FAILED",
          created.message ?? "The board did not answer the registration.",
          "Is the board running and this project logged in? `vibeflow agents list` reads the same roster this attach needed.",
        );
      }
    } else {
      return {
        ok: true,
        registration: {
          ...decision,
          name: created.row?.name ?? decision.name,
          role: created.row?.role ?? decision.role,
        },
      };
    }
  }

  if (decision.refreshHarness && existing !== null) {
    const refreshed = await deps.hosted.update(options.projectDir, existing.id, {
      harness: decision.harness,
      harnessVersion: decision.harnessVersion,
    });
    if (!refreshed.ok) {
      // COSMETIC DRIFT, NOT AN ATTACH BLOCKER: the row exists, and presence is a
      // socket. A read-only token must still be able to attach to an agent the
      // board already knows; it just cannot report the version it measured.
      options.log?.(
        `could not refresh the harness on "${existing.name}" (${refreshed.code ?? "no code"}): ` +
          `${refreshed.message ?? "the board refused the write"} — attaching anyway`,
      );
      return {
        ok: true,
        registration: { ...decision, harnessVersion: existing.harnessVersion, refreshHarness: false },
      };
    }
  }
  return { ok: true, registration: decision };
}

/** Register/present the agent on whichever board the attach is talking to. */
export async function registerAttach(
  options: RegisterAttachOptions,
  deps: RegisterAttachDeps = defaultDeps,
): Promise<RegisterAttachResult> {
  return options.target === "online"
    ? registerAttachOnline(options, deps)
    : registerAttachLocal(options, deps);
}
