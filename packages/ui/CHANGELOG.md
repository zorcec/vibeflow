# @vibeflow-tools/ui

## 0.7.0

### Minor Changes

- 3d72964: The board header can show the board's front door.

  If your board names a front-door agent, the header shows one chip for it — the agent's name and a presence dot — and clicking it opens that agent's chat. A board that has not chosen one shows the header it always had: no chip, and no agent invented to fill the gap.

  Presence has three states: online, offline, and unknown while the first roster read is still in flight, so a slow load never flashes a live agent as offline. A front door named only in config has no role, and the chip stays quiet about it.

- 82bbadd: Chat state: one minimal activity status line.

  The chat now says what the agent is doing without adding noise: one small status line above the composer, driven only by the stream ("thinking", "reading file…", "running a command…", "writing…", "waiting for approval"). Idle renders the same reserved slot empty and still — no fake animation, no layout shift — and the transcript's tool runs and reasoning markers no longer pulse on their own, so only one moving indicator exists at a time. The dots stop animating under `prefers-reduced-motion`.

- 007688d: Images pasted into a chat now reach the agent.

  The image bytes travel with the message, once: up to three images per message (`png`, `jpeg` or `webp`, about 1 MB each) through the connection the board already has — no upload store, no signed URL, no second fetch that can fail. The board enforces the caps, keeps the bytes out of the transcript replay, hands them to the harness, and the agent receives the image itself, so you can show a screenshot instead of describing it.

- 2ac73ac: Chat: the delivery status sits inline with the user message, and the user bubble is darker.

  The sent / delivered / read ticks used to sit in their own footer row under the text, adding a line of height to every user message. They now trail the last text line inside the message, with the hover status word floating above the ticks so it never re-wraps the message. The tick meanings are unchanged, and screen readers still announce `Message status: …`. The user bubble is now a clear accent-tinted bubble in both themes (11.5:1 text contrast in dark, 10.1:1 in light) instead of a near-invisible wash.

- 812a617: Agent chat messages show sent / delivered / read ticks.

  A line you send in an agent chat now carries WhatsApp-style delivery ticks on your message: one tick = sent (the board accepted the line), two ticks = delivered (the agent's harness took it), two accent-blue ticks = read (the harness has seen it). Hovering the message reveals the status word, and the tick carries the status for screen readers.

  Status is never guessed by the page. The board writes `sent` when it stores your line and `delivered` / `read` only when the harness acknowledges it; a harness that does not acknowledge leaves the line at one tick. Receipts are part of the chat history, so reconnecting or reloading shows the same ticks.

- c4adb01: The header's Watching badge is removed — the Team panel is the roster.

  The badge ("Watching N", with a popover listing every follower) was built when the roster lived nowhere else. The board now has a **Team** button in the same header that opens the Team panel: the agents, their presence, harness, notify state, plus add / promote / remove / chat. Keeping both meant two answers to one question in one header, so the thinner one is gone: no badge, no popover, and no subscribers poll from the header.

  What that changes for a board with **no chosen front door**: the header shows no agent chip at all instead of falling back to the Watching list. The roster is one click away in the Team panel on every board, and the header never invents an agent to fill the slot.

  Two smaller consequences:

  - A chat target is a **board agent**, so a raw feed follower with no registry row (`notifications --follow`, or a pi session attaching under a per-process alias) is no longer clickable anywhere in the UI. `vibeflow agents add --name <name>` (or attaching under `VIBEFLOW_ACTOR=<name>`) is what makes such a session a chat target.
  - The free-text `vibeflow agents status` line was only ever painted by that popover. The write still works; nothing on the board renders it.

- 2edabaa: The local board gets the Team panel — and a local team of one orchestrator + one worker.

  The panel already existed on a linked board; a local board only had the roster popover. The local board now renders the same shared Team panel from a new header **Team** button: agents, presence, harness, notify, model, notification filter, chat, promote and remove — the same acts in the same panel.

  **The local cap: `LOCAL_TEAM_FULL`.** A local board runs one orchestrator + one worker. A third agent is refused by the board itself with `LOCAL_TEAM_FULL` (409); the message names the cap and the way out — remove a row, or run a bigger team on a linked board.

  **Existing teams are grandfathered.** The cap refuses a NEW addition only: a registry that already holds three agents keeps all three, lists all three and refuses a fourth. Nothing is ever deleted or hidden by the cap.

- 5b43047: The agent chat says how many tickets are queued for that agent.

  When you open an agent's chat, the panel's header now states `Queued N tickets` when the board has work waiting for it — the tickets assigned to that agent that are still `todo`. An agent with nothing queued shows nothing: there is no "Queued 0 tickets", because the absence of the line is the honest state.

  `in-progress` is deliberately not counted — a ticket already being worked on is not queued — and neither are `review`, `done` or `backlog`.

- 893ac43: The Team panel shows a live, honest per-agent status: working, available or unavailable.

  The board pings each attached agent over the existing stream socket (about every 10-15 s, jittered) and timestamps each pong; the harness answers `pong`. `working` is derived from stream activity (an active turn or running tool), `available` means attached and answering pings, and `unavailable` means no pong for three intervals (about 36 s) or a closed socket — the registry row stays listed. Attaching also reconciles the registry: an authenticated attach guarantees a Team panel row. `agents list --json` carries the same `status` field as the panel.

- 698665b: The Team panel lists live sessions that have no registry row.

  A pi session attached under an alias (`pi-1479`) registers nothing by design — an alias names this process, a name names an agent — so the roster never had a row for it, and since the header's Watching badge was deleted there was nowhere a human could see it or open its chat. The Team panel now has a **Live sessions** section for exactly those sockets: the name, the harness/pid when the board reports them, an explicit _unregistered session_ label, and the same chat entry a row offers.

  Two lists, one entry per name: an agent that HAS a row is still shown once, as a row, and the section disappears when every live socket has a row. Nothing is written — presence stays computed at read time — and a closed panel reads no roster at all.

- beca4e3: The Team panel shows and edits each agent's model.

  Every agent row now carries its harness model override, or the word `default` when the agent uses the harness default, and clicking it opens a small inline editor with Set and Clear. A blank or unusable value is refused with `AGENT_MODEL_INVALID` and leaves the row's model untouched; clearing sends `null` and returns the agent to the harness default. The same value is readable from the agents API and CLI, and the agent's next chat spawn uses it.

### Patch Changes

- ae22666: The board's agent list only offers agents that can actually answer.

  A follower whose stream socket is gone stays registered for up to 90 seconds, and its row used to stay in the watching list after that — looking like a live target for a click that could only fail. The list now shows agents that are streaming, the badge counts them, and any hidden follower is still accounted for ("N not streaming", with the agents named in the tooltip).

  The chat panel's stylesheet is also published as a package entry point (`@vibeflow-tools/ui/chat-panel.css`) so a host rendering `ChatPanel` itself can load the one source of its rules instead of shipping an unstyled panel.

- 102caa0: Every action in a task card's cluster is now the same control.

  The copy-id pill, the advance-to-next-lane chevron and the send-to-agent trigger each carried their own box, colour, hover well and focus ring, so three controls with the same intent read as three different widgets. They now share one look: the same 22 px in-flow box, faint glyph, lit hover well, one focus ring, the same reveal on card hover (opacity only — never a layout shift, always reachable by Tab), the same visible-and-tappable branch on touch, and the same suppression mid-drag. The detail panel's header twin keeps the look without the reveal.

- 1e65a78: The board chat now has a thinking pulse, docks on the right, and scrolls a long transcript.

  - While the model reasons, the chat shows an animated "thinking" indicator again; it ends as soon as text or a tool call follows.
  - The chat panel docks on the right edge of the board inside the board row. Its height is bounded by that row and the transcript list scrolls vertically instead of the panel growing past the viewport and being cut off. Opening a chat dismisses the floating Team roster so it cannot cover the dock.

- d65479c: The board chat dock no longer hides behind overlay panels, and switching agents ends the previous chat.

  - With a chat docked open on the right, the task detail and activity panels now sit to the left of the dock instead of covering it.
  - Opening another agent's chat while one is already open closes the previous chat first, so its session ends instead of staying alive behind the new one.

- 67d13f5: A message you sent shows the images you pasted with it.

  The transcript renders them as small thumbnails inside your own bubble — wrapped, one click to enlarge in a lightbox, Escape or × to close — so what you attached is still visible after the composer has cleared. Only image types are drawn, and a thumbnail whose file fails to load removes itself instead of leaving a hole.

- eaf4d5a: The chat panel's chrome steps out of the way of the reply.

  Tool calls are one muted line with a dot that turns green when the call finished — no card, no border, no fill — and their arguments are one click away. The thinking indicator is three hairline dots with nothing around them, so it costs the transcript no space and disappears the moment text arrives.

  A pasted image is part of the composer rather than a sticker over it: the attachment strip sits below the field, and each chip holds its own thumbnail with the remove control inside it.

- bede778: A chat panel remembers what was said.

  Closing the panel and opening the agent again shows the conversation instead of an empty window, and reloading the page keeps it: the transcript is cached per agent for the life of the tab, so it never leaves the machine and never outlives the browser session. An earlier conversation stays above a newly opened one, and a browser where storage is full or disabled degrades to the previous behaviour instead of breaking the panel.

- 715b327: `ChatPanel` gains three streaming primitives for chat hosts: an optional `thinking` prop that shows the animated pulsing-dots indicator while the host waits on the agent, a view-only hint that replaces the dead send button when the panel is disabled ("view only — the agent accepts no input here"), and markdown replies — message text and streaming text render a safe subset (bold, italic, inline code, fenced code blocks, lists, links) parsed to React elements with no HTML passthrough, so HTML-looking input always renders as literal text.
- 67c4f72: The copy-id pill works in the detail panel again, and a refused copy says so.

  The pill shared the card-action styling, whose resting state is hidden until a task card is hovered — but the detail panel's ID tile has no task card above it, so the pill was painted and dead to every click. It now uses the same always-visible variant the other out-of-card controls use, so the look stays consistent and the button is pressable.

  Second half, same defect: copying used to report success even when the clipboard refused, so the pill painted a green "copied" check over an empty clipboard. A failed copy now keeps the copy glyph in a danger tint, sets `data-copy-failed="true"`, and its name and tooltip say the copy failed and quote the id so you can copy it by hand.

- 9c12dc9: The header chat badge now matches the other header buttons, and every enabled button shows a pointer cursor.

  - The front-door chat badge renders with the same ghost button styling as the Team and Members buttons, so it sits in the header row as a peer instead of a differently-shaped control.
  - Every enabled `button` (and `[role="button"]`) now shows `cursor: pointer` on the board and the overlay; disabled controls keep a non-pointer cursor.

- 05efc0a: The kanban board fills the full viewport height.

  The board drops its bottom gutter, so every lane extends to the bottom of the viewport below the header instead of leaving a strip of dead space under the columns.

- 14607c0: The duplicate floating chat launcher is removed from the board.

  The fixed bottom-right agent pill (the floating intercom) is gone from the board. The header chat badge is now the single front-door chat entry.

- 9798a36: The Team panel is minimal, and the header's front-door chip is a chat badge.

  - The Team panel lists agents as compact single-line rows in a narrow panel: presence, name, role, and small icon actions (chat, notify, promote, remove), with harness detail moved to tooltips and the long explanation reduced to one line.
  - The header's front-door chip is now the chat badge style (chat glyph and the agent's name, no presence dot) and is shown only while the orchestrator is connected; an offline or seed-only front door renders nothing.

- 81ad792: The stream panel now separates thinking from the reply. The extension reads each chunk's stream type, so reasoning arrives as an animated "thinking" status instead of being streamed as the answer — and the settled message carries only the actual reply text. Consecutive output chunks render as one flowing block of text instead of a line per chunk, and a final message that repeats what you already read is not shown twice.
- 99de79f: The header's Team count is right on the first paint: the roster is read once on mount even while the team panel is closed, and only the gentle 5 s refresh stays gated on the panel being open (the idle board still makes no further requests).
- d839506: The Team panel reads and refreshes the agent roster only while the panel is open. A closed panel makes zero requests, so an idle board stays silent instead of polling the agents endpoint every 5 s; statuses still flip live while the panel is open.
- ebc6107: Finished tool calls in an agent chat now show as finished.

  Each tool execution arrives as two events — start and end — and the transcript drew them as two rows, leaving a forever-running row behind every completed call. The chat now pairs an end event (`ok` / `error`) with its start (`running`) into ONE call, so a completed tool shows as done, the grouped run's count is the real number of calls, and the pulse stops when the call settles. An end event whose start was trimmed from the replay window still renders as a settled call.

- 697b031: A run of tool calls is one line, and it counts.

  Repeated calls of the same tool collapse into a counter (`bash ×4`), so a long agent turn cannot bury the reply under a row per call — different tools share the same line, separated by dots. The thinking indicator now also says the word beside its three dots, which were too easy to miss on a dark panel.

- c5646e1: Tool calls now belong to the agent message they came from.

  A turn's tool calls render inside its bubble as a quiet footer instead of as their own line between messages, so a conversation is one row per thing the agent said — not an alternating stack of "2 tools" lines and blank bubbles. A turn that has produced only tools still gets one row (there is no message yet to belong to), and the empty settle frame a harness sends at the end of a turn no longer draws an empty bubble at all.

- 0c72efb: `/api/notifications/subscribers` (and its `/api/v0` twin) now reports which rows are actually streaming.

  Each row carries a socket-backed `streaming` flag, so a reader can tell a follower apart from a clickable chat instead of letting a click end in "no such streaming agent". A board that does not report streaming keeps the previous shape.

## 0.6.0

### Minor Changes

- afc02ad: Click an agent in the Watching popover to open a live 1-1 chat with it, beside the board. The panel shows what the agent is doing as it happens, carries your typed input to the running session, and closes the session when you close the panel — there is no history to browse, no transcript stored, and nothing is asked of the agent until you click.
- 93b00ed: Typing `@` in a comment now offers the people and agents watching this board: pick one and the handle is inserted, ready to be recorded on the comment. The menu matches the task-reference one (same rows, same colours), follows the same handle grammar the board records, and stays closed on a board that supplies no roster.
- c8dced1: **A task's detail panel now shows its own activity log.**

  The board's notification feed is narrowed to the open task (`?taskId=`), so an
  open panel lists what actually happened to that task — claimed, updated, status
  moved, verified — each row stamped with how long ago it happened. The header
  stamps the last successful read, so a log that stops refreshing says how old it
  is instead of posing as live, and a failed refresh keeps the rows already read.
  An older board ignores the task-scoping parameter and answers the whole feed;
  the panel keeps this task's events only, never a mixture.

  The log is read-only and carries no "now working on" line: the feed records what
  was delivered, so it is only ever honest in the past tense.

- fce0341: **A task's detail panel can say who is working on it — and stops saying it when
  that stops being true.**

  A follower now reports the task its agent was last seen taking up: the claim is
  set from a delivered claim / in-progress event, cleared when the task leaves
  in-progress, and carried on the heartbeat the follower already sends. It rides
  the same feed answer the per-task activity log already reads, so the panel asks
  once instead of twice.

  The claim expires. One clock is the follower's own liveness — an entry whose
  heartbeat stops is gone, claim included, so a claim can never outlive the
  process that made it. The other is the work itself: a follower that has
  delivered nothing for that task for 90 seconds stops claiming it, so an agent
  that went quiet reads as `idle, watching` rather than as a frozen "working on"
  line. The panel applies the same age rule a second time, so a claim that
  arrives stale from a board that did not filter it still renders as idle.

  Hosted notes for the next release: the release must also serve the live claims
  on the notifications read and accept them on the subscriber heartbeat, and the
  app has to pass its notifications endpoint to the panel — the package is
  consumed as published, so that wiring is a release-time change, not a local
  patch.

- 283753c: **The "Watching" badge — who is following this board's notification feed.**

  A compact pill in the board header (`Watching N`, next to the existing action
  pills) counts the agents currently subscribed to the board's notification feed.
  Clicking it lists the live followers and, for each, the last event it actually
  delivered (`task.claim ifhh7q2 · 12 s ago`), falling back to `user — N agents`
  when an older board answers counts only. It is read-only; a browser tab is
  never counted as a watcher.

  **A subscriber is an explicit follower**, not a socket:

  - `vibeflow notifications --follow` registers on start, heartbeats every 30 s,
    and unregisters on Ctrl-C (`SIGINT`/`SIGTERM`) and on a failed feed read — a
    `finally`-style exit, so a killed follower never leaves a ghost.
  - Liveness is a 90 s TTL: a follower that dies without a clean exit disappears
    from the badge within the TTL. Nothing is persisted; a server restart starts
    at 0 (the same visible trade the event ring documents).
  - `subscriberId` is random per follower process; `agent` is `$VIBEFLOW_ACTOR`
    when set, else `agent`; the user label is the authenticated account's name
    (else email) on the hosted board, and `local` on the local board.
  - `activity` (optional) is the last feed event the follower DELIVERED —
    `{ taskId?, type?, at }`, where `at` is the delivery time, never the event's
    own timestamp. A follower that has delivered nothing sends none; a malformed
    one is dropped, never a failed heartbeat. The UI derives "idle, watching"
    from a live heartbeat with a stale delivery; the registry only reports facts.

  **Routes (both surfaces, 1:1):**

  - Hosted: `GET|POST /api/v0/notifications/subscribers`,
    `DELETE /api/v0/notifications/subscribers/:id` (`tasks:read` + board scope).
  - Local: `GET|POST /api/notifications/subscribers`, same DELETE, no auth (the
    local board's existing rule). The badge reads the local board's route; the
    hosted board passes `X-Vibeflow-Scope`.

  `POST` is also the heartbeat (`{ subscriberId, agent, activity? }`); `GET`
  answers `{ total, byUser: [{ user, agents }], byAgent: [{ agent, count }],
subscribers: [{ subscriberId, user, agent, registeredAt, lastSeenAt,
activity? }] }` (the aggregates are unchanged for older consumers); `DELETE`
  is idempotent (`{ removed, total }`) so a retrying follower is not an error.

  - The badge polls the roster only while its popover is **open**; a closed badge
    reads once and stays quiet. The previous always-on 10 s poll broke the board's
    idle contract (the stage idle gate asserts zero requests over 30 s) — found by
    that gate, not by a user.

- b34266d: **The Watching popover can show what an agent is doing right now.**

  A follower that has set a free-text status (`vibeflow agents status "<text>"`) gets ONE extra line under its activity row in the "Watching" popover: an amber `status` label, the report, and its age in the badge's own `41 s ago` wording. Absence stays absence — a follower that never sent one gets no line, never a placeholder. Past five minutes the line goes muted and reads `idle` with the raw text gone, so a stale report can never lie about freshness; a long report ellipsises instead of widening the popover.

  Counts, aggregates and the legacy `user — N agents` fallback are untouched, and the badge's polling contract is unchanged: open-only refreshes, exactly one read while closed.

### Patch Changes

- 9314142: A chat with an agent that does not accept typed input now says so: the composer is disabled and labelled "This agent is view-only" instead of accepting lines that would be dropped. Agents declare this themselves — `vibeflow agents chat --stream --input off`.
- 8236ff0: The card's Send→agent trigger now reveals on hover exactly like the other actions in the card's top-right cluster (the advance chevron and the copy pill): it rests at `opacity: 0` with its 22px box still in flow, lights up on card hover (hover-capable pointers only, `0.6` and tappable on touch), on its own keyboard focus, and is suppressed mid-drag — never `display: none`/`visibility: hidden`, so the card's rect cannot shift and the button stays in the tab order. The reveal class is passed only by the card's cluster; the detail-panel header twin of the same component carries no class and stays always visible.
- 7315276: **Opening another task no longer shows the previous task's attachments.**

  The details panel had no out-of-order guard on its attachment fetch. Open a task,
  switch to another before the first response lands (a slow connection, a long file
  list) and the late response painted the first task's file list, screenshot and
  count onto the one in front of you. Each loader now tags its own request and drops
  a response a newer request has superseded.

- 55d8cc8: An HTML attachment now previews INSIDE the preview modal — a fully sandboxed iframe (`sandbox=""`: unique origin, no `allow-scripts`, no `allow-same-origin`, so stored HTML renders but never executes against the app) — instead of opening in a new tab as a `blob:` URL. Saving that tab named the file after the blob's v4 id (`8257bad7-78ad-483e-9720-ec706849d407`) instead of the real name; the modal's `download={name}` link is now the only download, so the saved name and bytes are the file's own. The local board and the hosted board take the same path (parity), `FileItem`'s "Open in new tab" label becomes "Preview" (it no longer opens a tab), and both boards' CSP gains one directive — `frame-src 'self' blob:` — because `default-src 'self'` blocked `blob:` framing; the frame is sandboxed, `frame-ancestors 'none'` is untouched, and the addition mirrors the existing `img-src … blob:` precedent. Pinned by a real-browser e2e (sandbox attributes, single page, `suggestedFilename() === file.name`, sha256 equality), a ui unit test, and CSP pins on both boards.
- 59a72a0: The task panel no longer shows a separate activity log above the discussion. One timeline per task: comments, files and the changes made to it, in the order they happened.
- f0d65cd: The activity log no longer infers a "current agent status": the `working on this task · idle, watching` line is gone, and the Watching popover prints nothing in place of a delivery it can no longer vouch for. Honest absence over an invented label.
- b4c23b1: The card's send-to-agent action now offers only your own agents: one click sends straight to it, the picker appears only when several of your agents are watching, and the action disappears when none of yours are — so it can no longer send work to somebody else's agent, and it stops taking space when there is nothing to send to.
- e241c0a: **Live updates no longer silently stop after a connection gap.**

  `onReconnect` fired only on a _true_ reconnect — never on the first connect. A
  board opened while the realtime service was unavailable therefore joined
  successfully, adopted its join baseline past the events it had missed, and
  never resynced: the board looked connected, showed stale cards, and only a
  manual refresh reconciled it (a reported board bug).

  The handler now fires on **every** successful connect, first one included, so
  each connect is a reconciliation point. The extra invalidate is deduplicated
  against the mount fetch by react-query. Gap detection, the join protocol and
  the transport's retry behaviour are unchanged.

## 0.5.6

### Patch Changes

- d6755b9: Show up to 30 child rows in the board's children popover (previously 6) before truncating. The truncation line is now a keyboard-reachable "+N more" button that opens the task's detail panel scrolled to the full children list, instead of passive text. At 30 rows the popover clamps to its 50vh budget and the row list scrolls internally while the header and the affordance stay pinned.
- 0f48137: Serve the kanban board's Inter from vendored woff2 files instead of Google Fonts. The UI package now ships the font files plus the `@font-face` block and the single `KANBAN_FONT_STACK` contract; the CLI serves the same bytes same-origin at `/__vibeflow__/fonts/` and the board HTML no longer references any CDN. Offline or restricted networks previously fell back to a serif face on local boards; both surfaces now resolve the same vendored face with the same stack.

## 0.5.5

### Patch Changes

- 96b7359: Remove the "changed attention (clear → flagged)" activity row from the feed: flagging activity is not needed — the amber flag reason comment is the only feed record of a flag. `diffTaskFields` no longer emits an `attention` entry, and the shared feed renderer drops stored `attention` entries so legacy records resurface nothing. Bell, badge, flag state, and the amber reason-comment tint are unchanged on both the local board and the hosted web board (shared component).

## 0.5.4

### Patch Changes

- b6ebe82: Needs-attention bell breathes a glow instead of flickering. The `attention-breathe` animation moved from the `.attention-indicator` wrapper (which dimmed the whole bell to 0.45 opacity) to the bell svg itself: the amber drop-shadow swells to ~5px/0.5 alpha and fades over a slow ~3s ease-in-out cycle while the glyph stays fully opaque. Static under `prefers-reduced-motion`.
- eb30dfe: Needs-attention: the bell breath is now visible and the amber tint is link-exact only.

  - **Breath.** The `attention-breathe` glow was technically animating (the
    computed `filter` varied) but painted a ~5% channel delta around an 11px
    glyph, so owners reported "the breathing animation is still not there" for
    three rounds. The peak now stacks a tight full-alpha amber ring, a wide
    halo and a hotter glyph (`brightness(1.35)` — luminance only, no hue shift),
    measured at 57% of the bell region changing / 48 max channel delta instead
    of 23% / 13. Reduced motion keeps the bell static but now leaves a visible
    amber glow (`filter: none` made the flag indistinguishable from a plain
    glyph).
  - **Highlight.** The derived attention row used to guess its reason from the
    newest surviving comment, so the amber flag row (and, before the tint fix,
    the amber card) read as attached to whichever message arrived last — the
    owner's "now it is random". Placement and attribution now come from the
    stored `attentionReasonId` alone; a record with no link is sorted at the
    task's own update time and attributed to the task owner, and tints nothing.

  Pinned in the browser on both surfaces: the CLI board Playwright spec
  (`kanban-attention-icon.test.ts`) and the hosted e2e spec
  (`needs-attention.spec.ts`) screenshot the bell at the breath's peak and
  trough and require a real painted difference, then assert exactly one amber
  comment — the linked agent message — with newer plain notes untinted and a
  cleared link tinting nothing.

- 4d878c0: Cold-load needs-attention parity. A task flagged BEFORE the board opened showed a plain reason comment and no attention row — the diff-event path only records the row on live transitions. The Activity tab now derives ONE amber attention row from the current `needsAttention` state at render (a live transition row still wins, never two rows) and marks the reason comment the flag is linked to with the same amber wash, in card detail and navigated-child contexts.
- ca5c55f: Kanban board and list view forward `onDetach` into their unlink surfaces. `KanbanBoard` accepts an optional `onDetach` and passes it through the column into each card's inline children tree, so the tree's Unlink button calls back with the child id instead of never rendering. `KanbanListView` accepts the same prop and shows a hover Unlink action on rows that still carry a parent link (search/filter orphans). Both props are optional — existing consumers render byte-identically without them.
- 002b237: Kanban children expand/collapse works on every surface and nested subtrees gain per-node collapse. `TaskCard` falls back to card-local expansion state when no user id is present (static demo, logged-out preview), so the ⤷ chip visibly expands and collapses instead of dead-clicking through the empty-id silent no-op; the compact-view child chip now toggles the persisted expansion (row click still opens the task) instead of only opening it. The CLI board defaults `CURRENT_USER_ID` to `local-viewer` when the server injects none, keeping the chip and unread dot live on the website demo that mounts the same App. `RecursiveChildrenTree` renders a per-node ▾/▸ toggle on every row with children (default expanded, so card expand still reveals the full subtree); collapsing a node hides its nested subtree and depth-limit marker while siblings stay untouched. Flat relation-group mode renders no toggles.
- f802e4f: Local kanban needs-attention round 2 parity. The bell pulse (`attention-breathe`) is now pinned in the CLI-served stylesheet (mirror of the shared UI rule), and an external `tasks --edit --set-attention --comment` write surfaces live in an open detail panel: the flag diff records the amber-tinted `attention` change row and the panel refetches comments so the reason comment lands next to it without a reload.
- 763a3db: Needs-attention flag on tasks. `tasks --edit <id> --set-attention --comment "<reason>"` flags a task (amber "Needs attention" badge on the card, child rows and detail header); `--set-attention` without `--comment` is refused with `E_USAGE` since the comment carries the reason. `--clear-attention` clears the flag with no comment. MCP `update_task` gains matching `setAttention` / `clearAttention` inputs with the same comment requirement and refusal codes. The flag change reads in the activity feed as an `attention` change row (clear to flagged) next to the reason comment. The field flows end to end: task type, record schema, online PATCH body, remote-task-store round-trip, kanban merge, and field diff.
- 60c46fc: Fix: the Unlink button in the child-row detail tree collapses to zero width at rest — it previously stayed laid out at ~54px behind `opacity: 0`, permanently stealing row space. It now contracts (with `min-width: 0`) and reveals on hover and on keyboard focus, matching the CopyIdButton reveal contract.

## 0.5.3

### Patch Changes

- 997fe68: Done column counts (d2zka3bd): the header shows the server-known total (`Done · N`) and the single bottom line reads `+N more` with N = total − rendered-on-screen. The duplicate `showing X of N` dotted chip is removed; `doneCountChipText` is replaced by the `doneHiddenCount(rendered, total)` remainder helper.
- 87b4e97: Done lane/group now sorts most-recently-modified first: the board done column and the list-view done group order by `updatedAt` desc (falling back to `createdAt`), ignoring manual drag `sortKey` order. Other lanes keep their existing order; no pagination or cap change.
- 461723d: Add optional `onDownload`/`onFileDownload` download handlers to `FileItem`, `FilesList`, `CommentsList`, and `DetailPanel`. A bare `<a href download>` cannot send the `X-Vibeflow-Scope` header, so scoped file downloads failed closed; callers can now fetch with scope headers and trigger the save themselves. Behaviour is unchanged when the handler is absent.
- 06810fa: First-run kanban onboarding: opening a board with no tasks auto-opens settings once (localStorage `vibeflow.kanban.onboarded`, never re-opens), and the review-gate defaults are now ON — a verification verdict and a comment are required on review unless explicitly opted out (`requireVerifyBeforeReview: false` / `autoComment: false` still win). Comment-on-review was already unconditional; the verify default is the behavior change, surfaced visibly by the auto-opened settings modal.

## 0.5.2

### Patch Changes

- 132e6af: Theme the mobile list view's status dropdown so it follows the board's dark/light colors instead of the browser's default white control.
- 9bfd8f5: Allow attachment upload limits to be enforced authoritatively by the server instead of the shared UI's stale fixed limit.

## 0.5.1

### Patch Changes

- d0b8179: Board attribution no longer flips between "agent" and "user" for the same work. One shared rule (`resolveAttribution` + `AgentBadge`, exported from `@vibeflow-tools/ui/kanban`) renders the human behind the row with an agent badge when an agent surface wrote it, and every surface reads it: feed comments, change rows, the card assignee pill, and the details author tile. Agent comments now name the joined human instead of hiding them behind a bare marker; marker-only rows and unknown attribution render honestly with no invented name. Consumed unchanged by both boards (CLI kanban re-exports the same components), so the same record renders the same attribution online and in the CLI.

## 0.5.0

### Minor Changes

- 166d9d8: Task descriptions now have one length limit instead of three, and the limit is
  visible before it is hit.

  `TASK_DESCRIPTION_MAX = 20_000` is exported from `@vibeflow-tools/shared` and used
  by every schema that accepts a description. The overlay API previously capped at
  5,000 while the web form capped at 10,000 and Postgres (`text`) capped at nothing
  — so a description accepted by the form was silently refused by the bookmarklet,
  and anything over 10,000 produced a bare `400 Bad Request` with no field, no
  limit and no explanation.

  `MarkdownEditableField` gained an optional `charLimit`: it sets `maxLength` so an
  over-limit submit is impossible by typing or pasting, and renders a
  `N / limit` counter **only near the cap** (revealed in the last 2,000 characters,
  amber in the last 500). Fields without a cap, such as comments, are unchanged.

### Patch Changes

- 50ad9a1: Dragging a card near the edge of a wrapped board now autoscrolls vertically, so lanes below the fold are reachable mid-drag. Previously the scroll targeted the horizontal axis, which never overflows on wrapped boards, and the drag went nowhere.
- 590ea85: The board delete dialog now blocks Cancel while the delete request is in flight: Cancel is disabled, the confirm button shows progress, and Escape/backdrop are ignored. If the request fails, Cancel re-enables and the error is shown.
- b72c5bc: Board no longer scrolls horizontally: columns shrink to share the viewport down to a 200px readable floor, then wrap/stack instead of forcing a fixed-width strip. No horizontal scrollbar at 1280px or 390px.
- 23703c1: Kanban cards show the ticket's status as a colour dot with the status name on hover. The colour comes from the
  existing canonical status-colour mapping (design tokens, no new values); the name rides in the hover tooltip and
  in the dot's accessible name, and the tooltip is hover-only. No badge chip, no card redesign.
- 047a886: Kanban cards: a truncated card title now reveals its full text on hover in a width-limited, multi-line tooltip
  (max-width 240px, wraps, matching the existing popover tokens). Titles that fit get no tooltip; the tip appears
  only while the title is actually truncated and disappears on mouseleave.
- f88c4a7: Show an animated spinner on confirmation buttons while an action is pending.
- cfbf738: Done column counts come from one query: the Done header reads `Done - N` and the dotted bottom chip reads `showing X of N` from the same total. Shown (X) grows as more pages load while the total (N) stays put. Without the total, the legacy header renders as before.
- 8fa3a4e: Kanban cards show assignee initials instead of the full name, with the full name kept in the hover title. The pill renders for in-progress work only and clears when the item leaves the active lane.
- 17eaf81: Fixed the kanban board crashing with "Maximum update depth exceeded" when badge-overflow fitting failed to settle. The fit now measures a stable width and only re-runs when its inputs change; badge fitting behavior is unchanged.
- 316b4dc: SettingsModal opens on the Enforcement tab and lists it first. The workflow toggles are what the dialog is opened for; the reset effect now returns to the first tab instead of a hardcoded "board", so the strip and the pane cannot disagree.
- 030ced6: The kanban status dot's tooltip is hover-only: the dot is no longer keyboard-focusable, since no browser opens tooltips on keyboard focus and the extra tab stop had no behavior. Nothing is lost for keyboard or screen-reader users — the status name stays in the accessible name.
- 9f7ef07: Tag bulk-remove confirmation is now hard to trigger by accident: Enter no longer confirms from any focused control — only the confirm button (or focus outside buttons) confirms. Closing the dialog (Escape, Cancel, backdrop) is ignored while a removal is pending, so two removals can never be put in flight; the dialog stays on its spinner until the first call settles.
- 265908e: Activity feed names the actual tags added and removed (e.g. "added: bug, ui · removed: p1") instead of a generic "changed tags" row. The diff is recorded at the write path (`diffTaskFields` and the detail panel now carry the added/removed arrays, diffed from the real tag strings so comma-containing tags stay exact); rows recorded before this change derive the same diff from their stored from/to keys, so no old entry renders generic anymore. Field-change entries are in-session only — a board reload starts with no field rows, as before.
- 255fc26: Tags filter: per-tag "Remove" action on hover and keyboard focus with confirmation. The host wires `onRemoveTagFromAll`; without it no action renders.
- a1ac6fe: The board type filter offers exactly three canonical options: Bug, Task, Research. Tasks stored under legacy aliases (Feature and Enhancement) now appear under Task instead of being silently hidden. The CLI kanban board matches on the canonical type too.
- 7db5d1a: New reusable `ChatPanel`: messages, streaming tokens, tool-call cards, approval cards with Approve/Deny, image paste with previews, and degraded states (no assistant, no auth, unavailable, error). Presentational only — hosts drive it via props, so overlay, kanban, and web share one component.
- f3cc6d6: The board search box now propagates on a 150ms trailing debounce instead of re-rendering on every keystroke, while the input echo stays instant.
- e58ff36: Blend the detail-panel type picker into the title field and fix the card badge-overflow tooltip. The task-type picker is now an inline leading segment inside the title input's bounds (one shared border) instead of a detached widget. The badge-overflow chip shows an explicit `+N` count with a chevron instead of a bare `…`, and its tooltip anchors to the chip via the shared popover helper so it stays inside the viewport instead of clipping.
- 7320c92: Fix the detail-panel type picker opening invisibly inside the title field. The picker's menu rendered inside the `.dp-title-field` wrapper, whose `overflow: hidden` (the approved single-field look) clipped the menu to zero visible pixels — clicking the trigger resolved but showed nothing. The menu now portals to `document.body`, positioned with the shared `computePopoverPosition` helper (the same one the child popover and badge tooltip use), so it anchors to the trigger and stays inside the viewport. The wrapper keeps its overflow and the approved look; Escape closes just the menu, and picking a type no longer closes the panel.
- dfa9bc3: Activity feed: a save that moves a task into review (the verification stage) while attesting a verdict now reads as ONE event — the move row carries the Pass/Fail badge, and the companion "changed verify: none → verified" row is folded away instead of splitting the save in two. Standalone attestations (no status move), moves into lanes that draw no verdict, and verdict clears keep their own `verify` row, which is the only record of the verdict there. Rows recorded before this change render exactly as before. Field-change entries are in-session only — a board reload starts with no field rows, as before.

## 0.4.1

### Patch Changes

- 6948c41: The detail panel's activity feed no longer blinks on live updates: rows now carry content-stable keys, so an edited comment or a new message reconciles in place instead of remounting the whole list. New rows slide-fade in (~180ms), in-place text edits earn a brief highlight wash (~600ms), and both animations are skipped entirely under prefers-reduced-motion. Applies to every activity kind (comments, files, status changes, lifecycle entries).
- b353255: The kanban "Add Task" panel no longer waits for the `task.create` round-trip before closing. Clicking Add closes the panel immediately while the already-painted optimistic card stays visible on the board; files pasted during creation still upload in the background once the create resolves with the real id.
- bb60ecb: Card badges now always stay on a single line. Type, priority, assignee and tag pills render in one nowrap row that measures its own fit; once badges no longer fit, only those that fit show plus a "..." chip, and the rest stack one after another in a hover/focus/click tooltip. The chip's accessible name lists every hidden badge, and tooltips never cover the card's action buttons.
- 64a2020: Task cards no longer jump on hover. The `:hover` rule lifted the card 1px with `translateY(-1px)`; hover feedback is now border + background + shadow only, so the card's box is identical before and during hover (measured delta 0).
- 3125561: The child-row copy tab now sits flush at the row's very right edge and blends in: the inline wrapper's right padding is gone and the tab's rounded outer corner is squared off, so the revealed tab reads as part of the row instead of a floating pill. Popover rows keep their own rounding.
- c4de081: The child-row hover background now spans the full card width. The hover well is painted on the row wrapper, which used to sit inside the children zone's horizontal padding — so the highlight stopped ~10px/8px short of the card edges. The zone no longer pads horizontally; the inset moved onto the row wrapper, so the well bleeds edge to edge while the row content stays exactly where it was.
- a24a744: Hovering a parent card's subtask chip now opens the children preview next to the chip. Cards with many subtasks previously showed the preview pinned to the top of the viewport: the position estimate counted every subtask while only the first few rows render, so the popover flipped away from its anchor on a phantom height. The estimate now mirrors what actually renders (visible rows plus header, capped like the stylesheet), so the preview stays adjacent to the chip and inside the viewport.
- f7eddd5: The children hover preview now has breathing room on its left edge: popover rows render with the 10px left padding the stylesheet always intended, instead of the 2.5px tree-indent base that overrode it inline and pinned row text edge-flush. Tree and detail-panel rows are unchanged.
- 1de2ea7: Relation/child rows expose the child's status as `data-status` on the row root in every variant. The detail panel renders status as a coloured dot only (no badge), so live-update assertions and tooling read the status off the row instead of dot colour. No visual change.
- 88c32c5: Compact kanban cards no longer show the copy-ID button. The button stayed invisible until hover but still reserved its width, squeezing the title for no visible affordance — compact rows now end with the title and any file, subtask, or comment indicators. Full-size cards and done-lane rows are unchanged, and the ID can still be copied from the detail panel.
- 5ad7c17: Detail-pane activity feed logs every details-field save as one minimal row: description edits (including live-doc sessions), tags and relations now appear as name-only entries, while title, type, priority and verify keep the established from→to pills. Remote peer and agent/CLI writes arrive through the same shared differ, so they read exactly like local UI writes on both kanban boards.
- 0f9000f: The details ID tile aligns with the Created tile again. Its copy button carried the shared 22px minimum box, growing the ID value row past the Created row's text height — the id sat ~2px low and its underline ~6px below Created's. The detail pill is now capped to the 16px value line so both rows are text-driven and equal; the copy glyph still fits.
- f686d42: Detail-pane markdown editors no longer call the board API for the `#` mention index or task hover cards. Both now take caller-provided in-memory data (`mentionTasks` / `taskLookup`), which the detail panel threads from its task list — so opening a task no longer fires `GET /api/tasks` requests that 404 on hosts without that route. The legacy fetches remain only for callers with no task list (standalone file preview, remote board client).
- 3c16549: Detail-panel screenshot preview now follows the live files channel. A file add/remove while the panel sits on the details tab used to refresh only the files badge count, leaving the screenshot preview stale until the files tab was opened; the panel now reloads the files list on every file broadcast, on any tab.
- c9b7d15: Done lane fits its `+N more` overflow chip without clipping it. The fit count now reserves the chip's real height (44px) plus its flex gap and the scroll container's bottom padding (57px total) instead of 29px, so at short viewport heights the chip no longer sticks past the lane's hidden-overflow container and gets cut off. No drag, hover, or drop behaviour changed.
- 6b585a2: File add/remove activity rows now render a lucide action icon (Paperclip for additions, Trash2 for removals) instead of the stored emoji prefix. The icon is sized to the other activity glyphs and labelled for screen readers, and the human text renders intact minus the emoji. Stored trace text is unchanged, so existing boards and text assertions keep working.
- 89d6227: The card's top-right actions sit closer together: the advance chevron and the copy pill now share a tight 2px cluster instead of inheriting the title row's 5px rhythm, so the pair takes less of the title's width while the copy pill stays flush right. Both buttons keep their in-flow 22px boxes, so the card rect is still identical at rest and on hover.
- f37f37c: Kanban cards: the live-activity badge no longer prints the full user name (it pushed the comment/file/children actions out of view). It now shows initials in a small circle, reusing the detail panel's presence pattern and per-user hue; crowds collapse to a "+N" chip and the full roster lives in the hover tooltip. The badge cluster never wraps and truncates before the action buttons. Child rows carry the full title as a hover tooltip while the visible text stays ellipsis-truncated.
- 37e64f6: The card hover advance control now reaches Done: cards in Review show a "Move to Done" chevron that travels the same column-drop status path as every other lane (board `onDrop` → `patchTask` → `api.updateTask`), so lane guards apply unchanged. Done stays terminal and renders no control.
- 04253f5: Kanban column headers now count the children owned by the column's cards, regardless of the children's own status. A parent in Review with 3 children renders "Review · 1 ↳ 3"; a child whose parent sits in another column counts in the parent's column, never in its own status column.
- 8f7ed1a: Opening a task in the CLI kanban no longer fires a burst of files/comments requests (4 files + 3 comments fetches per open, all 304). `tasks-updated` broadcasts now name what changed (`comments` for comment add/edit/delete, `files`+`comments` for file add/remove which also writes a system trace, `task` for screenshot set/clear), the board refetches the open panel only for named parts with same-tick bursts coalesced to one round, and the detail panel loads with a single comments+files round instead of three badge rounds plus a duplicate files fetch. The kanban API client also stops JSON-parsing body-less (304/empty) responses, returning last-known data instead of throwing.
- 14da934: Restyle activity-feed verification entries to match the agent message rhythm: a header with the author, a glanceable Pass/Fail/Cannot-verify badge and the timestamp, plus a readable card for the detail text. Long cannot-verify reasons now wrap at a comfortable line-height instead of rendering as a dense single-row strip. No data shown changed and all existing variants keep working.
- dd14407: Peer cursors in the task description now sit on the text like real carets: the position marker measured the text baseline, so the caret hung a full line-height below the glyphs and its name flag landed on top of neighbouring text. The marker now measures the line-box top, the flag always hugs from above, and the overlay is split into a clipped mirror layer plus an unclipped caret layer (out-of-view carets are culled) so first-line flags float over the editor chrome instead of being cut off. Full names stay on hover title and screen-reader label.
- 30f3fab: Show a visible processing state the moment a screenshot is pasted: the Files pane renders a pending tile with the shared spinner until the stored attachment is listed, the Upload control disables while a batch is in flight so duplicates cannot stack up, and a failed upload (transform error, rejected upload, or an upload that resolves without the file appearing) lands in the visible upload-error box instead of failing silently. Create-task mode shows a "Processing pasted image…" pill until the paste is buffered, with transform failures surfaced the same way.
- ccd9720: Focus the new-task panel's title input on open. The description editor's mount autofocus used to win the race for initial focus (it fires before the title's deferred focus, which then backs off seeing focus already in-panel), so typing landed in the description instead of the title. The description now autofocuses only for existing tasks; the title focus also uses preventScroll to avoid focus-scroll jank.
- a4bdc35: Compact cards inline file/child/comment counts, presence chips go high-contrast right, file uploads leave a trace

  Compact view cards now show the nonzero file, subtask and comment counts inline with the title (opening the files tab, the task, and the activity tab respectively) instead of hiding them; done-column cards stay title-only. The detail panel's co-presence stack moved to the right edge of the status row and its chips use a darkened fill of the same per-person hue, so white initials clear WCAG AA on every hue (measured floor 5.02:1). Attaching a file now writes the same system activity entry removing one always wrote, and the open panel refreshes its activity and files without a reload. No behaviour changes otherwise: comment edits still leave no feed entry, and presence stays informational and never locks editing.

## 0.4.0

### Minor Changes

- 9387693: Attachments, relations and comments now update live for everyone

  The live board covers the rest of the task surface: a file, a relation or a comment added (or removed) in one session appears — or disappears — in every other session on that board without a reload. Comments stay append-only and are broadcast as they are written; nothing about how they are stored changes. This completes the live surface started with presence and the shared description.

- 698b213: The task description is now a live, shared document

  Two people can type in the same description at the same time without losing text: edits merge character by character (a CRDT document per task, synced over the existing realtime socket) and each session sees the other's cursors and selection. The document is seeded from the saved description and written back through the same board-scoped write path the rest of the board uses, so how the description is stored and read does not change. Cursors appear in the description only; elsewhere the quiet presence line already shows who is present and where.

### Patch Changes

- 97b57f6: Presence copy now agrees with the Activity tab

  The detail-panel presence line and the card activity badge render the comments area as "activity" ("Ana is in activity", "Ana editing · activity") to match the Activity tab and the activity feed. Internal identifiers are unchanged: tab keys, `PresenceArea` wire values, `data-testid`s and the comment data model still use "comments".

- 87c9fb2: The board no longer locks a task while someone else has it open

  Presence is per-task and says _which part_ of the task a person is in (description, comments, files, relations) — a quiet line in the detail panel plus a neutral suffix on the card. Editing is never blocked or disabled: the "🔒 Locked by … — editing disabled" banner, the lock guards and the "locked" activity state are gone. Discrete fields (status, priority, type, title) broadcast and apply for everyone instantly, with no reload.

- bdfda09: Co-presence moves into the status row as initials avatars

  The detail panel no longer spells out "Ana is in description · Ben is in activity" in a text line above the header. Peers now appear as a compact initials stack inlined with the STATUS row (avatar-stack pattern): each 20px chip shows initials in the peer's own colour (the same colour as their description cursor), the full "name is in area" sentence appears on hover and for screen readers, chips are keyboard-focusable, and crowds collapse to a "+N" chip that names everyone hidden.

- 484fc7e: Polished presence UI for live collaboration

  Remote cursor colours now come from a fixed 12-colour palette, so two people in the same description always get easily told-apart colours that stay the same for each person across sessions; the peer-name flag on each cursor keeps a text shadow so it stays readable on the lightest colours. The card activity badge shows a pencil while someone is typing and an eye while they are only viewing, matching the presence line's wording. The presence line in the task panel wraps instead of overflowing on narrow screens. No behaviour changes: presence stays informational and never locks editing.

- 1b12131: Collaborative caret flag shows initials instead of the full name

  The remote-caret name flag spelled out the peer's full name in a wide solid box that covered the line above the text. It now shows the peer's initials (the same helper as the presence chips) in a compact label that hugs the caret, keeping the per-user colour. The full name is still on hover and exposed to screen readers, and the 2px caret itself is unchanged.

## 0.3.6

### Patch Changes

- 0bcf80c: The child-row status badge now fades out while the row is hovered or keyboard-focused — the same state that reveals the copy-id tab — so the revealed tab is not competing with the badge. The badge stays in the DOM (and in the accessibility tree) with its status text and tooltip; only its opacity changes, so no layout shifts.
- 2a5197a: Reveal the child-row copy tab only on row hover.

  The copy tab on a nested child row used to be permanently visible and always
  reserved its ~30px at the row's right edge, because its edge style is inline
  and inline beats the stylesheet: `.card-copy-id { opacity: 0 }` never applied
  and the absolute-positioning rule never took effect. The reveal rule
  `.child-link-row:hover .card-copy-id--child` could not match either — the tab
  is a SIBLING of `.child-link-row`, not a descendant.

  The tab is now collapsed to zero width, invisible and inert at rest, and the
  one reveal mechanism is the row's own hover/focus state (ChildRow's
  `wrapActive` → `CopyIdButton revealed`). Hovering anywhere on the row, or
  tabbing into the tab, restores exactly the approved full-height segment.
  Opacity + width are used, never display/visibility, so the tab stays in the
  a11y tree and in the tab order. The two dead stylesheet rules were deleted.

- 0bcf80c: The detail panel's ID tile now carries an always-visible copy-id button next to the task id — quiet at rest, with a lit well and stronger glyph on hover, and the usual copied confirmation on click.
- ad5d9b4: Replace lossy-JPEG-everything image ingest with the measured image matrix

  Uploads and pastes no longer transcode every image to lossy JPEG. A shared,
  dependency-injected transform module (`@vibeflow-tools/ui/kanban`, browser-safe
  core + one `@jsquash` wasm path for every runtime, pure JS/wasm only — no
  native dependencies) implements the policy: PNG/BMP/TIFF of any size become
  lossless WebP, images wider than 1920px are resized to width 1920 with WebP
  q80, narrow JPEGs are kept with only their metadata stripped (byte-level
  APP/COM drop, no re-encode), and GIF/SVG pass through untouched. Stored files
  always carry their true extension (`.webp`/`.jpg`/`.png`), and JPEG input
  never takes the lossless-WebP branch. The wasm binaries load lazily from the
  CLI server on first transform, so the overlay and board bundles stay small;
  where no codec is reachable the original bytes are kept with a matching
  extension instead of failing.

  - Images stop being squeezed into lossy JPEG: screenshots, uploads and pastes
    transcode to lossless WebP (bit-exact), and anything wider than 1920px is
    downscaled to 1920 at q80 — smaller files for storage and for agent image
    tokens. Pure wasm, no native dependencies: it works on every machine out of
    the box.

- 0b0010d: Add a copy-task-id button to kanban task cards

  A minimalistic icon in the card's top-right corner copies the task id to the
  clipboard, so the detail panel no longer has to be opened just to read it. The
  button is hidden until the card is hovered (or reached by keyboard focus), keeps
  the card's click behaviour out of the way via stopPropagation, and swaps to a
  check mark for 1.2s as copy feedback. Falls back to `execCommand("copy")` when
  `navigator.clipboard` is unavailable (plain-http LAN access to the CLI board).
  Exposed to tests as `[data-role="copy-id"]`.

  Refined for visibility: on card hover the pill lights up with the same hover
  background as the tree-toggle chip (22×22, radius 6) so it reads as an active
  affordance rather than a ghost icon, and `[data-copied]` turns it green while
  the check mark shows.

  Extended to child task rows on the board (inline card-zone tree and
  children popover): hovering a child row reveals the same copy-id pill — same
  icon, same click-to-copy with check feedback — parked at the row's right
  edge. The detail-panel rows are unchanged. The card-level hover reveal is
  scoped so hovering a card no longer lights up its children's pills.

  - Copy a task's id straight from the board: a hover-revealed pill on the card — and now on child rows too — copies the id to your clipboard with a green check as feedback, so the detail panel never has to be opened just to read it.

- 183f177: Kanban column headers show the nested-task hint as the bare count (`↳ 7`) instead of a bordered pill reading `↳ 7 nested`, and the pill's border/padding/background are gone. The explanation is unchanged and still available on hover (title) and to screen readers (aria-label), so nothing is lost beyond the visual weight.
- da40bcc: Remove the "live" connection pill from the kanban board header

  The header no longer shows the green live-status pill next to the project
  name. The board still reconnects automatically in the background; only the
  badge itself is gone, leaving a cleaner header.

- 373f267: Match the settings fullscreen checkbox to the modal's other checkboxes

  The "Open task details fullscreen" checkbox in the kanban settings Board tab
  set only `width`, `height` and `cursor`, so the browser painted it with the
  OS-default accent while every other checkbox in the same modal uses the
  design-token accent (`var(--t-accent)`). It now carries the same token, and it
  moved out of "Visible Columns" into its own "Display" section, because showing
  the details panel fullscreen is a display preference rather than a column
  choice. Behaviour is unchanged: the `panelFullscreen` flag, its toggle and the
  Apply path are exactly as before.

  - The fullscreen settings checkbox now picks up the theme accent instead of the OS default blue, and sits in its own "Display" section under the column list.

- a3cff3b: Redesign the child-row copy affordance as a full-height right-edge segment

  The copy-id control on child rows was a small floating pill parked over the
  row padding. It now renders as a full-height tab attached to the row's right
  edge inside a dedicated actions strip: faint glyph at rest so it reads as
  part of the row, lit well on row hover and on keyboard focus, green
  well while the "copied" check shows. The Unlink control joins it as a second
  full-height segment, still hover/focus-revealed. The row root and the
  actions strip are siblings inside a `.child-row-wrap`, so no interactive
  element nests inside another — neither native button-in-button nor
  button-inside-`div[role=button]`. Whole-row click, Enter/Space activation,
  row drag/drop, depth dimming, and the child status badge are unchanged.

- 567070c: Fix invalid HTML on the kanban board: child-row buttons nested inside the row button

  `ChildRow` rendered its root as a native `<button>` while carrying two
  interactive children (the copy-id pill and the Unlink button), which React
  flags as `validateDOMNesting: <button> cannot appear as a descendant of
<button>` and which made the row depend on `stopPropagation` shims for
  correct click/focus behaviour. The row root is now a `div` with `role="button"`,
  `tabIndex={0}` and Enter/Space handling, so the inner buttons are legal
  siblings; every behaviour is preserved (row click/keyboard open, expansion
  toggle, hover/keyboard-lit copy-id that copies, link/unlink, status badge,
  row drag) and every kept `stopPropagation` is a genuine bubbling/drag guard.

- 135b18f: Lock the kanban header to the board-configured icon with a regression test

  The shared kanban header renders the board's configured icon when one is
  provided (`projectIcon`) and keeps the Vibeflow brand mark only as the
  fallback for boards without an icon. A new `Header.project-icon` suite pins
  that arbitration — board icon present means the Vibeflow mark is absent and
  vice versa — plus the 32px icon box and the whitespace-counts-as-missing
  rule, so a future change that ignores `projectIcon` fails loudly instead of
  silently repainting every board with the brand mark. No visual change: the
  header renders exactly as before.

- 4604d6a: Board column headers now state the honest per-status breakdown, and nested child rows carry their own status

  A column used to show only its standalone card count (`Review · 5`) while
  `tasks --status review` counted every task bearing the status (15), because
  children render solely inside their parent's card. The header now reads
  `Review · 5 (+10 nested)` whenever tasks with that status render nested
  inside parent cards elsewhere, computed from the board's existing task data
  (total-by-status minus standalone-by-status, no second fetch); columns with
  no nested tasks render exactly as before. The nested figure is reachable via
  a hover title on the header count spelling out the breakdown. Board card
  child rows additionally show the child's own status badge, so a child in
  review nested under an in-progress parent reads as review. The nesting rule,
  drag/reparent behaviour, and done-lane fit logic are unchanged.

- 2f8d106: Show only the root-card count in kanban column headers

  Column headers render the count of root/standalone cards actually shown in
  that column (e.g. `Review · 2`). The old `(+N nested)` suffix is gone from
  the visible header text. Nothing is hidden: columns with nested tasks show
  a subtle `↳ N nested` hint chip beside the count, and both the count and
  the chip carry a hover title (`N tasks have status X: R shown as cards, M
nested inside parent cards in other columns`) plus an aria-label, so the
  numbers still reconcile against every task carrying the status. Child
  status badges inside parent cards are unchanged.

- b5ebf08: Remove the fullscreen checkbox from the kanban settings modal

  The "Open task details fullscreen" checkbox (`#settings-panel-fullscreen`)
  is gone from the settings Board tab, along with its local state and Apply
  wiring. The `panelFullscreen` preference itself stays alive: the detail
  panel's own maximize/restore control (`#dp-fullscreen-toggle`) still reads
  and writes the same persisted flag, `AppSettings.panelFullscreen` is
  unchanged, and the settings allowlist still accepts it. The modal's save
  payload omits the key, so App.tsx's `{ ...appSettings, ...newSettings }`
  merge preserves a previously saved value instead of clobbering it.

  - Settings no longer shows a fullscreen checkbox; the detail panel's own toggle remains the single control for the flag.

- 3dfdd54: Match the child-row status badge colours to the kanban columns

  The `.status-badge--*` label colours were shifted by one status relative to
  the board: a todo badge wore backlog's gray, an in-progress badge wore todo's
  orange, and a review badge wore in-progress's blue, so a label never matched
  its column (backlog and done happened to be correct). This was a copy/paste
  shift in the badge rules, not a design decision. The three wrong rules now
  carry their canonical hues — todo amber, in-progress blue, review purple —
  mirroring the DetailPanel status buttons, the FilterBar chips, and the list
  view, via the theme-aware chip tokens so dark and light themes recolour
  together. The CLI prints plain uncoloured `[status]` text, so there was
  nothing to match there.

- 341c1b1: Document the web runtime in the shared codec layer's contract: like the CLI browser bundles, the web app now serves the jsquash wasm binaries from its own origin (`/__vibeflow__/codecs`, shipped in the web app public directory), so web/SaaS uploads run the same transform matrix. The loader API is unchanged — `configureWasmBaseUrl` already accepted any base URL.

  - The shared image-codec layer now names both runtimes it serves: the CLI server route and the web app's own origin both feed the same lazy wasm loader, so one transform matrix covers every upload path.

## 0.3.5

### Patch Changes

- f12d24c: description grows 6→24 rows with preview mirroring the same rows, and the details panel can be resized up to 100% of the viewport

  The description edit textarea rests at 6 rows and auto-extends up to 24 rows
  (doubled from 12); the preview box mirrors that row range (min 6 / max 24,
  converted with its own typography) instead of the fixed 80/220px box, so both
  modes show the same number of lines. The panel's manual resize clamp is lifted
  from 860px to the viewport width (min 360px kept; saved widths load clamped to
  the viewport). Panel and field widths never change with content.

- b7e985b: Task details can open fullscreen, persisted as a global preference

  The detail-panel header gains a fullscreen toggle (expand/restore) next to the
  close button, mirrored by an "Open task details fullscreen" checkbox in the
  settings Board tab. The `panelFullscreen` flag persists through the existing
  settings round-trip (CLI settings JSON allowlist; web tRPC blob needs no
  backend change) and applies to every opened task on both surfaces. Fullscreen
  renders as a fixed viewport overlay class so the saved `panelWidth` is
  preserved verbatim for an exact restore; the resize handle hides while
  fullscreen and Escape/X still close the panel.

- 65595cb: fix(ui): stop the DetailPanel title autofocus from stealing focus, and add test hooks

  The detail panel focused its title input from a bare `setTimeout(…, 50)` inside an effect
  keyed on `[open, task?.id, tab]`, so it fired on every task _and_ tab change, unconditionally.
  Two real bugs followed:

  - Open a task and click the Tags input, and 50 ms later focus jumped back to the title —
    mid-click, mid-typing.
  - Worse, whatever was typing then delivered its characters to the title. In the e2e suite
    this silently renamed tasks ("Tag Test Task" → "Tag Test Taskmy-new-tag") roughly one run in
    three, and persisted the rename. The autofocus now skips whenever focus already sits on a
    control inside the panel, so the panel still focuses the title on open but never takes focus
    away from a user.

  Covered by a new regression guard,
  `packages/ui/src/kanban/components/__tests__/DetailPanel.title-focus.test.tsx`.

  Also adds the stable test hooks the parent-links e2e spec was already written against but which
  did not exist: `data-role="task-card"`, `data-role="relation-group-rows"`, `data-role="detail-panel"`,
  `data-role="child-count"`, and `data-child-chip` on the card's child chip. Tag pills gain
  `data-testid="tag-pill"` / `data-tag="<tag>"`, because a text lookup for a tag is ambiguous — the
  same string appears in the pill, on the card, and inside the "task saved" toast.

  `vibeflow status` no longer exits 0 when it cannot reach the backend, and no longer reports
  "Could not reach backend" for the two cases that are not network failures (a revoked token,
  and a request that never had a board selected). A new `--json` flag emits the standard envelope
  for scripts. `status` is now classified as intentionally-unexposed MCP surface, since the flag
  has no MCP counterpart.

- de435d2: comment send button arrow now points up (message flows out of the composer) instead of left, matching modern send-button convention
- a894dde: fix(cli, ui): engine-written files carry an explicit system flag instead of name matching

  `TaskFileRef` / `FileInfo` / `FileEntry` gain an optional `system?: boolean`,
  stamped at write time: `saveFile()` accepts `{ system: true }`, and all
  engine writers pass it (verify evidence via `storeEvidence()` plus the
  page-diff back-fill, and both server baseline routes). User uploads (UI
  upload route, overlay paste, MCP `attachFile()`, `--report-file`) default
  to unflagged. The kanban `FilesList` groups by `f.system === true`, so the
  old `baseline-*.json` regex and the dead `{taskId}.png` matcher are gone,
  and the SYSTEM caption now states the timing accurately (baselines at
  annotation time, verify evidence re-captured on every run).

  Pre-flag boards migrate lazily: the existing `migrateLegacyLinkedRefs` hook
  (which already runs on every `saveFile`/`deleteFile`) backfills `system: true`
  onto the 11 known engine filenames — the single remaining place names are
  matched — and the existing `migrateAllLegacyLinkedRefs` sweep (now also run
  once at server startup) covers untouched tasks. The backfill is idempotent
  and never clears a flag.

- c7b7729: fix(ui): stop rendering a JSX source comment as visible text in the task detail panel

  Two lines of developer commentary sat as the first children of the fragment
  `DetailPanel` returns. Inside JSX, `//` is not a comment — an element's children
  are text — so both lines were painted as literal copy above the panel header.

  The note now sits above the `return` where it belongs, and a regression test
  asserts the panel renders no text node that looks like a source comment.

  The test scans the whole render output rather than `#detail-panel`: the leaked
  text renders as a sibling _before_ the `<aside>`, so a guard scoped to the panel
  passes with the bug still present.

- 8005e09: verification verdict is inlined with the task status in the details panel — quieter, more minimal, same tooltips

  The details panel no longer renders the verdict as a separate labelled
  "VERIFICATION" row above the tabs. The verdict now lives inside the status
  chip cluster as one quiet inline note — glyph plus a single word ("Verified"
  muted, "Verification failed" in the warning tone) — right-aligned at the
  row's right edge (`margin-left:auto` on the row, same flex parent) so the
  header reads as a single unit with the verdict hugging the right. The hover
  tooltip, aria-labels, `data-verify-state`, and the `#dp-verify-row`
  container (span first child) are unchanged.

- da59560: show the verification verdict in the activity feed, the task details, and on hover

  The panel's activity feed now flags the entries that carry a verification
  verdict: a status transition that carries the task's tri-state `verified` flag
  and lands in a verdict lane renders as `activity-verify--pass|--fail`, and the
  `**Cannot verify:**` system comment renders as `activity-verify--cannot` —
  each with a minimal left-border accent and a hover tooltip that says what the
  verdict means. Ordinary comments and verdict-less status changes stay plain
  (the lane gate stays single-sourced in `VerifyIndicator`).

  The detail panel header shows a `Verification` row with the shared
  `VerifyIndicator` glyph and label, and the glyph's hover tooltip now spells
  out who attested what ("the agent attested this task IS / is NOT implemented
  correctly") on the card, the child rows and the details pane. The
  `Cannot verify` marker regex was also corrected to match the string the CLI
  actually writes (`**Cannot verify:**` — colon inside the bold), which the
  feed's special rendering never matched before.

## 0.3.4

### Patch Changes

- 11cc93f: Make "drop after this card" reachable again on the Kanban board.

  While a drag is active every childless card renders the dashed **Drop to add as
  first child** slot inside its `<article>`, and `classifyForDropIntent` measured
  that whole article. The article rect therefore included the slot, which pushed
  the 'after' band off the card and onto the slot itself: the bottom band began
  _below_ the card content, so aiming at the lower part of a hovered card always
  resolved to make-child. Measured on a real board, a card's article spanned
  250–334px with the 'after' band starting at y>302 — while the slot occupied
  305–329. There was no 'drop after' gesture to aim at; the only reachable
  outcomes were "before" (top band) and "make child".

  Classification now runs against the card's **content** rect — the article minus
  the drop slot — so the bands stay on the card: the top band, the centre
  make-child zone and the bottom 'after' band are all reachable, including on
  short cards. A cursor on the slot itself stays centre/make-child, which is what
  the slot is for. A drag with no slot rendered classifies exactly as before, and
  the make-child pill keeps its existing behaviour (only a cursor that has left
  the card pins to centre).

  Fixes the classification only — the slot still occupies layout while a drag is
  active, so cards below the drag source still shift down slightly. Covered by
  `classify-for-drop-intent.test.ts`, a `KanbanBoard.dnd` case that drives a real
  drop with the slot mounted, and a new `dnd-all-surfaces` "Surface 5" browser
  test that drags onto a card's bottom band and asserts a reorder (it linked a
  parent before this fix).

## 0.3.3

### Patch Changes

- Replace the `--verified` / `--verify-failed` / `--unset-verified` attestation flags with a single tri-state `--set-verify pass|fail|cannot` flag plus `--verify-reason` (required for `cannot`). BREAKING: the three old flags and `--skip-verify` are removed — callers must switch to `--set-verify`. Semantics: `pass` attests the task IS implemented correctly (verified=true, green badge, review allowed); `fail` attests it is NOT correct (verified=false, amber badge, review BLOCKED); `cannot` with `--verify-reason "<why>"` clears the verdict to absent (no badge) and records the reason in the task's activity so the detail panel shows it. Omitting a verdict on an annotated task at the review transition now blocks with an error naming all three options (`--set-verify pass|fail|cannot`).

## 0.3.2

### Patch Changes

- 2ffc278: Draw one status mark per kanban card. The card's leading slot was assembled inline in two places and the copies disagreed: the single-row card (the done lane and the compact view) chose one glyph, while the multi-row card appended a loader, a verify glyph and an unread dot. An in-progress card that was also verified painted up to three marks, and its title started 27px further right than the card below it; a verified review card showed the verdict plus the unread dot. Both layouts now draw the slot through one shared component that picks a single mark by a documented precedence — verify verdict, in-flight activity, done affordance, unread dot, lane dot — inside a fixed-width box, so every card in a lane starts its title at the same x. A verify verdict is also now shown only in the review and done lanes, on cards and on child rows; backlog / todo / in-progress keep their plain status glyph, which means the in-progress + verified pair (a loader beside a check) no longer renders anywhere. The verdict tooltips now state the correctness verdict — "Verified — implemented correctly" / "Failed verification — not implemented correctly" — instead of "Verification failed".
- 1c4374c: Show all three verify states on kanban cards. The only verify marker used to be a `✓ VERIFIED` chip gated on the `done` column, but verify runs before `review`, so a verified task sitting in review — the normal end state — showed nothing, and a FAILED verify looked exactly like one that never ran. A verify verdict now rides the leading icon slot on every card and child row: a check for passed, an alert for failed, and nothing when there is no verdict. It sits beside the in-progress loader instead of replacing it, so an in-progress task that is also verified reads correctly, and it names itself (`title`/`aria-label`: "Verified" / "Verification failed") so the state never relies on colour alone. The `done` chip is replaced by this glyph so a card never carries two markers for one fact.

  The persisted `verified` flag is now genuinely tri-state. Reading a task preserves an absent flag as `undefined` instead of collapsing it to `false`, and claiming a task (status → in-progress) clears the flag rather than writing `false`; `false` therefore uniquely means "the last verify failed" and `undefined` means "never verified". On a failed verify the CLI now ends with an explicit next step — "fix the issues above, then re-run: `vibeflow verify <task-id>`" — instead of stopping at the error.

- 26473be: The verification badge is no longer shown on Research tasks. The verdict gate was scoped to the review and done lanes but never looked at the task's type, so a Research task that carried a `verified` value rendered the amber "failed verification" glyph — a verdict about a UI change that Research tasks never make (they produce a findings report, not code). The gate is now one predicate, read by the cards and the child rows alike, that requires a verdict lane AND a type that can be verified: Research is excluded, and the stored values are left untouched (only their display stops). Every other type the store carries still shows its verdict — Enhancement, Feature and Chore, and the tasks with no type at all, which resolve to the generic Task everywhere else in the board.

  The leading status slot is no longer reserved in a lane that draws no mark. The slot's width was reserved unconditionally so that titles could not shift between cards of the same lane (the "3 marks / title moves 27px" fix), which left an empty 11px gutter before the title of any card with no mark — and an empty 12px one in the single-row (done and compact) layout, whose lane-dot fallback had a colour but no box and so rendered 0px wide. The reservation is now decided once per lane: a lane that draws at least one mark keeps reserving for all of its cards, so their titles stay aligned; a lane that draws none reserves nothing and its titles sit flush. The row layout's lane dot now has a real 7px box.

- be485d2: Cancel in the kanban Settings modal now undoes a theme changed on the Theme tab instead of leaving it applied. Selecting a theme applies a live preview only; Apply commits it, while Cancel, the X, Escape and the backdrop rewind both the applied theme and the stored preference to the value the modal opened with. The shared `SettingsModal` stays appearance-agnostic: its `appearance` slot may now be a render function that receives a per-open lifecycle handle, which is how the CLI's theme switcher takes part in Apply and Cancel. Choosing "System" reverts to whatever was stored before, including clearing the key again.
- 8d3fd54: Move the kanban theme picker into its own Settings tab and strip it back to a compact swatch grid. The shared `SettingsModal` now renders the `appearance` slot in a dedicated tab named by the surface (`appearanceTab`) instead of appending it to the bottom of the Board tab, so the modal stays appearance-agnostic and other consumers keep their two tabs. Each choice is now one chip — the registry preview swatch plus the theme name — with the per-option descriptions reduced to a native tooltip and the group hint moved to screen-reader-only text; keyboard navigation, focus visibility, radio semantics and the selected state (a check on the active chip) are unchanged.

## 0.3.1

### Patch Changes

- Kanban and overlay annotate task now has Advanced collapsible area where label and priority can be set

## 0.3.0

### Minor Changes

- 5489c28: Split FilesList into user attachments and system-captured files groups. System files (baselines, screenshots) are collapsed by default with a "Captured by Vibeflow" label.
- 1753223: Add collapsed Advanced section in add-task overlay for tags and priority

## 0.2.0

### Minor Changes

- 148cd3c: Kanban: new Compact view mode (Board | Compact | List). Compact shows one-line rows across all lanes — no tags, no comment/file counts. Done lane fits cards to screen height with "+N more" indicator. Overlay: add-task dialog now has an Advanced section with tag chips and priority selector.
- c57b423: Verify gate: optional enforcement in Settings > Enforcement. When ON, agents must run `vibeflow verify` before setting status to review. Auto-skips for non-UI tasks. `--skip-verify` flag available as bypass.

### Patch Changes

- dbff0c7: fix(ui): align VibeflowIcon bar geometry with brand mark (centered bars, uniform width)

## 0.1.3

### Patch Changes

- cad1cea: feat(kanban): limit done lane to10 items with hidden count indicator

  The done lane now shows a maximum of10 task cards. When there are more than10 done tasks, a dashed-border indicator card appears showing how many tasks are hidden and suggesting to use search to find them. No scrollbar in done lane (overflow-y: hidden).

## 0.1.2

### Patch Changes

- c917033: Increase kanban multi-select long-press timeout to 750ms with drag cancellation

## 0.1.1

### Patch Changes

- df7ecd6: Fix agent picker dropdown closing the detail panel. The outside-click handler on DetailPanel now correctly ignores clicks on the portaled agent picker dropdown, matching the existing behavior for model picker dropdowns and modal backdrops.
- defc6cf: Fix multi-select drag & drop to preserve relative order of selected tasks. Previously, all selected tasks were appended to the column bottom. Now they are inserted at the drop position with correct sort keys computed from the final arrangement. Added e2e Playwright test verifying the behavior.
