/**
 * WHERE "IS THIS AGENT LIVE RIGHT NOW?" COMES FROM (ticket ys2l3vqv).
 *
 * Liveness is a SOCKET, not a row (registry.ts rule 3): the roster route and the
 * Team panel compute `live` per read from `activeAgentSockets`, and that map is
 * assigned inside `createStreamSockets` — i.e. only in the process that runs the
 * board. Every other process (a `vibeflow agents …` invocation, a script, an MCP
 * tool call) has no store at all.
 *
 * That was a REAL BUG, not a cosmetic one: `agents remove` computed the live set
 * with `getStreamStore()?.listAgents() ?? []`, which in a CLI process is always
 * empty, so the "stop it first" refusal could never fire and an actively
 * streaming agent was deleted without a word while its harness kept streaming
 * against a row that no longer existed (the hosted surface answers
 * `409 AGENT_STREAMING` for the same act). See the module docstring rule below.
 *
 * THE RULE THIS MODULE EXISTS TO ENFORCE: **"I cannot tell" is never "not
 * streaming".** A caller that does not know whether an agent is live must say so
 * and let the human decide; it must never fold "unknown" into "nobody is live",
 * because that fold is exactly what silently authorises the destructive act.
 *
 * So presence has exactly two sources, in this order:
 *  1. **This process is the board** → the socket store, first-hand.
 *  2. **Somebody else is the board** → `GET /api/v0/agents` on the SERVED port
 *     (the same route, the same `live` computation, localhost trust — no second
 *     notion of live is invented here). A board that does not answer leaves
 *     presence UNKNOWN, which is a first-class answer a caller must handle.
 *
 * The board's origin is `config.json`'s `port`, the port `serve` PUBLISHES when
 * it binds (ticket xy58j31z) — so a board started with `-p <port>` is found with
 * no flag, and a port nobody serves just fails the connect (the same rule
 * `notifications-fetch.ts` and `steer.ts` use: one way to find the board).
 */
import { readConfig } from "../config.js";
import {
  getInProcessAgentStatuses,
  getStreamStore,
  isAgentSocketLive,
} from "../../server/stream-socket.js";
import {
  STREAM_AGENT_STATUSES,
  type StreamAgentStatus,
} from "@vibeflow-tools/shared";

/**
 * How long a caller waits for the board to answer presence. Deliberately short:
 * the user is waiting on a refusal, and a loopback board answers in
 * milliseconds. This is a bound on a hang, not a budget for the board.
 */
const PRESENCE_TIMEOUT_MS = 1500;
/** The local roster path presence is read from — the same route the UI calls. */
export const PRESENCE_LOCAL_PATH = "/api/v0/agents";

/**
 * Live agent names from THIS process's socket store, or `null` when this process
 * is not the board (no store was ever created here).
 *
 * `null` is NOT an empty set: "I am not the board" and "the board has nobody
 * streaming" are different facts, and conflating them is the bug this file
 * documents. Every caller must decide what `null` means for it.
 */
export function inProcessLiveAgentNames(): Set<string> | null {
  const store = getStreamStore();
  if (!store) return null;
  return new Set(
    store
      .listAgents()
      .filter((agent) => isAgentSocketLive(agent.agentId))
      .map((agent) => agent.agent),
  );
}

/** A presence answer: who is live, or an honest "I could not find out". */
export type LivePresence =
  | {
      ok: true;
      live: Set<string>;
      /** The board's working/available/unavailable status per agent name. */
      statuses: Map<string, StreamAgentStatus>;
      /** `socket-store` = this process is the board; `board` = we asked it. */
      source: "socket-store" | "board";
    }
  | {
      ok: false;
      code: "AGENT_PRESENCE_UNKNOWN";
      /** The board origin that was asked — a refusal must name what it checked. */
      origin: string;
      message: string;
      suggestion: string;
    };

/** Injected transport/timeout, so a test drives the wire without a server. */
export interface PresencePorts {
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

/** The local board's origin — one rule, shared with the notification and steer calls. */
export function boardOrigin(projectDir: string): string {
  return `http://localhost:${readConfig(projectDir).port}`;
}

function isStatus(value: unknown): value is StreamAgentStatus {
  return typeof value === "string" && (STREAM_AGENT_STATUSES as readonly string[]).includes(value);
}

/** `{ agents: [{ name, live, status? }] }` → live names + statuses. */
function liveNamesFromRoster(
  body: unknown,
): { live: Set<string>; statuses: Map<string, StreamAgentStatus> } | undefined {
  const agents = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) return undefined;
  const live = new Set<string>();
  const statuses = new Map<string, StreamAgentStatus>();
  for (const entry of agents) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const row = entry as { name?: unknown; live?: unknown; status?: unknown };
    if (typeof row.name !== "string" || typeof row.live !== "boolean") {
      return undefined;
    }
    const status: StreamAgentStatus = isStatus(row.status)
      ? row.status
      : row.live
        ? "available"
        : "unavailable";
    statuses.set(row.name, status);
    if (status !== "unavailable") live.add(row.name);
  }
  return { live, statuses };
}

/**
 * Who is live on this project's board — first-hand when we ARE the board, by
 * asking it otherwise, and an explicit UNKNOWN when nobody answers.
 *
 * A non-2xx answer, an unparseable body and a refused connection are ALL
 * UNKNOWN: a board that could not be read has not said "nobody is streaming",
 * and treating it as if it had is the silent default that started this ticket.
 */
export async function resolveLivePresence(
  projectDir: string,
  ports: PresencePorts = {},
): Promise<LivePresence> {
  const inProcess = inProcessLiveAgentNames();
  if (inProcess !== null) {
    const statuses = getInProcessAgentStatuses() ?? new Map<string, StreamAgentStatus>();
    return { ok: true, live: inProcess, statuses, source: "socket-store" };
  }

  const origin = boardOrigin(projectDir);
  const url = `${origin}${PRESENCE_LOCAL_PATH}`;
  const init: RequestInit = {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(ports.timeoutMs ?? PRESENCE_TIMEOUT_MS),
  };

  const unknown = (why: string): LivePresence => ({
    ok: false,
    code: "AGENT_PRESENCE_UNKNOWN",
    origin,
    message: `Could not ask the local board at ${origin} whether anything is streaming (${why}).`,
    suggestion:
      "Start the board (`vibeflow serve`) and re-run, or pass --force to remove WITHOUT a liveness check — that can delete an agent that is streaming right now.",
  });

  let res: Response;
  try {
    res =
      ports.fetchImpl !== undefined
        ? await ports.fetchImpl(url, init)
        : // pi-lens-ignore: ts-ssrf — loopback origin from the project's own config
          await fetch(url, init);
  } catch (err) {
    return unknown(
      `no board answered — ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!res.ok) {
    return unknown(`it answered HTTP ${res.status}`);
  }
  const body: unknown = await res.json().catch(() => undefined);
  const parsed = liveNamesFromRoster(body);
  if (parsed === undefined) {
    // A 200 whose body is not a roster is a DIFFERENT build / a proxy, not an
    // empty board: the shape is the contract, so a missing `live` is unknown.
    return unknown(`it answered ${PRESENCE_LOCAL_PATH} with a body that is not a roster`);
  }
  return { ok: true, live: parsed.live, statuses: parsed.statuses, source: "board" };
}
