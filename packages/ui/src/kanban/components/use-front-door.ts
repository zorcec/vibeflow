/**
 * Read the board's front door (ADR-0008 item 5; tickets wanmh9ms, fq9kifuh).
 *
 * Both hosts need the same three behaviours, so they share one hook rather than
 * two copies that drift:
 *
 * 1. **Read once on mount, again on focus — never on an interval.** The board's
 *    front door changes when a human promotes an agent, which is a rare act; a
 *    timer would poll every open tab for something that almost never changes, and
 *    "zero polling while closed" is a property the board already had.
 * 2. **Never throw and never retry.** A board with no registry endpoint (older
 *    server, offline) resolves to `null`, and the header then renders NO agent
 *    chip: the roster is the Team panel, and the header never invents an agent
 *    to fill the gap (the Watching badge that used to stand there was deleted,
 *    ticket g0m65q4f79wpmvoj9dbooyte). A failed read must not become an error
 *    state on the header.
 * 3. **Report only what the board said.** No derivation from presence: if the
 *    response has no `frontDoor`, there is no front door.
 */
import React from "react";
import type { FrontDoorAgent } from "./AgentFrontDoorChip";

export interface UseFrontDoorOptions {
  /** Registry endpoint. Both surfaces serve `/api/v0/agents`. */
  endpoint: string;
  /** Hosted board: `X-Vibeflow-Scope`; local board: none. */
  headers?: Record<string, string>;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export function useFrontDoorAgent({
  endpoint,
  headers,
  fetchImpl,
}: UseFrontDoorOptions): FrontDoorAgent | null {
  const [frontDoor, setFrontDoor] = React.useState<FrontDoorAgent | null>(null);
  // Headers are compared by VALUE: a host that rebuilds the object every render
  // would otherwise re-subscribe on every render and refetch on every keystroke.
  const headerKey = JSON.stringify(headers ?? {});

  React.useEffect(() => {
    let cancelled = false;
    const doFetch: typeof fetch = fetchImpl ?? ((...args) => fetch(...args));
    const load = async (): Promise<void> => {
      try {
        const res = await doFetch(endpoint, {
          headers: JSON.parse(headerKey) as Record<string, string>,
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { frontDoor?: FrontDoorAgent | null };
        if (!cancelled) setFrontDoor(body.frontDoor ?? null);
      } catch {
        /* no registry on this board — the header renders no chip, by design */
      }
    };
    void load();
    const onFocus = (): void => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [endpoint, headerKey, fetchImpl]);

  return frontDoor;
}
