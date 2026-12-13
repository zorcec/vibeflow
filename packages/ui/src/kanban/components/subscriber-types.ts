/**
 * The subscriber roster's WIRE TYPES, in their own module (ticket
 * g0m65q4f79wpmvoj9dbooyte).
 *
 * WHY A SEPARATE FILE: these describe the `GET …/notifications/subscribers`
 * answer, not any one component. They used to be declared inside the header's
 * Watching badge, which made the board's shared roster type depend on a single
 * view — `chat-client.ts` (the strict parse), `watchers-store.ts` and the
 * Header all imported a TYPE from a badge they did not render. Declaring them
 * beside the parse keeps the dependency truthful, and it is why deleting that
 * badge (ticket g0m65q4f79wpmvoj9dbooyte) orphaned no vocabulary: the chat and
 * the store still need these rows.
 *
 * Pure types — no React, no fetch, no runtime export.
 */

/** The last feed event one follower delivered, as the registry reports it. */
export interface WatchingActivity {
  taskId?: string;
  type?: string;
  /** When the follower delivered it (epoch ms). */
  at: number;
}

/** One follower's own free-text status report (mock #2; ticket c9ei8dck7tpcog0wcypddren). */
export interface WatchingStatus {
  /** The agent's report, as the registry stores it. */
  text: string;
  /** When the status was SET (epoch ms) — a heartbeat never refreshes it. */
  at: number;
}

/** One live follower in the roster. */
export interface WatchingSubscriber {
  /**
   * Is this agent actually streaming (so clicking it opens a chat)? Absent on a
   * board that does not report it — treat absent as "unknown", never as "no"
   * (ticket vu8exw9elop8mhmmejzxty7r).
   */
  streaming?: boolean;
  subscriberId: string;
  user: string;
  agent: string;
  registeredAt: number;
  lastSeenAt: number;
  activity?: WatchingActivity;
  /** The agent's own status; absent when it never set one — no line then. */
  status?: WatchingStatus;
  /**
   * The harness that opened the socket (`pi`, `pi-extension`, …), when the board
   * reports it (ticket o7o4oj8sn3djgfr0j3wavbuq). Optional because the roster's
   * own fields are `subscriberId/user/agent/registeredAt/lastSeenAt`: a board
   * that does not know the harness says nothing rather than "custom".
   */
  harness?: string;
  /** The OS process behind the socket, when the board reports it. */
  pid?: number;
}

/** The whole roster answer: totals plus the rows they were counted from. */
export interface WatchingSnapshot {
  total: number;
  byUser: Array<{ user: string; agents: number }>;
  byAgent: Array<{ agent: string; count: number }>;
  /** Always present: the parser returns rows (or []) itself. */
  subscribers: WatchingSubscriber[];
}
