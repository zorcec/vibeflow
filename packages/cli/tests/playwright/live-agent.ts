/**
 * A live agent socket for the browser specs.
 *
 * The board only OFFERS an agent it can actually reach (ticket
 * jrpnca2zez2vlvo4be4xcyyyz): `streaming` is stamped from the stream roster, so
 * a follower that never opened a socket is registered and counted but not
 * chattable — and therefore not listed as a chat target. Specs that want to see
 * an agent's row, its activity or its status line must attach one, exactly as
 * production does. Without this the spec would be describing a state a real
 * board cannot produce.
 */
import { WebSocket } from "ws";

export interface LiveAgent {
  agent: string;
  close(): Promise<void>;
}

/** Attach as the adapter does: `hello` carries the agent's identity. */
export async function attachLiveAgent(port: number, agent: string): Promise<LiveAgent> {
  const socket = new WebSocket(`ws://localhost:${port}/api/stream/agent`);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  socket.send(
    JSON.stringify({ t: "hello", v: 1, token: "pw-token", agent, harness: "pi", pid: 4242 }),
  );
  // The hello is fire-and-forget; the roster records it when it arrives, and
  // every reader below polls the board, so one tick is enough.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return {
    agent,
    close: async (): Promise<void> => {
      await new Promise<void>((resolve) => {
        if (socket.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        socket.once("close", () => resolve());
        socket.close();
        setTimeout(resolve, 500);
      });
    },
  };
}
