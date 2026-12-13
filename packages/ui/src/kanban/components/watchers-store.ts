/**
 * The board's live Watching roster, shared inside the running board (ticket
 * wnmtaljk0zhul1dc3izvsex8).
 *
 * WHY A STORE AND NOT A FETCH: the send→agent action has to know "are any of MY
 * agents watching?" BEFORE anyone interacts with it — it must hide when the
 * answer is none, and it must not take space. A second read from the card
 * (there are dozens of cards) would fan out into the one behaviour the board's
 * idle pin forbids: requests while nothing is happening.
 *
 * So ONE surface publishes and every button SUBSCRIBES: zero extra requests, one
 * source of truth, and a card rendered after the read is correct on its first
 * paint.
 *
 * WHO WRITES IT NOW (ticket g0m65q4f79wpmvoj9dbooyte): the header's Watching
 * badge was the single publisher — it read the roster once on mount. That badge
 * is DELETED (the Team panel is the roster), and the publisher moved to the last
 * surface that still reads this route: the send→agent popover, whose own on-open
 * read publishes what it got. The store therefore still carries a real value and
 * still saves the next button a request, but the FIRST paint of a fresh board no
 * longer knows the answer — the card renders its trigger, and the popover reads
 * before it offers anything, which is that component's own documented contract.
 * Nothing else may publish: one writer is the point.
 *
 * A store with readers and no writer was the alternative, and it is worse than
 * code that has no reader at all: `getWatchers()` would answer null forever and
 * every subscribing button would be reading a value nothing can ever set.
 */
import type { WatchingSubscriber } from "./subscriber-types";

type Listener = (rows: readonly WatchingSubscriber[] | null) => void;

let current: readonly WatchingSubscriber[] | null = null;
const listeners = new Set<Listener>();

/** The send→agent popover calls this after every successful roster read. */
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
