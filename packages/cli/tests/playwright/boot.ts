/**
 * One way for a Playwright spec to boot a board, shared so the port rules are
 * enforced in ONE place instead of copied into 40+ files.
 *
 * WHY (ticket o870o58w): specs used to carry fixed ports (`const PORT = 3987`)
 * and the gate failed in a lane that touched neither the spec nor the product
 * because a leftover process from the PREVIOUS lane still held the port
 * (`EADDRINUSE`), or because two files picked the same one. A fixed port is a
 * promise the test cannot keep; `bootBoard` asks the OS for a fresh port on
 * every attempt and retries a collided bind (see `bootOnFreePort`).
 *
 * The port is RETURNED on the instance because these specs build URLs from it
 * (`http://localhost:${PORT}/kanban`), so it cannot be a module constant.
 */
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import type { ServeOptions } from "../../src/core/types.js";
import { bootOnFreePort } from "../ports.js";

/** A booted board: the instance plus the ephemeral port it actually bound. */
export type BootedBoard = ServeInstance & { port: number };

/**
 * Serve `target` (undefined = API-only mode) on an ephemeral, collision-free
 * port. Every option except `port` is passed through unchanged, so a caller
 * reads the same as the `serve()` call it replaces.
 */
export async function bootBoard(
  target: string | undefined,
  options: Omit<ServeOptions, "port"> = { open: false },
): Promise<BootedBoard> {
  const { port, value } = await bootOnFreePort((port) =>
    serve(target, { ...options, port } as ServeOptions),
  );
  return Object.assign(value, { port });
}
