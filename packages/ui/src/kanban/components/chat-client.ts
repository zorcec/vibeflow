import type { WatchingSubscriber } from "./subscriber-types";

/**
 * The shared chat client (deep review #2, S1): the FOUR facts the drawer's
 * composer and the card's send button used to each implement for themselves
 * — the roster read, the roster refusal, the refusal wording, the POST.
 *
 * Deliberately NOT a mega-component and NOT a `useChat()` hook: each surface
 * keeps its OWN state machine (the drawer: cooldown, system lines, stream
 * poke; the button: sending, close-on-success) and shares only parsing and
 * transport. Two parsers stay two parsers on purpose — see
 * {@link parseSubscriberRows} vs {@link parseRosterRefusal}.
 */

/** The subscribers route's rows, as both chat surfaces read them. */
type RosterRow = { subscriberId: string; agent: string };

/** A refusal envelope's fields, before any of them is narrowed. */
interface RefusalEnvelope {
  code?: unknown;
  error?: unknown;
  retryAfterMs?: unknown;
  roster?: unknown;
  details?: { roster?: unknown; retryAfterMs?: unknown };
}

/** The one transport failure wording — same line on both surfaces. */
const SEND_FAILED = "couldn't send — the message route did not answer";

/**
 * The STRICT roster parse, lifted verbatim from the Watching badge's
 * `subscriberFrom`/`activityFrom`/`statusFrom`: a row must carry
 * `subscriberId`, `user`, `agent`, `registeredAt` and `lastSeenAt` — anything
 * else is not a follower row and is dropped (a row with no `subscriberId` is
 * never a send target). One parser, so the badge, the drawer and the button
 * can never disagree about who is live.
 */
export function parseSubscriberRows(raw: unknown): WatchingSubscriber[] {
  if (!Array.isArray(raw)) return [];
  const rows: WatchingSubscriber[] = [];
  for (const entry of raw) {
    const row = subscriberFrom(entry);
    if (row !== null) rows.push(row);
  }
  return rows;
}

function activityFrom(raw: unknown): WatchingSubscriber["activity"] {
  if (typeof raw !== "object" || raw === null) return undefined;
  const a = raw as Record<string, unknown>;
  if (typeof a.at !== "number" || !Number.isFinite(a.at)) return undefined;
  return {
    ...(typeof a.taskId === "string" && a.taskId !== ""
      ? { taskId: a.taskId }
      : {}),
    ...(typeof a.type === "string" && a.type !== "" ? { type: a.type } : {}),
    at: a.at,
  };
}

/** "Absent stays absent" — a follower that never sent one gets NO line. */
function statusFrom(raw: unknown): WatchingSubscriber["status"] {
  if (typeof raw !== "object" || raw === null) return undefined;
  const s = raw as Record<string, unknown>;
  if (typeof s.text !== "string" || s.text === "") return undefined;
  if (typeof s.at !== "number" || !Number.isFinite(s.at)) return undefined;
  return { text: s.text, at: s.at };
}

function subscriberFrom(raw: unknown): WatchingSubscriber | null {
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (
    typeof s.subscriberId !== "string" ||
    s.subscriberId === "" ||
    typeof s.user !== "string" ||
    typeof s.agent !== "string" ||
    typeof s.registeredAt !== "number" ||
    typeof s.lastSeenAt !== "number"
  ) {
    return null;
  }
  const activity = activityFrom(s.activity);
  const status = statusFrom(s.status);
  return {
    subscriberId: s.subscriberId,
    user: s.user,
    agent: s.agent,
    registeredAt: s.registeredAt,
    lastSeenAt: s.lastSeenAt,
    ...(activity !== undefined ? { activity } : {}),
    ...(status !== undefined ? { status } : {}),
    // Which rows are actually clickable (ticket vu8exw9elop8mhmmejzxty7r): a
    // follower row and a stream agent are two registrations, so the board says
    // whether this one can stream. Absent stays absent (unknown ≠ no).
    ...(typeof s.streaming === "boolean" ? { streaming: s.streaming } : {}),
    // The socket's own facts, when the board reports them (ticket
    // o7o4oj8sn3djgfr0j3wavbuq: the Team panel names an unregistered session's
    // harness/pid instead of leaving it anonymous). Optional and never invented:
    // a board that omits them renders no line, never a guessed one.
    ...(typeof s.harness === "string" && s.harness !== "" ? { harness: s.harness } : {}),
    ...(typeof s.pid === "number" && Number.isFinite(s.pid) ? { pid: s.pid } : {}),
  };
}

/**
 * The LOOSE refusal parse: a 409 answers with `{subscriberId, agent}` ONLY —
 * no `user`, no `registeredAt`, no `lastSeenAt` — so feeding it through the
 * strict {@link parseSubscriberRows} would empty the roster after every
 * refusal and flip the composer to a wrong "no live agent". Separate parser,
 * on purpose; `null` means the refusal carried no roster at all.
 */
export function parseRosterRefusal(body: unknown): RosterRow[] | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as RefusalEnvelope;
  const raw =
    b.roster ??
    (typeof b.details === "object" && b.details !== null
      ? b.details.roster
      : undefined);
  if (!Array.isArray(raw)) return null;
  const rows: RosterRow[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.subscriberId !== "string" || r.subscriberId === "") continue;
    rows.push({
      subscriberId: r.subscriberId,
      agent: typeof r.agent === "string" && r.agent !== "" ? r.agent : "agent",
    });
  }
  return rows;
}

/** The inline refusal lines this client can render, by code. */
const REFUSAL_LABELS: Record<string, string> = {
  NO_LIVE_AGENT: "no live agent — the addressed follower stopped following",
  RATE_LIMITED: "rate limited — one message per 5 seconds",
  INVALID_MESSAGE: "message must be 1–500 characters",
};

/** A refusal's inline line: the label, the server's sentence, or the code. */
export function refusalLine(code: string, serverMessage: string): string {
  const label = REFUSAL_LABELS[code];
  if (label === undefined) return serverMessage || code;
  return serverMessage !== "" ? `${label}: ${serverMessage}` : label;
}

/** The accepted send, or the refusal that explains why it was not stored. */
type SendResult =
  | { ok: true }
  | {
      ok: false;
      code: string;
      message: string;
      retryAfterMs: number;
      roster: RosterRow[] | null;
    };

/**
 * `POST {endpoint}/message` and the envelope extraction, once for both
 * surfaces: `body.roster ?? body.details?.roster` and
 * `body.retryAfterMs ?? body.details?.retryAfterMs` (both hosts answer the
 * same codes, in both envelope shapes). A transport failure is the ordinary
 * `{ok:false}` refusal with no code — never a throw the caller must catch.
 */
export async function postChatMessage(
  endpoint: string,
  headers: Record<string, string> | undefined,
  body: { taskId: string; subscriberId: string; text: string },
): Promise<SendResult> {
  let res: Response;
  try {
    res = await fetch(`${endpoint}/message`, {
      method: "POST",
      headers: { ...(headers ?? {}), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, code: "", message: SEND_FAILED, retryAfterMs: 0, roster: null };
  }
  if (res.ok) return { ok: true };
  const envelope = (await res.json().catch(() => ({}))) as RefusalEnvelope;
  const code = typeof envelope.code === "string" ? envelope.code : "";
  const details = envelope.details;
  const retryAfterMs =
    typeof envelope.retryAfterMs === "number"
      ? envelope.retryAfterMs
      : typeof details?.retryAfterMs === "number"
        ? details.retryAfterMs
        : 0;
  return {
    ok: false,
    code,
    message: typeof envelope.error === "string" ? envelope.error : "",
    retryAfterMs,
    roster: code === "NO_LIVE_AGENT" ? parseRosterRefusal(envelope) : null,
  };
}

// ---------------------------------------------------------------------------
// Agent streaming chat (child 5 of the streaming-chat feature)
// ---------------------------------------------------------------------------

/** One live chat per agent — this is the click, and the board's answer. */
export interface OpenStreamChatResult {
  ok: boolean;
  chatId?: string;
  since?: number;
  /**
   * Does this agent accept typed input? Absent/true = yes (an older board that
   * does not report it), false = view-only, and the panel must not offer a
   * composer that cannot deliver.
   */
  input?: boolean;
  code?: string;
  message?: string;
}

/**
 * `POST <endpoint>/agents/<agentId>/chats`. The endpoint is the board's stream
 * root (`/api/stream` local, `/api/v0/stream` hosted) — the same host-decision
 * shape `activity`/`chat` already use, never `/api/v1`.
 *
 * Idempotent by design: the board answers the chat that is already live for
 * that agent, so a double click cannot open two sessions.
 */
export async function openStreamChat(
  endpoint: string,
  headers: Record<string, string> | undefined,
  agentId: string,
): Promise<OpenStreamChatResult> {
  let res: Response;
  try {
    res = await fetch(`${endpoint}/agents/${encodeURIComponent(agentId)}/chats`, {
      method: "POST",
      headers: { ...(headers ?? {}), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
  } catch {
    return { ok: false, code: "", message: SEND_FAILED };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // The board's refusal envelope nests as `{ error: { code, message } }`; some
  // routes answer flat. Read both, so the panel can say WHY instead of a
  // generic failure (measured: a 409 read as "the message route did not answer").
  const nested =
    typeof body.error === "object" && body.error !== null
      ? (body.error as Record<string, unknown>)
      : {};
  const readCode = (source: Record<string, unknown>): string =>
    typeof source.code === "string" ? source.code : "";
  const readMessage = (source: Record<string, unknown>): string =>
    typeof source.message === "string" ? source.message : "";
  if (!res.ok) {
    // The board's refusal is `{ error: "<human text>", code: "<CODE>" }` — a
    // STRING under `error`, not an object. Reading it as a nested object is what
    // made a real 404 read as "the message route did not answer" on a served
    // board (found by hand, 2026-12-06).
    const flatError = typeof body.error === "string" ? body.error : "";
    const message = readMessage(nested) || flatError || readMessage(body) || SEND_FAILED;
    return { ok: false, code: readCode(nested) || readCode(body), message };
  }
  const chatId = typeof body.chatId === "string" ? body.chatId : "";
  if (chatId === "") return { ok: false, code: "", message: SEND_FAILED };
  return {
    ok: true,
    chatId,
    since: typeof body.since === "number" ? body.since : 0,
    ...(typeof body.input === "boolean" ? { input: body.input } : {}),
  };
}

/** ws:// or wss:// for a board endpoint path, on the page's own origin. */
export function streamSocketUrl(path: string): string {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}${path}`;
}
