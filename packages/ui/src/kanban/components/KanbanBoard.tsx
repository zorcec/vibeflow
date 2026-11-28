import React from "react";
import { createPortal } from "react-dom";
import { Plus } from "lucide-react";
import type { Task, Column, TaskStatus, LiveActivity } from "../types";
import { MOBILE_VIEWPORT_MAX_WIDTH } from "../viewState";
import { TaskCard, nextLaneStatus } from "./TaskCard";
import { useBoardCardActivity, type BoardCardActivity } from "./CardActivityLine";
import { laneReservesLeadingSlot } from "./TaskCardLeadingSlot";
import {
  groupTasksByRoot,
  countChildrenByColumn,
  classifyForDropIntent,
  targetValid,
  canReparent,
  canDropAsChild,
  getParent,
  dragSession,
} from "../task-links";
import type { DropIntent } from "../task-links";
import { compareTaskOrder, compareDoneOrder } from "../utils";
import { filterTasksByQuery } from "../search";

const COLUMNS: Column[] = [
  {
    id: "backlog",
    label: "Backlog",
    color: "var(--t-text-faint)",
    accent: "color-mix(in srgb, var(--t-text-body) 25%, transparent)",
  },
  {
    id: "todo",
    label: "Todo",
    color: "var(--t-warning)",
    accent: "color-mix(in srgb, var(--t-warning) 18%, transparent)",
  },
  {
    id: "in-progress",
    label: "In Progress",
    color: "var(--t-accent)",
    accent: "color-mix(in srgb, var(--t-accent) 18%, transparent)",
    glow: true,
  },
  {
    id: "review",
    label: "Review",
    color: "var(--t-secondary)",
    accent: "color-mix(in srgb, var(--t-secondary) 18%, transparent)",
  },
  {
    id: "done",
    label: "Done",
    color: "var(--t-success)",
    accent: "color-mix(in srgb, var(--t-success) 18%, transparent)",
  },
];

export { COLUMNS };

/** Flex gap of `.column-scroll` (kanban.css) — every card AND the overflow
 * chip is separated by one of these, so N cards + chip need N gaps. */
export const DONE_FIT_COLUMN_GAP = 5;
/** Bottom pad of `.column-scroll` (kanban.css) — part of clientHeight, so it
 * must be reserved alongside the chip. */
export const DONE_FIT_SCROLL_PAD_BOTTOM = 8;
/** Natural height of the done lane's `+N more` overflow chip (8fbdb8c8).
 *
 * The chip is a plain block div with inline `padding: 11px 13px`,
 * `font-size: 12px`, `line-height: 1.4` and a 2px border, rendering one
 * line: 11 + 11 + 12.8 + 2 * 2 = 42.8px measured in Chromium against the
 * real stylesheet (38.8 without theme vars, + 4 border with them). 44
 * adds a 1px guard so sub-pixel rounding can never push the lane back
 * into overflow. The unit test pins the inline literals this derives
 * from, so a chip restyle goes red here instead of silently clipping
 * the lane again. */
export const DONE_FIT_CHIP_H = 44;
/** Owner reversal of s5dfufqs — wide-lane strip geometry (single source;
 * mirrors `#kanban-board` / `.board-column` in kanban.css — keep them in
 * sync).
 *
 * Lanes keep a WIDE floor (320px: the readable card width — the 240px title
 * tooltip + card padding + badge cluster fit without squeezing — restored
 * above the rejected 200px wrap-era floor) and never wrap: `flex: 1 1 0`
 * (BASIS 0) shares spare width while MIN holds readability, so overflow
 * goes to the board's horizontal scrollbar. PAD_X is the board's horizontal
 * padding (`16px 20px` inline on `#kanban-board`); GAP is its flex gap. */
export const BOARD_COLUMN_MIN_WIDTH_PX = 320;
export const BOARD_COLUMN_FLEX_BASIS_PX = 0;
export const BOARD_GAP_PX = 16;
export const BOARD_PAD_X_PX = 20;

/** Wrap-era geometry (s5dfufqs) — LEGACY, kept for external hosts.
 * The board no longer wraps (owner reversal: `flex-wrap: nowrap`, lanes hold
 * the 320px floor and the board scrolls horizontally), so nothing in the
 * board calls this. How many columns WOULD share one row at `viewportWidth`
 * for `colCount` lanes under the old wrap math. */
export function boardColumnsPerRow(
  viewportWidth: number,
  colCount: number,
): number {
  const available = viewportWidth - BOARD_PAD_X_PX * 2;
  const perRow = Math.max(
    1,
    Math.floor(
      (available + BOARD_GAP_PX) /
        (BOARD_COLUMN_MIN_WIDTH_PX + BOARD_GAP_PX),
    ),
  );
  return Math.min(Math.max(1, colCount), perRow);
}

/** Wrap-era geometry (s5dfufqs) — LEGACY, kept for external hosts.
 * Fitted width of each column in a full row at `viewportWidth` under the old
 * wrap math. The board no longer wraps; lanes hold BOARD_COLUMN_MIN_WIDTH_PX
 * and the strip scrolls. */
export function boardColumnWidth(
  viewportWidth: number,
  colCount: number,
): number {
  const perRow = boardColumnsPerRow(viewportWidth, colCount);
  return (
    viewportWidth -
    BOARD_PAD_X_PX * 2 -
    (perRow - 1) * BOARD_GAP_PX
  ) / perRow;
}

/**
 * Done overflow remainder (ticket d2zka3bd): how many done tasks are NOT
 * on screen — `N = total − rendered`, where `rendered` is the cards actually
 * visible in the lane (fit-capped) and `total` is the server-known done
 * total. Clamps a transient overshoot (optimistic pins, realtime overlay)
 * to 0 so the lane never reads a negative remainder. The lane renders this
 * as its single bottom line (`+N more`); there is no `shown X of N` line.
 */
export function doneHiddenCount(rendered: number, total: number): number {
  return Math.max(0, total - rendered);
}

/** Space the fit count must keep free below the last card: the chip, its
 * flex gap, and the scroll container's bottom padding. */
export const DONE_FIT_CHIP_RESERVE =
  DONE_FIT_CHIP_H + DONE_FIT_COLUMN_GAP + DONE_FIT_SCROLL_PAD_BOTTOM;

/** How many done cards fit above the `+N more` chip without overflowing
 * the lane's hidden-overflow scroll container (8fbdb8c8).
 *
 * The done scroll container is `overflow-y: hidden` (it cannot scroll by
 * design), so the count must satisfy
 * `fit * (cardH + gap) + chipReserve <= colHeight` exactly. The previous
 * revision reserved only 29px (`CHIP_H - gap` with `CHIP_H = 34`), ~27px
 * short of the real 56px; at short viewport heights the excess passed
 * flex-shrink's min-content floor and the chip was cut off. Tall
 * viewports masked it: flex-shrink absorbed the few px per card. */
export function doneLaneFitCount(colHeight: number, cardH: number): number {
  if (!(cardH > 0) || !(colHeight > 0)) return 0;
  return Math.max(
    1,
    Math.floor(
      Math.max(0, colHeight - DONE_FIT_CHIP_RESERVE) /
        (cardH + DONE_FIT_COLUMN_GAP),
    ),
  );
}

const SKELETON_COUNT = 3;

function SkeletonCard() {
  return (
    <div
      style={{
        borderRadius: 8,
        border: "1px solid var(--t-border-faint)",
        padding: "10px 12px",
        background: "var(--t-bg-raised)",
        marginBottom: 6,
        animation: "skeleton-pulse 1.5s ease-in-out infinite",
      }}
    >
      <div
        style={{
          height: 12,
          borderRadius: 4,
          background: "var(--t-border-strong)",
          width: "75%",
          marginBottom: 8,
        }}
      />
      <div
        style={{
          height: 10,
          borderRadius: 4,
          background: "var(--t-border-strong)",
          width: "50%",
          marginBottom: 8,
        }}
      />
      <div style={{ display: "flex", gap: 6 }}>
        <div
          style={{
            height: 18,
            borderRadius: 10,
            background: "var(--t-border-strong)",
            width: 48,
          }}
        />
        <div
          style={{
            height: 18,
            borderRadius: 10,
            background: "var(--t-border-strong)",
            width: 36,
          }}
        />
      </div>
    </div>
  );
}

// DropIntent is imported from task-links (single-ref architecture)

/** Class names applied imperatively (not through React's className) while a
 * drag is active. React only rewrites `className` when its computed value
 * changes, so a class left by a source that never gets its own dragend would
 * otherwise outlive the drag. */
const DRAG_STATE_CLASSES = [
  "dragging",
  "dnd-drop-center",
  "dnd-drop-blocked",
  "dnd-zone-hover",
];

/** Strip every imperative drag-state class from the document. */
function clearDragDomState(): void {
  const selector = DRAG_STATE_CLASSES.map((c) => `.${c}`).join(", ");
  document
    .querySelectorAll(selector)
    .forEach((el) => el.classList.remove(...DRAG_STATE_CLASSES));
}

/** How close to a scroll container's edge the pointer must be, in px, before
 *  the container scrolls itself during a drag. Wide enough to be reachable
 *  without hunting for the last pixel, narrow enough that the band the user
 *  aims at is still a normal drop target. */
export const DRAG_AUTOSCROLL_EDGE_PX = 60;

/** Fastest auto-scroll, in px per animation frame (~60fps → ~840px/s). */
export const DRAG_AUTOSCROLL_MAX_SPEED_PX = 14;

/**
 * Scroll delta for ONE animation frame at `position` inside the axis
 * [`start`, `end`]. The speed ramps up as the pointer approaches either edge,
 * so entering the zone nudges the container and holding at the edge keeps it
 * moving at full speed — a pointer held OUTSIDE the box (distance < 0) counts as
 * full penetration rather than stopping.
 *
 * Returns 0 in the interior, and 0 on an axis that cannot scroll. A box
 * narrower than two edge zones is not an error: the NEARER edge wins, with ties
 * going to the start, which is why the start band is tested first.
 */
/**
 * Board-level autoscroll target for the wide-lane STRIP board (owner
 * reversal of s5dfufqs; R10 updated).
 *
 * The board scrolls horizontally and never wraps (`overflow-x: auto`,
 * `flex-wrap: nowrap` in kanban.css), while each lane owns its vertical
 * scroll — so the horizontal axis overflows whenever the strip is wider
 * than the viewport, and the board itself never overflows vertically.
 * Each axis scrolls only when it actually overflows
 * (`scrollWidth > clientWidth` / `scrollHeight > clientHeight`, measured
 * live in the loop): on the shipped board that is horizontal-only, and
 * zero on both axes when nothing overflows. Pure so the axis contract is
 * unit-testable without layout.
 */
export interface BoardAutoScrollInput {
  canScrollX: boolean;
  canScrollY: boolean;
  pointerX: number;
  pointerY: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  edge?: number;
}

export function boardAutoScrollDelta(input: BoardAutoScrollInput): {
  dx: number;
  dy: number;
} {
  const edge = input.edge ?? DRAG_AUTOSCROLL_EDGE_PX;
  return {
    dx: input.canScrollX
      ? dragAutoScrollDelta(input.pointerX, input.left, input.right, edge)
      : 0,
    dy: input.canScrollY
      ? dragAutoScrollDelta(input.pointerY, input.top, input.bottom, edge)
      : 0,
  };
}

export function dragAutoScrollDelta(
  position: number,
  start: number,
  end: number,
  edge: number = DRAG_AUTOSCROLL_EDGE_PX,
): number {
  if (end <= start) return 0;
  const fromStart = position - start;
  const fromEnd = end - position;
  const penetration = (distance: number) =>
    Math.max(0, Math.min(1, 1 - distance / edge));
  if (fromStart < edge && fromStart <= fromEnd) {
    return -Math.ceil(DRAG_AUTOSCROLL_MAX_SPEED_PX * penetration(fromStart));
  }
  if (fromEnd < edge) {
    return Math.ceil(DRAG_AUTOSCROLL_MAX_SPEED_PX * penetration(fromEnd));
  }
  return 0;
}

/**
 * Phone-width detector for MOBILE-KANBAN M1 (ticket k2x2agpos66jpsggi1owj1er):
 * at <=767px the board mounts ONE lane at a time and portals the lane pills
 * into the sticky header. Starts `false` — the multi-lane strip is the
 * desktop-identical first commit (and the SSR/hydration-safe one; jsdom has
 * no `matchMedia`, so every existing test stays on the desktop path) — then
 * tracks the media query across resizes.
 */
function usePhoneViewport(): boolean {
  const [isPhone, setIsPhone] = React.useState(false);
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function")
      return;
    const mq = window.matchMedia(`(max-width: ${MOBILE_VIEWPORT_MAX_WIDTH}px)`);
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return isPhone;
}

interface Props {
  tasks: Task[];
  visibleCols: TaskStatus[];
  searchQuery: string;
  isLoading?: boolean;
  liveActivities?: Map<string, LiveActivity>;
  onOpenPanel: (
    task: Task | null,
    tab?: "details" | "comments" | "files",
    columnId?: TaskStatus,
  ) => void;
  onDrop: (taskId: string, newStatus: TaskStatus) => void;
  /** Called when a task is dropped at a specific position within/across columns. */
  onReorder?: (
    taskId: string,
    newStatus: TaskStatus,
    beforeId: string | null,
    afterId: string | null,
    explicitSortKey?: string,
  ) => void;
  /** Link a task as a child of another task (optimistic PATCH). */
  onLinkChild?: (draggedId: string, parentId: string) => void;
  /** Unlink a child from its parent (removes the parent link, never deletes).
   * Forwarded to each card's inline children tree — without a host this
   * prop the tree renders no Unlink button (ticket ppydm810). Absent keeps
   * every card byte-identical to before. */
  onDetach?: (taskId: string) => void;
  /** Sibling reorder inside one parent (tree-row intent, same parent). */
  onTreeReorder?: (
    draggedId: string,
    targetId: string,
    position: "before" | "after",
    parentId: string,
  ) => void;
  /** Move under a different parent (tree-row intent across parents). */
  onTreeReparent?: (
    draggedId: string,
    newParentId: string,
    targetId?: string,
    position?: "before" | "after",
  ) => void;
  /** Current user's id — drives the per-user unread dot and expanded state. */
  currentUserId?: string;
  /** Persists a card's expand/collapse choice for the current user. */
  onToggleExpanded?: (taskId: string, expanded: boolean) => void;
  /**
   * Optional per-column footer, rendered as the LAST child of the column's
   * `.column-scroll` (after the last card / overflow chip). Receives the
   * column status; return null for columns that need no footer. Absent by
   * default — existing consumers (CLI kanban bundle, showcase, tests)
   * render byte-identically without it.
   */
  columnFooter?: (status: TaskStatus) => React.ReactNode;
  /**
   * Server-known total for the DONE column (tickets mqd8syq9, d2zka3bd).
   * The host fetches it ONCE — it already arrives on the done list response,
   * so the host reuses that number — and passes it here. The Done header
   * (`Done · N`) and the single bottom line (`+N more`, N = total − rendered)
   * BOTH read this one prop, so the two numbers can never come from two
   * queries. N does not change for the same response. Null/undefined (e.g.
   * surfaces that hold every task locally) keeps the legacy header
   * (`Done · N`, N = held tasks) and the fit-only `+N more` chip —
   * byte-identical to before. Hosts that pass this must not inject a done
   * footer via `columnFooter` — the built-in bottom line below replaces it
   * (it renders after any injected footer, at the very bottom).
   */
  doneTotal?: number | null;
  /**
   * Width, in px, reserved on the board's right edge while the detail panel is
   * open. The panel is an absolutely positioned overlay, so on a viewport
   * narrower than board + panel it covers whatever column sits under it —
   * including the card the user just clicked. Insetting the board by the
   * panel's live width keeps the board's own box equal to the band the user can
   * actually see, which is what lets the board scroll a clicked card clear of
   * the panel (aa9cf784). 0 (or absent) leaves the board full width.
   */
  rightInset?: number;
  /**
   * Board's notification feed (mock #5a), scoped `GET {endpoint}?limit=200`
   * — the ONE board-scoped read behind every card's activity line, reduced
   * to a per-task map and passed down (30 cards ⇒ 1 request, never 30
   * per-card polls; hidden tab ⇒ no read). Same host-decision shape as
   * DetailPanel's `activity`. Omitted = no line, never a guessed route.
   */
  activity?: { endpoint: string; headers?: Record<string, string> };
  /**
   * Send→agent endpoints (mock #5b), forwarded to every card's button —
   * the same host-decision shape DetailPanel's `chat` uses.
   */
  sendToAgent?: {
    endpoint: string;
    subscribersEndpoint: string;
    headers?: Record<string, string>;
  };
}

export function KanbanBoard({
  tasks,
  visibleCols,
  searchQuery,
  isLoading,
  liveActivities,
  onOpenPanel,
  onDrop,
  onReorder,
  onLinkChild,
  onDetach,
  onTreeReorder,
  onTreeReparent,
  currentUserId,
  onToggleExpanded,
  columnFooter,
  doneTotal,
  rightInset,
  activity,
  sendToAgent,
}: Props) {
  // Mock #5a: ONE board-scoped read per refresh (visibility-gated), reduced
  // to a per-task map. An unwired host passes no endpoint ⇒ null ⇒ no line.
  const boardActivity = useBoardCardActivity(
    activity?.endpoint,
    activity?.headers,
  );
  const boardRef = React.useRef<HTMLElement>(null);
  const thumbRef = React.useRef<HTMLDivElement>(null);
  /** MOBILE-KANBAN M1: true only while the viewport is <=767px (see
   * `usePhoneViewport`). `activeLaneId` is the phone's lane pick — null
   * until the user taps a pill, so the first visible lane is the default. */
  const isPhone = usePhoneViewport();
  const [activeLaneId, setActiveLaneId] = React.useState<TaskStatus | null>(null);
  /** The Header renders `#kb-lane-pills`; the pills are portaled there so
   * the toggle lives inside the sticky header (both surfaces, no host
   * wiring). Re-resolved after every render while on a phone so a
   * late-mounted Header is still found; `getElementById` returns the same
   * element, so the state settles instead of looping. */
  const [laneToggleHost, setLaneToggleHost] = React.useState<HTMLElement | null>(
    null,
  );
  React.useEffect(() => {
    if (!isPhone || typeof document === "undefined") {
      setLaneToggleHost(null);
      return;
    }
    setLaneToggleHost(document.getElementById("kb-lane-pills"));
  });
  /** Single drop-intent ref — replaces the 4-state+4-ref lockstep.
   * Every dragover handler OVERWRITES its own intent (card/zone/column).
   * No handler nulls another handler's intent; the next hover overwrites.
   * Consumed (read + cleared) only by handleDrop and handleDragEnd. */
  const dropIntentRef = React.useRef<DropIntent | null>(null);
  const [dropIntent, setDropIntent] = React.useState<DropIntent | null>(null);
  const [dragTaskId, setDragTaskId] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState<string | null>(null);
  /** Track the last make-child pill target for rendering — derived from
   * dropIntent but kept as state for React render cycle. */
  const [makeChildTarget, setMakeChildTarget] = React.useState<{
    taskId: string;
    title: string;
    isZone: boolean;
  } | null>(null);
  const dragTaskIdRef = React.useRef<string | null>(null);
  /** Pending macrotask that publishes the drag-source visuals (see
   * `deferDragStartVisuals`). Cancelled when the drag ends first. */
  const dragStartVisualsRef = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  // 46e05c7b: single shared predicate — board, list, and header count agree.
  const filtered = filterTasksByQuery(tasks, searchQuery);

  const cols = COLUMNS.filter((c) => visibleCols.includes(c.id));

  // MOBILE-KANBAN M1 (<=767px): the main area is exactly ONE lane — the
  // picked one while it stays visible, otherwise the first visible lane.
  // Only the active lane is MOUNTED (no lazy/virtual loading: its cards
  // render up front), so the strip has nothing to scroll sideways.
  const activeCol =
    (activeLaneId && cols.find((c) => c.id === activeLaneId)) || cols[0];
  const renderedCols = isPhone ? (activeCol ? [activeCol] : []) : cols;

  // Custom scrollbar sync
  React.useEffect(() => {
    const board = boardRef.current;
    const thumb = thumbRef.current;
    if (!board || !thumb) return;

    function update() {
      if (!board || !thumb) return;
      const ratio =
        board.scrollWidth > board.clientWidth
          ? board.clientWidth / board.scrollWidth
          : 1;
      const thumbWidth = Math.max(40, board.clientWidth * ratio);
      thumb.style.width = `${thumbWidth}px`;
      const maxScroll = board.scrollWidth - board.clientWidth;
      const thumbRange = board.clientWidth - thumbWidth;
      thumb.style.left = `${maxScroll > 0 ? (board.scrollLeft / maxScroll) * thumbRange : 0}px`;
      thumb.style.opacity = ratio < 1 ? "1" : "0";
    }

    board.addEventListener("scroll", update);
    const ro = new ResizeObserver(update);
    ro.observe(board);
    update();

    // Drag scrollbar thumb
    let dragging = false;
    let startX = 0;
    let startScroll = 0;

    function onMouseDown(e: MouseEvent) {
      dragging = true;
      startX = e.clientX;
      startScroll = board!.scrollLeft;
      thumb!.classList.add("dragging");
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    }

    function onMouseMove(e: MouseEvent) {
      if (!dragging || !board || !thumb) return;
      const ratio =
        board.scrollWidth > board.clientWidth
          ? board.scrollWidth / board.clientWidth
          : 1;
      board.scrollLeft = startScroll + (e.clientX - startX) * ratio;
    }

    function onMouseUp() {
      dragging = false;
      thumb?.classList.remove("dragging");
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    }

    thumb.addEventListener("mousedown", onMouseDown);

    return () => {
      board.removeEventListener("scroll", update);
      ro.disconnect();
      thumb.removeEventListener("mousedown", onMouseDown);
    };
  }, [renderedCols.length]);

  // Belt-and-braces: window-level dragend catches stale sessions when the
  // source element unmounts mid-drag (e.g. tree-row drag ends outside a valid
  // zone, Escape key, source card re-renders). Guarantees full cleanup.
  React.useEffect(() => {
    function onWindowDragEnd() {
      dragTaskIdRef.current = null;
      cancelDeferredDragStartVisuals();
      setDragTaskId(null);
      dropIntentRef.current = null;
      setDropIntent(null);
      setMakeChildTarget(null);
      setDragOver(null);
      dragSession.end();
      // Also drop the imperative drag classes: a source that never receives
      // its own dragend can leave `dragging`/`dnd-*` on an element React has
      // no reason to rewrite, which would strand the board's drag visuals.
      clearDragDomState();
    }
    window.addEventListener("dragend", onWindowDragEnd);
    return () => window.removeEventListener("dragend", onWindowDragEnd);
  }, []);

  // A dragstart that never gets its macrotask (unmounted in between) must not
  // paint drag visuals into a later mount.
  React.useEffect(() => {
    return () => {
      if (dragStartVisualsRef.current !== null) {
        clearTimeout(dragStartVisualsRef.current);
        dragStartVisualsRef.current = null;
      }
    };
  }, []);

  /** Edge auto-scroll while a drag is in flight (d4814bb7, R10 s5dfufqs).
   *
   * A drop target that starts off-screen was unreachable: a tall lane's rows
   * sit below the fold and strip lanes sit past the right edge (owner
   * reversal of s5dfufqs) — neither scrolls itself during a drag, so the
   * pointer had nowhere to go.
   * Two containers, but each only on the axis it actually overflows: the
   * STRIP `#kanban-board` overflows horizontally whenever the wide lanes do
   * not fit (`overflow-x: auto`, `flex-wrap: nowrap`), and never overflows
   * vertically (lanes stretch to 100% and own their y scroll) — so the
   * board scrolls horizontally and the `.column-scroll` under the pointer
   * scrolls vertically. The overflow gating lives in `boardAutoScrollDelta`
   * (unit-pinned) so the loop can never scroll a non-overflowing axis.
   *
   * The loop deliberately writes NO React state — only scroll offsets. A React
   * write inside the drag is what aborted the native session (87748ad), so the
   * auto-scroll must stay a pure DOM side effect. It also never writes a drop
   * intent: scrolling re-runs the browser's hit-testing, which re-fires the
   * drag events the loop tracks, so the existing handlers stay the only source
   * of drop targets and the drop-band classification (385e4f9) is untouched. Torn down with the
   * drag, so drop/dragend/Escape all cancel it. */
  React.useEffect(() => {
    if (dragTaskId === null) return;
    const board = boardRef.current;
    if (!board) return;

    let pointer: { x: number; y: number } | null = null;
    // Capture phase: card and tree handlers stopPropagation, so a bubble-phase
    // listener would miss most of the drag.
    //
    // Track all three position-carrying drag events, not just `dragover`.
    // Chromium fires `dragover` only over targets that accepted the drag, and
    // fires no drag event at all while the pointer is stationary — so a
    // `dragover`-only input can go stale mid-gesture. Measured at a 900px
    // viewport: the last `dragover` landed exactly on the 60px band boundary
    // (dx=0) while the pointer kept moving 20px closer to the edge, and with
    // the drag held there the board never scrolled. `drag` rides on the drag
    // source and carries every pointer move regardless of what is under it;
    // `dragenter` fires whenever the hit-test target changes — together they
    // also cover drags whose source lives outside the board (detail-panel tree
    // rows), where `drag` never reaches this container.
    const TRACKED_DRAG_EVENTS = ["drag", "dragenter", "dragover"] as const;
    const trackPointer = (e: DragEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    for (const type of TRACKED_DRAG_EVENTS) {
      board.addEventListener(type, trackPointer, true);
    }

    let frame = 0;
    const step = () => {
      const p = pointer;
      if (p) {
        const boardRect = board.getBoundingClientRect();
        // Strip board: scroll the element that actually scrolls, on the
        // axis that actually overflows (R10 — the old unconditional
        // `scrollTop` write scrolls nothing on a board that never
        // overflows vertically).
        const { dx, dy } = boardAutoScrollDelta({
          canScrollX: board.scrollWidth > board.clientWidth,
          canScrollY: board.scrollHeight > board.clientHeight,
          pointerX: p.x,
          pointerY: p.y,
          left: boardRect.left,
          right: boardRect.right,
          top: boardRect.top,
          bottom: boardRect.bottom,
        });
        if (dx !== 0) board.scrollLeft += dx;
        if (dy !== 0) board.scrollTop += dy;
        // Vertical: only the lane the pointer is over scrolls.
        const scrollables = Array.from(
          board.querySelectorAll<HTMLElement>(".column-scroll"),
        );
        for (const el of scrollables) {
          const r = el.getBoundingClientRect();
          if (p.x < r.left || p.x > r.right) continue;
          const dy = dragAutoScrollDelta(p.y, r.top, r.bottom);
          if (dy !== 0) el.scrollTop += dy;
          break;
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frame);
      for (const type of TRACKED_DRAG_EVENTS) {
        board.removeEventListener(type, trackPointer, true);
      }
    };
  }, [dragTaskId]);

  /** Drop a pending dragstart visual update (the drag ended first). */
  function cancelDeferredDragStartVisuals() {
    if (dragStartVisualsRef.current === null) return;
    clearTimeout(dragStartVisualsRef.current);
    dragStartVisualsRef.current = null;
  }

  /** Publish the drag-source visuals one macrotask after `dragstart`.
   *
   * A React state update inside the `dragstart` dispatch is flushed
   * synchronously (discrete event), so the board re-renders while Chromium is
   * still initiating the native drag — drag-image capture and pointer grab
   * happen after the dispatch returns. The structural DOM mutations of that
   * re-render (empty child slots, column styles) race the initiation and abort
   * the session: `dragstart` → `dragend` a few pixels later with zero
   * dragenter/dragover/drop.
   *
   * The drag source is already registered synchronously in `dragTaskIdRef` and
   * the `dragSession` singleton — those are what every drag-path handler reads
   * — so the rendering state can safely land a tick later. */
  function deferDragStartVisuals(taskId: string) {
    cancelDeferredDragStartVisuals();
    dragStartVisualsRef.current = setTimeout(() => {
      dragStartVisualsRef.current = null;
      // The drag may have ended (or been replaced) before the macrotask ran.
      const active = dragTaskIdRef.current ?? dragSession.get();
      if (active !== taskId) return;
      setDragTaskId(taskId);
      // Leftover visuals from a previous session are cleared here too, so the
      // dragstart dispatch carries no React writes at all. A dragover that
      // landed in the meantime already owns the intent — never clobber it.
      if (dropIntentRef.current === null) {
        setDropIntent(null);
        setMakeChildTarget(null);
        setDragOver(null);
      }
    }, 0);
  }

  function handleDragStart(e: React.DragEvent, taskId: string) {
    if (!taskId) return;
    // Everything in this handler must stay synchronous AND free of React
    // writes: `dragTaskIdRef` + `dragSession` are the drag-source
    // registration, the rendering state is deferred (see
    // `deferDragStartVisuals`).
    dragTaskIdRef.current = taskId;
    dragSession.begin(taskId);
    // Reset drop intent — fresh start for each drag session
    dropIntentRef.current = null;
    // D1: Firefox requires setData() to initiate HTML5 drag. Guarded: some
    // environments expose no dataTransfer, and a throw here must not abort the
    // drag registration that already happened above.
    try {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", taskId);
    } catch {
      /* test environments may throw */
    }
    deferDragStartVisuals(taskId);
  }

  function handleDragOver(e: React.DragEvent, colId: string) {
    e.preventDefault();
    setDragOver(colId);
    dropIntentRef.current = { kind: "column", colId };
    setDropIntent(dropIntentRef.current);
    setMakeChildTarget(null);
  }

  function handleCardDragOver(e: React.DragEvent, taskId: string) {
    e.preventDefault();
    e.stopPropagation();
    // Resolve like handleDrop: a drag source may register only through the
    // session singleton (detail-panel tree rows never write the card ref),
    // and without the fallback the card never gets an intent.
    const dragging = dragTaskIdRef.current ?? dragSession.get();
    if (!dragging) return;
    const wrapperEl = e.currentTarget as HTMLElement;
    // RC1: classify against the card ARTICLE rect, not the wrapper.
    // The pill/indicator mounts inside the wrapper but outside the article,
    // so the article rect is immune to pill presence.
    // RC2: pin center while pill is showing — if makeChildTarget is
    // currently visible for this card, force zone='center' regardless
    // of actual cursor position.
    const pillVisible =
      makeChildTarget?.taskId === taskId && makeChildTarget?.isZone === false;
    const { zone } = classifyForDropIntent(wrapperEl, e.clientY, pillVisible);
    // Parentless task → link; already-parented task → reparent (the
    // single-parent rule rejects the link, not the move).
    const valid = canDropAsChild(filtered, dragging, taskId);

    if (zone === "center") {
      const task = filtered.find((t) => t.id === taskId);
      dropIntentRef.current = {
        kind: "card",
        taskId,
        // center intent: no position/edgeZone needed
      };
      setDropIntent(dropIntentRef.current);
      if (valid) {
        setMakeChildTarget({ taskId, title: task?.title ?? "", isZone: false });
      } else {
        setMakeChildTarget(null);
      }
    } else {
      // Edge → reorder intent
      const position: "before" | "after" = zone === "top" ? "before" : "after";
      dropIntentRef.current = {
        kind: "card",
        taskId,
        position,
        edgeZone: zone,
      };
      setDropIntent(dropIntentRef.current);
      setMakeChildTarget(null);
    }
  }

  function handleChildrenZoneDragOver(e: React.DragEvent, parentId: string) {
    e.preventDefault();
    e.stopPropagation();
    // Same session fallback as handleCardDragOver — session-only drag sources
    // would otherwise leave the children zone (the make-child affordance) inert.
    const dragging = dragTaskIdRef.current ?? dragSession.get();
    if (!dragging) return;
    const valid = canDropAsChild(filtered, dragging, parentId);
    const task = filtered.find((t) => t.id === parentId);
    // Zone intent overwrites any card intent (single ref, no cross-nulling)
    dropIntentRef.current = { kind: "zone", parentId };
    setDropIntent(dropIntentRef.current);
    if (valid) {
      setMakeChildTarget({
        taskId: parentId,
        title: task?.title ?? "",
        isZone: true,
      });
    } else {
      setMakeChildTarget(null);
    }
  }

  function handleChildrenZoneDragLeave(e: React.DragEvent) {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as HTMLElement).contains(related)) return;
    // Leaving zone entirely — do NOT null the intent here; the column gap
    // handler or the card handler will overwrite it on next dragover.
    setMakeChildTarget(null);
  }

  function handleDrop(e: React.DragEvent, colId: TaskStatus, colTasks: Task[]) {
    e.preventDefault();
    setDragOver(null);
    // Single ref consume: read once, act once.
    const intent = dropIntentRef.current;
    // Tree rows begin the dragSession without touching the card ref —
    // prefer the ref, fall back to the session so row drags resolve.
    const dragging = dragTaskIdRef.current ?? dragSession.get();
    try {
      if (!dragging) return;

      if (intent?.kind === "tree-row" && intent.targetId && intent.parentId) {
        if (dragging === intent.targetId) return;
        // Self/descendant guard — mirrors the detail-panel drop handler.
        // Same-parent reorder always passes (parent is neither self nor child).
        if (!canReparent(tasks, dragging, intent.parentId)) return;
        const curParent = getParent(tasks, dragging)?.id ?? null;
        if (curParent === intent.parentId) {
          onTreeReorder?.(
            dragging,
            intent.targetId,
            intent.position ?? "after",
            intent.parentId,
          );
        } else {
          onTreeReparent?.(
            dragging,
            intent.parentId,
            intent.targetId,
            intent.position,
          );
        }
        return;
      }

      if (intent?.kind === "zone" && intent.parentId) {
        if (intent.fromTree) {
          // Tree-row center drop — reparent under the hovered row's task.
          // Use canReparent (allows existing parents) instead of targetValid.
          if (canReparent(tasks, dragging, intent.parentId)) {
            onTreeReparent?.(dragging, intent.parentId);
            return;
          } else {
            // D2: not reparentable — fall through to fallback (no-op) rather
            // than silently returning.
          }
        } else if (onLinkChild) {
          // Card-zone drop — link a parentless task as a child, otherwise
          // reparent the already-parented task (single-parent rule rejects
          // the link, not the move — this is how a nested child is dragged
          // back to a root/ancestor card).
          const freshValid = targetValid(tasks, dragging, intent.parentId);
          if (freshValid) onLinkChild(dragging, intent.parentId);
          else if (canReparent(tasks, dragging, intent.parentId))
            onTreeReparent?.(dragging, intent.parentId);
          return;
        }
      }

      if (intent?.kind === "card" && intent.taskId) {
        if (!intent.position && onLinkChild) {
          // center → make-child (re-validate against UNFILTERED tasks — fixes E1).
          // Falls back to reparent for an already-parented task.
          const freshValid = targetValid(tasks, dragging, intent.taskId);
          if (freshValid) onLinkChild(dragging, intent.taskId);
          else if (canReparent(tasks, dragging, intent.taskId))
            onTreeReparent?.(dragging, intent.taskId);
          return;
        }
        if (intent.position && onReorder) {
          // edge → reorder
          const targetIndex = colTasks.findIndex((t) => t.id === intent.taskId);
          let beforeId: string | null = null;
          let afterId: string | null = null;
          if (intent.position === "before") {
            afterId = intent.taskId;
            beforeId = targetIndex > 0 ? colTasks[targetIndex - 1].id : null;
          } else {
            beforeId = intent.taskId;
            afterId =
              targetIndex < colTasks.length - 1
                ? colTasks[targetIndex + 1].id
                : null;
          }
          onReorder(dragging, colId, beforeId, afterId);
          return;
        }
      }

      // Fallback: dropped on column background → append to bottom
      onDrop(dragging, colId);
    } finally {
      // A drop is terminal: release the drag context on EVERY path. A guard
      // that rejects the drop, or a callback that throws, must never leave the
      // board holding a live drag session.
      dropIntentRef.current = null;
      setDropIntent(null);
      setMakeChildTarget(null);
      dragTaskIdRef.current = null;
      cancelDeferredDragStartVisuals();
      setDragTaskId(null);
      dragSession.end();
      clearDragDomState();
    }
  }

  function handleDragEnd() {
    dragTaskIdRef.current = null;
    cancelDeferredDragStartVisuals();
    setDragTaskId(null);
    setDragOver(null);
    dropIntentRef.current = null;
    setDropIntent(null);
    setMakeChildTarget(null);
    dragSession.end();
  }

  /** Tree-row intent writer — overwrites the single ref; row/tree handlers
   * stopPropagation so handleCardDragOver never fights the tree intent.
   * The card pill is suppressed while a tree intent is active (the tree
   * shows its own insertion line / row highlight instead). */
  function handleTreeIntent(intent: DropIntent | null) {
    dropIntentRef.current = intent;
    setDropIntent(intent);
    setMakeChildTarget(null);
  }

  /** Row dragstart mirror — tree rows are not cards, so they set the board
   * drag source explicitly (ref + session synchronously, rendering state
   * deferred — same rule as `handleDragStart`). */
  function handleTreeRowDragStart(e: React.DragEvent, childId: string) {
    if (!childId) return;
    dragTaskIdRef.current = childId;
    dragSession.begin(childId);
    dropIntentRef.current = null;
    // D1: Firefox requires setData() to initiate HTML5 drag. Guarded so an
    // absent dataTransfer cannot abort the registration done above.
    try {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", childId);
    } catch {
      /* test environments may throw */
    }
    deferDragStartVisuals(childId);
  }

  {
    /* Group all tasks by root: a child is rendered ONLY as a row inside its
       parent's card, never as a standalone card in its own status column.
       OWNER DECISION: a child belongs to its parent on the board — the
       relationship is the only place a child appears. Its verify verdict shows
       on its child row (ChildRow), not on a card of its own. */
  }
  const { standalone: allStandalone } = React.useMemo(
    () => groupTasksByRoot(filtered, compareTaskOrder),
    [filtered],
  );

  {
    /* Column child counts (f2bef66a): a child belongs to its parent's
       column — the board renders it only inside the parent's card — so
       each header accounts for the descendants of the column's own cards,
       regardless of the children's own status. A parent in Review with 3
       children of any status contributes 3 to the Review header
       ("Review 1 3"). A child whose parent sits in another column is
       counted there, NOT in the child's own status column: the count
       follows where the row renders, so the header always reconciles with
       the board's own rendering. Computed from `filtered` (the same data
       the board already holds — no second fetch). When zero for a column,
       the header renders exactly as before. */
  }
  const childCountByStatus = React.useMemo(
    () => countChildrenByColumn(filtered, allStandalone),
    [filtered, allStandalone],
  );

  return (
    <>
      {/* MOBILE-KANBAN M1: the phone lane toggle. Portaled into the Header's
          slot (the Header cannot know the lanes; the board cannot reach up
          into the header without this). Desktop never renders it — `isPhone`
          is false and kanban.css hides the slot at >=768px anyway. */}
      {isPhone && laneToggleHost && activeCol
        ? createPortal(
            cols.map((col) => {
              const count = isLoading
                ? null
                : col.id === "done" && doneTotal != null
                  ? doneTotal
                  : allStandalone.filter((t) => t.status === col.id).length;
              const selected = col.id === activeCol.id;
              return (
                <button
                  key={col.id}
                  type="button"
                  className={`kb-lane-pill${
                    selected ? " kb-lane-pill--active" : ""
                  }`}
                  data-status={col.id}
                  aria-pressed={selected}
                  onClick={() => setActiveLaneId(col.id)}
                >
                  <span
                    className="kb-lane-pill-dot"
                    style={{ background: col.color }}
                  />
                  <span className="kb-lane-pill-label">{col.label}</span>
                  {count === null ? null : (
                    <span className="kb-lane-pill-count">{count}</span>
                  )}
                </button>
              );
            }),
            laneToggleHost,
          )
        : null}
      <main
        id="kanban-board"
        ref={boardRef}
        // Owner reversal of s5dfufqs: the board owns the horizontal scroll —
        // overflow/nowrap live on `#kanban-board` in kanban.css (auto x,
        // hidden y, wide 320px lane floor).
        className="flex-1 flex"
        style={{
          padding: "16px 20px",
          gap: 16,
          // Reserve the panel's width so the board's box is exactly the visible
          // band — see `rightInset`. Undefined (not 0) so the wide case where no
          // inset is needed renders byte-identically to before.
          marginRight: rightInset || undefined,
        }}
        onDragEnd={handleDragEnd}
      >
        {renderedCols.map((col) => {
          const colTasks = isLoading
            ? []
            : allStandalone.filter((t) => t.status === col.id);
          const nestedCount = isLoading
            ? 0
            : (childCountByStatus.get(col.id) ?? 0);

          // Done column: most-recently-modified first (e35p3cfeofp3zoivi7og8ivq).
          // sortKey order reflects manual drags, not recency, so sort the
          // done lane by updatedAt desc; other lanes keep compareTaskOrder.
          const displayTasks =
            col.id === "done"
              ? [...colTasks].sort(compareDoneOrder)
              : colTasks;

          return (
            <KanbanColumn
              key={col.id}
              col={col}
              tasks={displayTasks}
              nestedCount={nestedCount}
              allTasks={filtered}
              isLoading={isLoading}
              liveActivities={liveActivities}
              /* Highlight the column while its background is hovered. A card or
                 children-zone intent suppresses it so the card-level indicator
                 shows instead; a "column" intent (set by handleDragOver) must
                 NOT suppress it — that regressed the highlight after the
                 drop-intent rewrite. */
              isDragOver={
                dragOver === col.id &&
                dropIntent?.kind !== "card" &&
                dropIntent?.kind !== "zone"
              }
              onDragOver={(e) => handleDragOver(e, col.id)}
              onDrop={(e) => handleDrop(e, col.id, colTasks)}
              onDragLeave={(e) => {
                const related = e.relatedTarget as Node | null;
                if (
                  related &&
                  (e.currentTarget as HTMLElement).contains(related)
                )
                  return;
                setDragOver(null);
                // Do NOT null dropIntentRef here — the drop must consume it.
              }}
              onStatusChange={(taskId, nextStatus) =>
                onDrop(taskId, nextStatus)
              }
              onAddTask={() => onOpenPanel(null, "details", col.id)}
              onOpenTask={onOpenPanel}
              onDragStart={handleDragStart}
              onCardDragOver={handleCardDragOver}
              onChildrenZoneDragOver={handleChildrenZoneDragOver}
              onChildrenZoneDragLeave={handleChildrenZoneDragLeave}
              dropIntent={dropIntent}
              makeChildTarget={makeChildTarget}
              isDragging={dragTaskId !== null}
              treeIntent={dropIntent}
              onTreeIntent={handleTreeIntent}
              onTreeRowDragStart={handleTreeRowDragStart}
              currentUserId={currentUserId}
              onToggleExpanded={onToggleExpanded}
              onDetach={onDetach}
              footer={columnFooter?.(col.id) ?? null}
              doneTotal={doneTotal}
              boardActivity={boardActivity}
              sendToAgent={sendToAgent}
            />
          );
        })}
      </main>

      {/* Custom horizontal scrollbar */}
      <div
        id="kanban-scroll-track"
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: 6,
          background: "transparent",
          zIndex: 40,
          pointerEvents: "none",
        }}
      >
        <div
          id="kanban-scroll-thumb"
          ref={thumbRef}
          style={{
            position: "absolute",
            top: 1,
            height: 4,
            borderRadius: 2,
            background: "var(--t-border-faint)",
            cursor: "pointer",
            pointerEvents: "auto",
            transition: "background 0.15s",
            opacity: 0,
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLDivElement).style.background =
              "var(--t-text-body)";
          }}
          onMouseLeave={(e) => {
            if (
              !(e.currentTarget as HTMLDivElement).classList.contains(
                "dragging",
              )
            )
              (e.currentTarget as HTMLDivElement).style.background =
                "var(--t-border-faint)";
          }}
        />
      </div>
    </>
  );
}

interface ColumnProps {
  col: Column;
  tasks: Task[];
  /** Descendants owned by this column's cards (any status) — the header
      count stays root-only (tasks.length) and this drives the separate
      visible nested hint + hover title so nothing is silently hidden.
      0/undefined renders the header exactly as before. */
  nestedCount?: number;
  allTasks: Task[];
  isLoading?: boolean;
  liveActivities?: Map<string, LiveActivity>;
  isDragOver: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onStatusChange: (taskId: string, nextStatus: TaskStatus) => void;
  onAddTask: () => void;
  onOpenTask: (task: Task, tab?: "details" | "comments" | "files") => void;
  onDragStart: (e: React.DragEvent, taskId: string) => void;
  onCardDragOver: (e: React.DragEvent, taskId: string) => void;
  onChildrenZoneDragOver: (e: React.DragEvent, parentId: string) => void;
  onChildrenZoneDragLeave: (e: React.DragEvent) => void;
  /** Single drop-intent — all visual states derived from this. */
  dropIntent: DropIntent | null;
  /** Tree-row intent — same single ref, forwarded to card trees. */
  treeIntent: DropIntent | null;
  onTreeIntent: (intent: DropIntent | null) => void;
  onTreeRowDragStart: (e: React.DragEvent, childId: string) => void;
  makeChildTarget: { taskId: string; title: string; isZone: boolean } | null;
  /** True while a card drag is active — fit-screen hiding is suspended. */
  isDragging?: boolean;
  /** Current user's id — drives the per-user unread dot and expanded state. */
  currentUserId?: string;
  /** Persists a card's expand/collapse choice for the current user. */
  onToggleExpanded?: (taskId: string, expanded: boolean) => void;
  /** Unlink a child from its parent — forwarded from the board into each card. */
  onDetach?: (taskId: string) => void;
  /** Optional footer rendered LAST inside `.column-scroll` (after the last
      card / overflow chip). Null/undefined renders nothing. */
  footer?: React.ReactNode;
  /**
    * Server-known Done total (tickets mqd8syq9, d2zka3bd) — forwarded from
   * the board's `doneTotal` prop. When a finite number, the Done header
   * reads `Done · N` (replacing the `Done · shown` count and the separate
   * nested hint for this column) and the bottom line reads `+N more` with
   * N = total − rendered-on-screen. Both read this ONE prop — never a
   * second query. Absent keeps legacy output.
   */
  doneTotal?: number | null;
  /**
   * Board-scoped activity snapshot (mock #5a) — forwarded from the board
   * into each card's single activity line (per-card lookup, one read).
   */
  boardActivity?: BoardCardActivity | null;
  /** Send→agent endpoints (mock #5b), forwarded into each card's button. */
  sendToAgent?: {
    endpoint: string;
    subscribersEndpoint: string;
    headers?: Record<string, string>;
  };
}

function KanbanColumn({
  col,
  tasks,
  nestedCount = 0,
  allTasks,
  isLoading,
  liveActivities,
  isDragOver,
  onDragOver,
  onDrop,
  onDragLeave,
  onStatusChange,
  onAddTask,
  onOpenTask,
  onDragStart,
  onCardDragOver,
  onChildrenZoneDragOver,
  onChildrenZoneDragLeave,
  dropIntent,
  treeIntent,
  onTreeIntent,
  onTreeRowDragStart,
  makeChildTarget,
  isDragging,
  currentUserId,
  onToggleExpanded,
  onDetach,
  footer,
  doneTotal,
  boardActivity,
  sendToAgent,
}: ColumnProps) {
  // Tickets mqd8syq9 + d2zka3bd: the single count source for the Done
  // column. Header (`Done · N`) and bottom line (`+N more`, N = total −
  // rendered) both derive from this one number — the host fetches it once
  // (it arrives on the done list response) and shares it. N never changes
  // for the same response.
  const doneTotalKnown =
    col.id === "done" &&
    typeof doneTotal === "number" &&
    Number.isFinite(doneTotal) &&
    doneTotal >= 0;
  const [addHovered, setAddHovered] = React.useState(false);
  // B3: fit-screen — stable declarative overflow handling. The scroll
  // container height is observed; cards are never mutated imperatively.
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [colHeight, setColHeight] = React.useState(0);
  const [cardH, setCardH] = React.useState(0);
  React.useEffect(() => {
    // Owner rule: fit-to-screen applies to the done lane only. Other lanes
    // render all tasks with native scrolling and need no measurement.
    if (col.id !== "done") return;
    const el = scrollRef.current;
    if (!el) return;
    setColHeight((prev) => (prev === el.clientHeight ? prev : el.clientHeight));
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setColHeight((prev) =>
          prev === el.clientHeight ? prev : el.clientHeight,
        );
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);
  React.useEffect(() => {
    if (col.id !== "done") return;
    if (isDragging || isLoading || tasks.length === 0) return;
    const raf = requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (!el) return;
      const first = el.querySelector("[data-task-id]") as HTMLElement | null;
      if (!first || first.offsetHeight <= 0) return;
      setCardH((prev) =>
        prev === first.offsetHeight ? prev : first.offsetHeight,
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [tasks.length, isDragging, isLoading]);

  const dotClass = col.id === "in-progress" ? "sd-inprogress" : `sd-${col.id}`;

  // Whether this lane reserves the leading slot width, computed ONCE for the lane
  // (8545aeca). A lane where no card draws a mark reserves nothing, so no empty
  // gutter appears before its titles; a lane that draws marks reserves for every
  // card in it, which is what keeps their titles aligned (b0545910).
  const reserveLeadingSlot = React.useMemo(
    () =>
      laneReservesLeadingSlot(tasks, {
        laneId: col.id,
        currentUserId,
      }),
    [tasks, col.id, currentUserId],
  );

  // DONE_LIMIT is only a fallback cap for the done lane before measurement
  // arrives. Once measured, the done lane fits to the real screen height.
  const DONE_LIMIT = 10;
  const isDone = col.id === "done";
  const measured =
    isDone && cardH > 0 && colHeight > 0 && !isDragging && !isLoading;
  const fitCount = measured
    ? doneLaneFitCount(colHeight, cardH)
    : DONE_LIMIT;
  // Owner rule: only the done lane fits to screen; every other lane renders
  // all tasks with normal scrolling.
  const visibleTasks = isDone ? tasks.slice(0, fitCount) : tasks;
  // Ticket d2zka3bd: the bottom line counts what is NOT on screen against
  // the server-known total (N = total − rendered cards), not just the fit
  // cut — so a capped lane reads `+1946 more`, never a `shown X of N` line.
  const overflow = doneTotalKnown
    ? doneHiddenCount(visibleTasks.length, doneTotal as number)
    : tasks.length - visibleTasks.length;

  return (
    <section
      className="board-column"
      data-column-id={col.id}
      style={{
        ...(isDragOver
          ? {
              outline: `2px solid ${col.color}55`,
              outlineOffset: -2,
              background: col.accent,
              boxShadow: `0 0 12px ${col.color}22`,
              transition: "background 0.15s, box-shadow 0.15s, outline 0.15s",
            }
          : {
              transition: "background 0.15s, box-shadow 0.15s, outline 0.15s",
            }),
        borderRadius: 8,
      }}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Column header */}
      <div
        className="column-header"
        style={{
          background: col.accent,
          borderColor: `color-mix(in srgb, ${col.color} 30%, transparent)`,
        }}
      >
        <div className={`status-dot ${dotClass}`} />
        <span
          data-role="column-count"
          data-nested-count={
            !doneTotalKnown && nestedCount > 0 ? nestedCount : undefined
          }
          /* Hover title keeps the numbers reconcilable (owner lane
             f2bef66a): the VISIBLE number is the root-card count only;
             the title states the full breakdown (total = cards + the
             column's owned nested children) for every column at zero
             layout cost. The separate [data-role="nested-hint"] chip
             beside it is the discoverable visible affordance — the title
             alone would be invisible. */
          title={
            !doneTotalKnown && !isLoading && nestedCount > 0
              ? `${tasks.length + nestedCount} tasks in ${col.label}: ${tasks.length} shown as cards, ${nestedCount} nested inside parent cards in this column`
              : undefined
          }
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: col.id === "done" ? `${col.color}b3` : col.color,
          }}
        >
          {doneTotalKnown
            ? `${col.label} · ${doneTotal}`
            : (<>{col.label}{isLoading ? "" : ` · ${tasks.length}`}</>)}
        </span>
        {!doneTotalKnown && !isLoading && nestedCount > 0 ? (
          <span
            data-role="nested-hint"
            data-nested-count={nestedCount}
            title={`${tasks.length + nestedCount} tasks in ${col.label}: ${tasks.length} shown as cards, ${nestedCount} nested inside parent cards in this column`}
            aria-label={`${nestedCount} tasks nested inside parent cards in this column`}
            /* Minimal by request (93f10f06): just the count next to the ⇳
               mark — no pill, no border, no padding, no word. The
               explanation stays in the title and aria-label, which cost zero
               layout but keep the number readable on hover and to a screen
               reader. */
            style={{
              fontSize: 10,
              color: "var(--t-text-faint)",
              lineHeight: "16px",
              whiteSpace: "nowrap",
              marginLeft: 4,
            }}
          >
            {`\u21B3 ${nestedCount}`}
          </span>
        ) : null}
        <span style={{ marginLeft: "auto" }} />
        <button
          type="button"
          title={`Add task to ${col.label}`}
          style={{
            width: 20,
            height: 20,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 4,
            border: "none",
            background: "transparent",
            color: addHovered ? col.color : "var(--t-text-body)",
            cursor: "pointer",
            transition: "color .15s",
            padding: 0,
          }}
          onMouseEnter={() => setAddHovered(true)}
          onMouseLeave={() => setAddHovered(false)}
          onClick={onAddTask}
        >
          <Plus style={{ width: 14, height: 14 }} />
        </button>
      </div>

      {/* Cards.
          Owner rule (43f03542): while ANY board drag is in flight the done
          lane hides its cards and shows the drop hint instead — "drop here
          to mark as done". The <section> above keeps its onDragOver/onDrop
          handlers, so the hint box is itself a valid drop zone into done;
          dropping anywhere else (or cancelling → dragend) clears
          `dragTaskId`, which restores the cards. */}
      <div className="column-scroll" data-status={col.id} ref={scrollRef}>
        {isDone && isDragging ? (
          <div
            data-done-drop-hint
            role="status"
            aria-label="Drop here to mark as done"
            className={
              isDragOver
                ? "done-drop-hint done-drop-hint--active"
                : "done-drop-hint"
            }
          >
            Drop here to mark as done
          </div>
        ) : isLoading ? (
          Array.from({ length: SKELETON_COUNT }).map((_, i) => (
            <SkeletonCard key={i} />
          ))
        ) : tasks.length === 0 ? (
          <div
            className="kb-empty-column"
            style={{
              border: "1px dashed var(--t-border-faint)",
              borderRadius: 8,
              padding: "10px 8px",
              fontSize: 11,
              color: "var(--t-text-faint)",
              textAlign: "center",
            }}
          >
            No tasks in {col.label.toLowerCase()}.
          </div>
        ) : (
          <>
            {visibleTasks.map((task) => {
              const isCardTarget =
                dropIntent?.kind === "card" && dropIntent.taskId === task.id;
              const isCenterTarget = isCardTarget && !dropIntent!.position;
              const isBlockedTarget = isCenterTarget && !makeChildTarget;
              const isZoneTarget =
                dropIntent?.kind === "zone" && dropIntent.parentId === task.id;
              const isReorderTarget = isCardTarget && dropIntent!.position;
              return (
                <div
                  key={task.id}
                  style={{ position: "relative" }}
                  onDragOver={(e) => onCardDragOver(e, task.id)}
                  className={
                    isCenterTarget
                      ? "dnd-drop-center"
                      : isBlockedTarget
                        ? "dnd-drop-blocked"
                        : isZoneTarget
                          ? "dnd-zone-hover"
                          : undefined
                  }
                >
                  {isReorderTarget && dropIntent!.position === "before" && (
                    <div
                      style={{
                        height: 2,
                        borderRadius: 1,
                        background: col.color,
                        margin: "2px 0",
                      }}
                    />
                  )}
                  <TaskCard
                    task={task}
                    col={col}
                    liveActivity={liveActivities?.get(task.id)}
                    allTasks={allTasks}
                    onOpen={onOpenTask}
                    onOpenChild={onOpenTask}
                    onDragStart={onDragStart}
                    isDragging={isDragging}
                    // Not gated on isDragging: a session-only drag source (the
                    // detail panel's tree rows) never sets dragTaskId, so the
                    // gate would make the zone swallow every dragover without
                    // ever resolving a drop. The handler guards itself.
                    onChildrenZoneDragOver={(e) =>
                      onChildrenZoneDragOver(e, task.id)
                    }
                    onChildrenZoneDragLeave={
                      isDragging ? onChildrenZoneDragLeave : undefined
                    }
                    treeIntent={treeIntent}
                    onTreeIntent={onTreeIntent}
                    onTreeRowDragStart={onTreeRowDragStart}
                    onDetach={onDetach}
                    currentUserId={currentUserId}
                    onToggleExpanded={onToggleExpanded}
                    reserveLeadingSlot={reserveLeadingSlot}
                    // Hover advance (302e9cab): the column's status-change
                    // path IS the drop path (board maps it to onDrop), so the
                    // control reuses the drag-and-drop write path verbatim.
                    // The chevron tint comes from the DESTINATION lane's
                    // color, resolved from the single COLUMNS source.
                    onAdvanceTask={onStatusChange}
                    advanceColor={
                      COLUMNS.find((c) => c.id === nextLaneStatus(col.id))?.color
                    }
                    sendToAgent={sendToAgent}
                    cardActivity={boardActivity?.entries.get(task.id)}
                  />
                  {isReorderTarget && dropIntent!.position === "after" && (
                    <div
                      style={{
                        height: 2,
                        borderRadius: 1,
                        background: col.color,
                        margin: "2px 0",
                      }}
                    />
                  )}
                  {/* Make-child pill — appears below the card. Suppressed
                      while a tree intent is active (the tree shows its own
                      insertion line / row highlight) and null-guarded so an
                      invalid center target can never crash the render. */}
                  {isCenterTarget &&
                    makeChildTarget &&
                    dropIntent?.kind !== "tree-row" && (
                      <div
                        className="dnd-make-child-pill"
                        role="status"
                        aria-label={`Make child of ${makeChildTarget.title}`}
                      >
                        ↳ Make child of &ldquo;{makeChildTarget.title}&rdquo;
                      </div>
                    )}
                </div>
              );
            })}
            {overflow > 0 && (
              <div
                data-fit-chip
                style={{
                  background: "var(--t-card)",
                  border: "2px dashed var(--t-border-faint)",
                  borderRadius: 10,
                  padding: "11px 13px",
                  fontSize: 12,
                  color: "var(--t-text-body)",
                  textAlign: "center",
                  lineHeight: 1.4,
                  opacity: 0.7,
                }}
              >
                +{overflow} more
              </div>
            )}
          </>
        )}
        {/* Optional per-column footer (columnFooter prop): rendered LAST
            inside the scroll area, after the last card / overflow chip —
            never above the board. Null renders nothing. */}
        {footer ?? null}
      </div>
    </section>
  );
}
