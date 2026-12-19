/**
 * The slice of pi's extension API this package compiles against.
 *
 * WHY A LOCAL SUBSET AND NOT THE REAL PACKAGE (decision D3): the published
 * `@earendil-works/pi-coding-agent` is a ~158 MB devDependency, and an
 * extension only ever touches a handful of members — `pi.on`, a send into the
 * session, and a little `ctx.ui`. Vendoring the surface keeps installs small
 * and keeps this package free of a build-order dependency on pi itself.
 *
 * THE COST OF DOING IT THIS WAY: these types can drift from pi's real ones
 * without a compile error. The drift alarm is the e2e leg that loads the built
 * extension into a real `pi` process (child D) — not a unit test, because a
 * unit test would be asserting against these same definitions.
 *
 * Field shapes are quoted from `@earendil-works/pi-coding-agent/docs/extensions.md`
 * and the installed `dist/core/agent-session.js` (verified while planning).
 */

/** What an extension may ask the running session to accept. */
export type SendUserMessageOptions = {
  /**
   * Required whenever the agent is NOT idle: without it `sendUserMessage`
   * throws "Agent is already processing. Specify streamingBehavior ('steer' or
   * 'followUp')" (verified: `agent-session.js` throws for a streaming session
   * and returns void either way, so a caller cannot inspect the result).
   */
  deliverAs?: "followUp" | "steer";
  /** Never enabled here: a chat line is prose, not a slash command. */
  expandPromptTemplates?: boolean;
};

/** A text part of a user message (pi's `TextContent`). */
export interface SendTextPart {
  type: "text";
  text: string;
}

/**
 * An image part (pi's `ImageContent`): base64 payload + mime type. pi's own
 * definition, quoted from pi-ai's `types.d.ts`, so a harness that accepts
 * `sendUserMessage(content[])` gets exactly what it expects.
 */
export interface SendImagePart {
  type: "image";
  data: string;
  mimeType: string;
}

export interface ExtensionUi {
  /** Footer status — one line, replaced by id. Used for the approval stall. */
  setStatus(id: string, text: string | undefined): void;
  /** A transient toast; never used for anything a person must read. */
  notify(message: string, level?: "info" | "warn" | "error"): void;
}

/** The context handed to every handler. */
export interface ExtensionContext {
  /** The directory pi was started in — the anchor for `.vibeflow` lookup. */
  cwd: string;
  /** `"tui" | "rpc" | "json" | "print"`; only an interactive session attaches. */
  mode: string;
  ui: ExtensionUi;
  /**
   * Whether the agent is running (pi 1.5.0 `dist/core/extensions/types.d.ts`,
   * `ExtensionContext.isIdle`). It lives HERE, on the context — not on the API
   * the factory receives. Reading it off the API returned `undefined` forever
   * and every message typed mid-turn threw "Agent is already processing"
   * (ticket pcfir5slreso7mcw6jiqgo7e). The e2e drift guard pins this ownership.
   */
  isIdle?(): boolean;
}

/** The factory argument: register handlers, send into the session, nothing else. */
export interface PiExtensionApi {
  on<E extends PiEventName>(
    event: E,
    handler: (event: PiEventMap[E], ctx: ExtensionContext) => unknown,
  ): void;
  /** Inject a user message into THIS session (no new process, no new context). */
  sendUserMessage(
    content: string | Array<SendTextPart | SendImagePart>,
    options?: SendUserMessageOptions,
  ): void;
}

/**
 * A text delta from the model's stream.
 *
 * TWO SHAPES EXIST and both must be honoured: pi's RPC stdout emits
 * `assistantMessageEvent: { type: "text_delta", delta }` (an INCREMENT), while
 * some harness builds expose cumulative `text`. Treating an increment as
 * cumulative silently produced zero frames — the panel went live and then
 * nothing arrived, which is exactly how this was found.
 *
 * `type` names which stream the chunk belongs to; pi's `AssistantMessageEvent`
 * union (pi-ai `types.d.ts`) declares it on EVERY variant, so when it is
 * present it is authoritative and frames.ts maps by it:
 *
 *   - `"text_delta"`     — the reply text; the only chunk appended to the
 *                          running text and the only one streamed as a delta
 *   - `"thinking_delta"` — the model's REASONING; announced once as a
 *                          "thinking" status, never reply text
 *   - `"toolcall_delta"` — tool-call argument JSON; never prose, never a frame
 *
 * The remaining variants (`start`, `*_start`, `*_end`, `done`, `error`) carry
 * no `delta`. A delta whose `type` is missing is not a shape pi has ever
 * emitted here — see the rule in frames.ts: it stays silent.
 */
export interface MessageUpdateEvent {
  /** Cumulative assistant text so far (see `assistantMessageEvent` for the alternative). */
  text?: string;
  /** The incremental form pi actually emits, tagged with its stream. */
  assistantMessageEvent?: { type?: string; delta?: string };
}

export interface ToolCallEvent {
  /** pi's own id for the call, shared by `tool_call` and `tool_result`. */
  toolCallId?: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
}

export interface UiPromptEvent {
  /** Which local prompt blocked the session: confirm, select, input, editor. */
  kind?: string;
}

/**
 * The events this extension subscribes to. A closed union on purpose: a
 * misspelt event is a compile error rather than a handler that never fires
 * (which would look exactly like "streaming is broken").
 */
export interface PiEventMap {
  session_start: { cwd?: string };
  session_shutdown: Record<string, never>;
  message_update: MessageUpdateEvent;
  /**
   * A message finished — pi's TERMINAL event for a message (pi 1.5.0 builds
   * `message_update` as exactly `{type, message, assistantMessageEvent}` and
   * never flags it done), so the settled message frame is wired here.
   */
  message_end: { message: { role?: string } };
  tool_call: ToolCallEvent;
  tool_result: ToolCallEvent;
  agent_settled: Record<string, never>;
  ui_prompt_start: UiPromptEvent;
  ui_prompt_end: UiPromptEvent;
}

export type PiEventName = keyof PiEventMap;
