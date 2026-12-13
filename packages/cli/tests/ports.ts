/**
 * Ephemeral port allocation shared by the e2e, integration and Playwright
 * suites.
 *
 * Its own module (rather than an export of tests/e2e/mcp-helpers.ts) so the
 * Playwright suite can import it without pulling that module's side effects —
 * telemetry suppression plus the top-level server/MCP imports. tests/e2e/
 * mcp-helpers.ts re-exports it, so existing e2e imports are unchanged.
 */
import { createServer } from "node:net";

/**
 * Ask the OS for an unused loopback port.
 *
 * The probe-then-bind window is real under a 4–8 fork pool: another file can
 * claim the port between the probe and the bind. Callers that bind the result
 * must be prepared to retry — use `bootOnFreePort` below rather than binding
 * `getFreePort()`'s result directly.
 */
export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/** A successful boot: the port that was bound, and whatever the boot returned. */
export interface FreePortBoot<T> {
  port: number;
  value: T;
}

/**
 * Bind something on an OS-assigned port, retrying a collided bind.
 *
 * WHY THIS EXISTS (ticket o870o58w): the suites used to carry hardcoded ports
 * (`const PORT = 3987`) and, after the first cleanup, bare `getFreePort()`
 * calls. Fixed ports collide with a leftover process from the previous lane
 * (`EADDRINUSE` in a lane that touched neither the spec nor the product), and
 * `getFreePort()` releases the port it probed, so a sibling file — or a server
 * from another lane still shutting down — can take it in the gap. A NEW port is
 * asked for on every attempt, and the boot is retried, so neither failure mode
 * can reach the assertions.
 *
 * ONLY `EADDRINUSE` is retried. Every other boot error is the caller's bug and
 * is rethrown on the first attempt, unchanged — a retry must never turn a real
 * failure into a slow green.
 *
 * `boot` must be safe to call more than once (create its own temp dir before
 * calling, close a half-opened instance on error — `serve()` already refuses a
 * collided bind without leaking watchers or sockets).
 */
export async function bootOnFreePort<T>(
  boot: (port: number) => Promise<T>,
  attempts = 4,
): Promise<FreePortBoot<T>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const port = await getFreePort();
    try {
      return { port, value: await boot(port) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException | undefined)?.code !== "EADDRINUSE") throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}
