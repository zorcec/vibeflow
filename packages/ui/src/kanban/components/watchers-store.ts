/**
 * The board's live Watching roster, shared inside the running board (ticket
 * wnmtaljk0zhul1dc3izvsex8).
 *
 * WHY A STORE AND NOT A FETCH: the send→agent action has to know "are any of MY
 * agents watching?" BEFORE anyone interacts with it — it must hide when the
 * answer is none, and it must not take space. The Watching badge already asks
 * that exact question on the same route, once, on mount. A second read from the
 * card (there are dozens of cards) would fan out into the one behaviour the
 * board's idle pin forbids: requests while nothing is happening.
 *
 * So the badge PUBLISHES what it read and the button SUBSCRIBES. Zero extra
 * requests, one source of truth, and a card rendered after the read is correct
 * on its first paint.
 */
import type { WatchingSubscriber } from "./subscriber-types";

type Listener = (rows: readonly WatchingSubscriber[] | null) => void;

let current: readonly WatchingSubscriber[] | null = null;
const listeners = new Set<Listener>();

/** The badge calls this after every successful roster read. */
export function publishWatchers(rows: readonly WatchingSubscriber[]): void {
  current = rows;
  for (const listener of listeners) listener(current);
}

/** The last roster anybody published, or null before the first read. */
export function getWatchers(): readonly WatchingSubscriber[] | null {
  return current;
}

/** Listen for the next publish. Returns the unsubscribe. */
export function subscribeWatchers(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam: forget the roster between cases. */
export function resetWatchers(): void {
  current = null;
  listeners.clear();
}
