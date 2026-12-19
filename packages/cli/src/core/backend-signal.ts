/**
 * Backend signal (ticket la1kmhzlfbo368aor1497vnb): every online-mode task
 * read/write says so — in the human text AND in the `--json` envelope — so an
 * online success can never be mistaken for a local write that expects a task
 * file. A SIGNAL only: write semantics are untouched, and local-mode output
 * stays byte-identical (nothing here is emitted for local mode).
 *
 * ONE shared helper, not per-command strings: the JSON fields
 * (`mode`, `board`, `localFile`) and the human tag (`[online · board … · no
 * local file]`) are built here and spread/printed by each online branch.
 */

export interface BackendBoard {
  id: string;
  apiUrl: string;
}

/** The additive fields an online `--json` envelope carries. */
export interface OnlineBackendFields {
  mode: "online";
  board: BackendBoard;
  localFile: false;
}

const SHORT_BOARD_ID_LENGTH = 7;

/** First 7 characters of the board id plus an ellipsis (full id below). */
export function shortBoardId(id: string): string {
  return id.length > SHORT_BOARD_ID_LENGTH
    ? `${id.slice(0, SHORT_BOARD_ID_LENGTH)}…`
    : id;
}

/**
 * The three shared online backend fields for a `--json` envelope:
 * `mode: "online"`, `board: { id, apiUrl }`, `localFile: false`.
 */
export function onlineBackendFields(board: {
  id?: string | null;
  apiUrl: string;
}): OnlineBackendFields {
  return {
    mode: "online",
    board: { id: board.id ?? "", apiUrl: board.apiUrl },
    localFile: false,
  };
}

/**
 * The one-line human tag: `[online · board o9qu6m9… · no local file]`.
 */
export function onlineModeTag(board: { id?: string | null }): string {
  return `[online · board ${shortBoardId(board.id ?? "")} · no local file]`;
}
