/**
 * `/api/v0` local read alias (Phase 1).
 *
 * A THIN delegating mount over the existing handlers — one handler per
 * resource, never a second implementation (plan §6.4 #1). Each v0 read
 * route gates on its contract scope and then rewrites `req.url` to the
 * legacy path and calls `next()`, so the ONE existing handler serves the
 * response. This module therefore:
 * - never parses a request body,
 * - never reaches the task store (no `core/*` import — asserted by the
 *   drift guard),
 * - never reads an Authorization header (localhost trust is the model;
 *   inventing local auth is out of scope — the drift guard's
 *   bearer-allowlist is unchanged).
 *
 * Notification writes ride the same alias since phase 3 (ticket 0045949e);
 * any other method+path under `/api/v0/*` still gets a JSON 404, so the
 * alias adds no capability the legacy surface does not already serve. Task
 * writes land in their own phase.
 *
 * Rollback is removing the `registerV0ReadAlias` call in server.ts — the
 * legacy routes are byte-for-byte untouched.
 */

import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import {
  apiError,
  V0_OPERATIONS,
  isScopeName,
  parseScopeHeaderValue,
  requireScope,
  resolveLocalPrincipal,
  ScopeDeniedError,
  ScopeHeaderError,
  type Principal,
  type ScopeName,
} from "@vibeflow-tools/api-core";

/**
 * Registry op ids mounted as local reads in P1. Exactly the manifest's
 * `runnable: local-read` set — every one has a local HTTP handler today.
 */
export const V0_READ_IDS = [
  "list-tasks",
  "get-task",
  "list-comments",
  "list-files",
  "get-file",
  "get-project",
  "get-me",
  "get-settings",
  "get-changelog",
  "list-notifications",
  "list-subscribers",
  // Agent registry (ADR-0008): a read of the board's agents. Mounted below from
  // handlers built in agents-api.ts — the v0 TABLE still lives only here.
  "list-agents",
] as const;

/**
 * v0 WRITE ids mounted as thin delegating aliases (phase 3, ticket
 * 0045949e): the same rewrite-to-legacy machinery as reads — no body
 * parsing, no store access, no second implementation. Notification writes
 * only; task writes stay unmounted until their phase.
 */
export const V0_WRITE_IDS = [
  "register-subscriber",
  "remove-subscriber",
  "send-notification-message",
  // Agent registry writes. `update-agent` covers the PROMOTION swap; the
  // contract records that in its notes so the single-write rule is discoverable.
  "create-agent",
  "update-agent",
  "delete-agent",
] as const;

export interface V0ReadBinding {
  id: string;
  method: string;
  /** Registry v0 path template, e.g. "/api/v0/tasks/{id}". */
  v0Path: string;
  /** Express route path, e.g. "/api/v0/tasks/:id". */
  v0ExpressPath: string;
  /** Contract scope (null = public read). */
  scope: ScopeName | null;
}

/** `/api/v0/tasks/{id}` → `/api/v0/tasks/:id`. */
export function v0TemplateToExpress(template: string): string {
  return template.replace(/\{(\w+)\}/g, ":$1");
}

/**
 * Bindings for the given ids, derived from the generated registry (single
 * source) — a registry op the contract does not know cannot be mounted,
 * and a mounted op carries the contract's own scope. `expectGet` pins the
 * read/write split: a read id that resolves to a write (or the reverse)
 * is a contract bug, thrown at mount time.
 */
function deriveBindings(ids: readonly string[], expectGet: boolean): V0ReadBinding[] {
  const wanted = new Set<string>(ids);
  const kind = expectGet ? "read" : "write";
  return V0_OPERATIONS.filter((op) => wanted.has(op.id)).map((op) => {
    if (expectGet && op.method !== "GET") {
      throw new Error(`v0 ${kind} alias: ${op.id} is not a GET (${op.method})`);
    }
    if (!expectGet && op.method === "GET") {
      throw new Error(`v0 ${kind} alias: ${op.id} is a GET, not a write`);
    }
    let scope: ScopeName | null = null;
    if (op.scope !== null) {
      if (!isScopeName(op.scope)) {
        throw new Error(
          `v0 ${kind} alias: ${op.id} has a non-gateable scope ${JSON.stringify(op.scope)}`,
        );
      }
      scope = op.scope;
    }
    return {
      id: op.id,
      method: op.method,
      v0Path: op.v0Path,
      v0ExpressPath: v0TemplateToExpress(op.v0Path),
      scope,
    };
  });
}

export function getV0ReadBindings(): V0ReadBinding[] {
  return deriveBindings(V0_READ_IDS, true);
}

export function getV0WriteBindings(): V0ReadBinding[] {
  return deriveBindings(V0_WRITE_IDS, false);
}

/**
 * Map a v0 request path to the legacy path served by the ONE existing
 * handler. Operates on the raw (still-encoded) path so filenames and ids
 * round-trip byte-exact. The only shape rename is /api/v0/me → /api/user;
 * everything else is the prefix swap.
 */
export function toLegacyPath(v0Path: string): string {
  const prefix = "/api/v0";
  const rest = v0Path.startsWith(prefix) ? v0Path.slice(prefix.length) : v0Path;
  if (rest === "/me") return "/api/user";
  return `/api${rest}`;
}

export interface V0AliasOptions {
  /**
   * Principal resolver seam. Production default is the trusted local
   * principal (no token surface). Tests inject a scoped-down principal to
   * prove the scope gate denies — never a new HTTP auth mechanism.
   */
  resolvePrincipal?: (req: Request) => Principal;
}

/** JSON 404 for v0 paths with no P1 read binding (writes land in Phase 3). */
function v0NotFound(_req: Request, res: Response): void {
  const refusal = apiError(404, "NOT_FOUND", "Not found");
  res.status(refusal.status).json(refusal.body);
}

/**
 * One delegating handler per resource. Gates on the binding's contract
 * scope, then rewrites to the legacy path and continues down the stack to
 * the ONE existing handler — no body parsing, no store access here.
 */
function makeAliasHandler(
  binding: V0ReadBinding,
  resolve: (req: Request) => Principal,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req: Request, res: Response, next: NextFunction) => {
    // Scope header is cloud addressing (§3.3). Locally there is one
    // implicit project, so the value is validated (400 on malformed)
    // and otherwise discarded — never routed on.
    try {
      parseScopeHeaderValue(
        req.headers["x-vibeflow-scope"] as string | undefined,
      );
    } catch (err) {
      if (err instanceof ScopeHeaderError) {
        const refusal = apiError(err.status, err.code, err.message);
        res.status(refusal.status).json(refusal.body);
        return;
      }
      throw err;
    }
    try {
      requireScope(resolve(req), binding.scope);
    } catch (err) {
      if (err instanceof ScopeDeniedError) {
        const refusal = apiError(err.status, err.code, "Forbidden");
        res.status(refusal.status).json(refusal.body);
        return;
      }
      throw err;
    }
    // Delegate to the ONE existing handler: rewrite to the legacy path
    // (query string preserved) and continue down the stack.
    const q = req.url.indexOf("?");
    const rawPath = q === -1 ? req.url : req.url.slice(0, q);
    const query = q === -1 ? "" : req.url.slice(q);
    req.url = toLegacyPath(rawPath) + query;
    next();
  };
}

/**
 * Mount the read alias. Must be called BEFORE the legacy task/meta
 * registrations so the rewritten URL still reaches their layers via next().
 *
 * ADR-0001: /api/v0/project and /api/v0/changelog are CLI-local-only —
 * thin aliases over the legacy local handlers, never a remote surface.
 *
 * Routes are explicit string literals (not a registration loop) so the
 * drift guard's static scanner sees every handler: the guard asserts each
 * scanned /api/v0 handler matches exactly one registry op and each mounted
 * read op has exactly one handler.
 */
/**
 * The agent handlers as a STRUCTURE, not an import: this module delegates and
 * must reach no sibling (drift-guard #2) — so the shape is declared inline and
 * `server/agents-api.ts` is expected to satisfy it.
 */
export interface AgentRouteHandlers {
  getAgents: RequestHandler;
  postAgents: RequestHandler;
  patchAgent: RequestHandler;
  deleteAgent: RequestHandler;
}

export interface V0AliasOptionsWithAgents extends V0AliasOptions {
  /**
   * Agent registry handlers, built in `server/agents-api.ts` and mounted HERE so
   * every `/api/v0/*` path lives in one table (drift-guards #2). Registered
   * before the not-found mount below, which would otherwise swallow them — a
   * real bug found by hand, not a hypothetical.
   */
  agents?: AgentRouteHandlers;
}

export function registerV0ReadAlias(
  app: Express,
  options?: V0AliasOptionsWithAgents,
): void {
  const resolve = options?.resolvePrincipal ?? (() => resolveLocalPrincipal());
  const byId = new Map(
    [...getV0ReadBindings(), ...getV0WriteBindings()].map((b) => [b.id, b]),
  );
  const handler = (id: string): ReturnType<typeof makeAliasHandler> => {
    const binding = byId.get(id);
    if (!binding) throw new Error(`v0 alias: unknown binding ${id}`);
    return makeAliasHandler(binding, resolve);
  };
  app.get("/api/v0/tasks", handler("list-tasks"));
  app.get("/api/v0/tasks/:id", handler("get-task"));
  app.get("/api/v0/tasks/:id/comments", handler("list-comments"));
  app.get("/api/v0/tasks/:id/files", handler("list-files"));
  app.get("/api/v0/tasks/:id/files/:fileId", handler("get-file"));
  app.get("/api/v0/project", handler("get-project"));
  app.get("/api/v0/me", handler("get-me"));
  app.get("/api/v0/settings", handler("get-settings"));
  app.get("/api/v0/changelog", handler("get-changelog"));
  // Phase 3, ticket 0045949e: notification reads AND writes ride the same
  // delegating alias — scope-gate, rewrite to the ONE legacy handler,
  // next(). Bodies were already parsed by the json middleware before this
  // layer, so the legacy handler reads them untouched; nothing here
  // interprets a request.
  app.get("/api/v0/notifications", handler("list-notifications"));
  app.get("/api/v0/notifications/subscribers", handler("list-subscribers"));
  app.post("/api/v0/notifications/subscribers", handler("register-subscriber"));
  app.delete("/api/v0/notifications/subscribers/:id", handler("remove-subscriber"));
  app.post("/api/v0/notifications/message", handler("send-notification-message"));
  // Agent registry (ADR-0008): the local surface is ALSO v0, so the shared Team
  // panel and the header chip call `/api/v0/agents` on both boards. Local-only
  // today (a local file), which is a limitation of the hosted-half ticket, not
  // of this path.
  if (options?.agents) {
    app.get("/api/v0/agents", options.agents.getAgents);
    app.post("/api/v0/agents", options.agents.postAgents);
    app.patch("/api/v0/agents/:agentId", options.agents.patchAgent);
    app.delete("/api/v0/agents/:agentId", options.agents.deleteAgent);
  }
  // Anything else under /api/v0/* is not mounted yet (task writes: their phase).
  app.use("/api/v0", v0NotFound);
}
