/**
 * The chat transcript a tab keeps, per agent (ticket j0pdujxqahbncilwyhmoa0mn).
 *
 * WHAT THE OWNER ASKED FOR: "the text that was sent to agent and back … should
 * be persistent per user session, and agent session". That is option A of the
 * two on the ticket — the conversation survives closing the panel and reloading
 * the page, and dies with the tab. NOTHING LEAVES THE MACHINE and nothing is
 * written to the board's store, which keeps the server's memory-only promise
 * intact (`packages/cli/src/core/stream-store.ts`: a chat is a window, not a
 * transcript).
 *
 * WHY sessionStorage AND NOT localStorage: a durable transcript is a different
 * decision (retention, who may read it) and belongs to an ADR, not to a cache
 * default. A tab-scoped store also means two windows of the same board cannot
 * show each other's conversations.
 *
 * THE ONE HARD PART — `seq` RESTARTS: every chat numbers its frames from 1, so
 * joining two chats' frames in one list would collide on identity and sort two
 * conversations into each other. Each OLDER chat's frames are therefore shifted
 * into its own negative band (`seq - (i + 1) * OFFSET`): they sort before the
 * live chat, never collide with it, and the panel's existing "dedupe by seq"
 * keeps working untouched. The bands are re-derived from the stored chat order
 * on every read, so a shift can never compound across mounts.
 */
import type { ChatFrame } from "../AgentStreamChat";

/** Version the key shape: a stale cache from an older build is simply ignored. */
const KEY_PREFIX = "vibeflow.chat.transcript.v1.";

/** How many conversations one agent's cache keeps (the live one + the previous). */
export const MAX_CACHED_CHATS = 2;
/** Frames kept per conversation — a board transcript, not an archive. */
export const MAX_CACHED_FRAMES = 200;

/** One conversation as it is stored: frames keep their OWN seq numbers. */
export interface CachedChat {
  chatId: string;
  frames: ChatFrame[];
}

interface Stored {
  v: 1;
  agent: string;
  chats: CachedChat[];
}

function key(agent: string): string {
  return `${KEY_PREFIX}${agent}`;
}

function storage(): Storage | null {
  try {
    // Absent in a non-browser test, a locked-down iframe, or a privacy mode
    // that throws on access — a missing cache is a degraded panel, never a
    // broken one.
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The stored conversations for an agent, newest last. Never throws. */
export function readChatTranscripts(agent: string): CachedChat[] {
  const store = storage();
  if (store === null) return [];
  try {
    const raw = store.getItem(key(agent));
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return [];
    const stored = parsed as Partial<Stored>;
    if (stored.v !== 1 || stored.agent !== agent || !Array.isArray(stored.chats)) return [];
    return stored.chats
      .filter(
        (chat): chat is CachedChat =>
          typeof chat === "object" &&
          chat !== null &&
          typeof (chat as CachedChat).chatId === "string" &&
          Array.isArray((chat as CachedChat).frames),
      )
      .slice(-MAX_CACHED_CHATS);
  } catch {
    return [];
  }
}

/**
 * Store the live conversation, keeping the newest {@link MAX_CACHED_CHATS}.
 * Called on every frame batch; bounded so a long run cannot grow the cache.
 */
export function writeChatTranscript(agent: string, chatId: string, frames: ChatFrame[]): void {
  const store = storage();
  if (store === null) return;
  const kept = frames.slice(-MAX_CACHED_FRAMES);
  const previous = readChatTranscripts(agent).filter((chat) => chat.chatId !== chatId);
  const chats = [...previous, { chatId, frames: kept }].slice(-MAX_CACHED_CHATS);
  const stored: Stored = { v: 1, agent, chats };
  try {
    store.setItem(key(agent), JSON.stringify(stored));
  } catch {
    // Quota exceeded or storage disabled mid-run: the panel keeps working for
    // this session, it just cannot rehydrate the next one.
  }
}

/** Forget one agent's transcript (used by the cache's own tests). */
export function clearChatTranscript(agent: string): void {
  const store = storage();
  if (store === null) return;
  try {
    store.removeItem(key(agent));
  } catch {
    /* nothing to clear */
  }
}

/**
 * The frames a freshly-mounted panel should render before the live ones:
 * every cached conversation EXCEPT the one it is opening, each shifted into its
 * own negative band so it sorts before the live chat and cannot collide.
 */
export function historyFor(agent: string, liveChatId: string): ChatFrame[] {
  const cached = readChatTranscripts(agent).filter((chat) => chat.chatId !== liveChatId);
  const out: ChatFrame[] = [];
  cached.forEach((chat, index) => {
    const band = (cached.length - index) * 1_000_000;
    for (const frame of chat.frames) out.push({ ...frame, seq: frame.seq - band });
  });
  return out.sort((a, b) => a.seq - b.seq);
}
