// Kanban shared types
export type {
  TaskType,
  Task,
  TaskStatus,
  TaskLink,
  Priority,
  Comment,
  FileEntry,
  Column,
  PanelState,
  TaskModalState,
  FilePreviewState,
  ViewMode,
  AppSettings,
  KanbanApi,
  LiveActivity,
  LiveActivityState,
  PresenceArea,
  PresenceEntry,
  DescriptionSelection,
  DescriptionDocBinding,
} from "./types";

// Responsive view state
export {
  MOBILE_VIEWPORT_MAX_WIDTH,
  resolveMobileOverrideAfterResize,
  resolveResponsiveView,
} from "./viewState";

// Kanban shared utilities
export {
  mergeTaskFromPayload,
  commentListSignature,
} from "./task-merge";
export {
  taskMatchesQuery,
  filterTasksByQuery,
  SEARCH_DEBOUNCE_MS,
} from "./search";
export type { SearchableTask } from "./search";
export { useDebouncedValue } from "./useDebouncedValue";
export {
  MINIMAL_FIELDS,
  verifyLabel,
  verifyFoldedIntoStatusMove,
  tagSetKey,
  normalizeTagList,
  parseTagKey,
  diffTagLists,
  resolveTagChange,
  formatTagChange,
  linkSetKey,
  diffTaskFields,
} from "./fieldChanges";
export type { FieldChange } from "./fieldChanges";
export {
  renderMarkdown,
  isNewComments,
  markCommentsSeen,
  formatFileSize,
  formatDate,
  formatBoardTitle,
  generateSortKeyBetween,
  initialSortKeys,
  compareTaskOrder,
  compareDoneOrder,
  computeReorder,
  maxSortKey,
  computeBackfillPlan, // one-time sortKey backfill planner (see docs/plans/sortkey-fix.md)
} from "./utils";
export type { ReorderPatch, ReorderResult, BackfillTask } from "./utils";

// Shared image-ingest transform (browser-safe core, zero deps).
export {
  MAX_INGEST_WIDTH,
  LOSSY_WEBP_QUALITY,
  classifyImageUpload,
  decideImageTransform,
  withTrueExtension,
  buildPasteFilename,
  extensionForMime,
  stripJpegMetadata,
  hasBrowserImagePipeline,
  transformRgbaUpload,
  transformImageForUpload,
} from "./imageTransform";
export type {
  ImageKind,
  ImageTransformBranch,
  ImageTransformDecision,
  TransformedUpload,
} from "./imageTransform";
export {
  configureImageCodecs,
  configureWasmBaseUrl,
  encodeLosslessWebp,
  encodeLossyWebp,
  decodeWebp,
  resizeRgbaToWidth,
} from "./imageCodecs";
export type {
  RgbaImage,
  WasmAssetName,
  WasmBytesLoader,
} from "./imageCodecs";

// Kanban components
export { KanbanBoard, COLUMNS, doneHiddenCount } from "./components/KanbanBoard";
export { KanbanListView } from "./components/KanbanListView";
export { Header as KanbanHeader } from "./components/Header";
// The roster's wire types have their own module (ticket
// g0m65q4f79wpmvoj9dbooyte): the chat and the store need them without needing
// a view, so they are exported from where the parser lives. The view they used
// to sit beside — the header's Watching badge — is DELETED (ticket
// g0m65q4f79wpmvoj9dbooyte): the Team panel is the roster now, and a board with
// no front door simply has no header chip rather than a second, thinner list.
export type {
  WatchingActivity,
  WatchingSnapshot,
  WatchingSubscriber,
} from "./components/subscriber-types";
export { DetailPanel } from "./components/DetailPanel";
export { AgentChatDrawer } from "./components/AgentChatDrawer";
// The board's ONE front-door chat entry (ticket u5klse9cwx5dfu411kxvmkxo):
// the header chat badge. The floating bottom-right `AgentIntercom` launcher was
// removed as a duplicate launcher of the same agent (ticket
// h3zraah6444o9ff6z3lriujw).
export { AgentFrontDoorChip } from "./components/AgentFrontDoorChip";
// The Team panel and its data hook (ADR-0009, ADR-0008 item 6; ticket qns74pma).
// ONE component for both boards: the props are plain data + callbacks, and the
// only per-host difference is the optional footer `adSlot` the local board
// fills with the online-version line.
export { TeamPanel } from "./components/TeamPanel";
export type { TeamPanelProps } from "./components/TeamPanel";
export { useAgents, readTeamRefusal } from "./components/use-agents";
export type {
  TeamAgent,
  TeamRefusal,
  UseAgentsOptions,
  UseAgentsResult,
} from "./components/use-agents";
export { useFrontDoorAgent } from "./components/use-front-door";
export type { UseFrontDoorOptions } from "./components/use-front-door";
// The live SESSIONS a roster has no row for (ticket o7o4oj8sn3djgfr0j3wavbuq):
// the panel's optional `sessions` prop is plain data, and this is the shared
// reader each board feeds it from — with its own endpoint and headers.
export { useLiveSessions } from "./components/use-live-sessions";
export type {
  LiveSession,
  UseLiveSessionsOptions,
  UseLiveSessionsResult,
} from "./components/use-live-sessions";
export type {
  FrontDoorAgent,
  AgentFrontDoorChipProps,
} from "./components/AgentFrontDoorChip";
export { AgentStreamChat, AGENT_CHAT_DOCK_WIDTH } from "./components/AgentStreamChat";
export type { ChatFrame, ChatTransport, AgentStreamChatProps } from "./components/AgentStreamChat";
// "Queued N tickets" panel chrome (P2-2, hpgyflru9hi11qvlin9g3nx6): ONE rule
// both boards count with, plus the copy that stays silent at zero.
export {
  queuedTicketCount,
  queuedTicketsLabel,
  QUEUED_TICKET_STATUS,
} from "./queued-tickets";
export type { QueueRow } from "./queued-tickets";
export { openStreamChat, streamSocketUrl } from "./components/chat-client";
export type { OpenStreamChatResult } from "./components/chat-client";
export type {
  AgentChatSubscriber,
  AgentChatMessage,
} from "./components/AgentChatDrawer";
export {
  SendToAgentButton,
  addressedMessage,
  SEND_TO_AGENT_DISABLED_TIP,
} from "./components/SendToAgentButton";
export type { SendToAgentSubscriber } from "./components/SendToAgentButton";
export {
  TaskCard as KanbanTaskCard,
  StatusDot,
  resolveTaskCardBorderColor,
  nextLaneStatus,
  nextLaneLabel,
} from "./components/TaskCard";
export { FilterBar } from "./components/FilterBar";
export type { FilterState } from "./components/FilterBar";
export { SettingsModal } from "./components/SettingsModal";
export type { AppearanceSlotHandle } from "./components/SettingsModal";
// First-run onboarding (ticket eajggnmjdyq226kzfn7yk3mw): the empty-board
// settings tour — DOM-free decision + storage key, tested without a browser.
export {
  KANBAN_ONBOARDED_KEY,
  markOnboarded,
  shouldAutoOpenSettings,
} from "./first-run";
export type { OnboardedStorage, FirstRunState } from "./first-run";
export { ConfirmModal } from "./components/ConfirmModal";
// Exported so it can be storied and consumed by the hosted board: it was a
// public-looking affordance with no public entry point.
export { CopyIdButton, copyTextToClipboard } from "./components/CopyIdButton";
export { TaskActionButton } from "./components/shared/TaskActionButton";
export {
  DeleteConfirmDialog,
  type DeleteChildrenMode,
} from "./components/DeleteConfirmDialog";
export { FilePreviewModal } from "./components/FilePreviewModal";
export { ModalBase } from "./components/ModalBase";

// Shared authorship attribution (ticket 0b7c45c5) — the ONE rule every
// surface reads: the human behind the row, with an agent badge when an
// agent surface wrote it. Exported once here; no local conditionals.
export {
  resolveAttribution,
  attributionGroupKey,
  isAgentVocabulary,
  AGENT_COMMENT_AUTHOR,
  API_COMMENT_AUTHOR,
  AGENT_ACTOR_MARKER,
  API_ACTOR_MARKER,
} from "./attribution";
export type {
  AttributionKind,
  AttributionSource,
  ResolvedAttribution,
} from "./attribution";
export { AgentBadge, AttributionName } from "./components/shared/AttributionBadge";

// Shared sub-components
export { HeaderActionButton } from "./components/shared/HeaderActionButton";
export { TaskDetailsTab } from "./components/shared/TaskDetailsTab";
export { CommentsList } from "./components/shared/CommentsList";
export { CommentsInputArea } from "./components/shared/CommentsInputArea";
export { FilesList } from "./components/shared/FilesList";
export { MarkdownEditableField } from "./components/shared/MarkdownEditableField";
export { AutoExpandTextarea } from "./components/shared/AutoExpandTextarea";
export { MarkdownPreview } from "./components/shared/MarkdownPreview";
export type { TaskHoverInfo } from "../MarkdownPreview";
export {
  findMentionQuery,
  filterMentionCandidates,
  applyMentionQuery,
} from "./components/shared/mention-suggest";
export type {
  MentionCandidate,
  MentionQuery,
} from "./components/shared/mention-suggest";
export { TypePicker } from "./components/shared/TypePicker";
// Canonical type-filter vocabulary (ticket zbew735s) — the filter offers the
// three options from this ONE constant; legacy aliases map via
// `canonicalTaskType` / `matchesTaskTypeFilter` so old values stay findable.
export {
  TASK_TYPE_FILTER_OPTIONS,
  LEGACY_TASK_TYPE_MAP,
  canonicalTaskType,
  matchesTaskTypeFilter,
} from "../task-types";
export { TagPills } from "./components/shared/TagPills";
export { TagInput } from "./components/shared/TagInput";
export { getTagColors } from "./tag-colors";

export {
  RecursiveChildrenTree,
  MAX_TREE_DEPTH,
  TREE_INDENT_PX,
} from "./components/RecursiveChildrenTree";

export { ChildRow } from "./components/ChildRow";

export {
  STATUS_COLORS,
  STATUS_LABELS,
  getStatusColor,
  groupDetailRelations,
  classifyDropZone,
  classifyForDropIntent,
  classifyTreeRowIntent,
  canReparent,
  canDropAsChild,
  computeTreeReorder,
  dragSession,
  getDescendants,
  DROP_BAND_RATIO,
  DROP_BAND_MIN_PX,
  DROP_BAND_MAX_PX,
  DROP_BAND_MIN_CENTRE_PX,
  TREE_DROP_BAND_MIN_CENTRE_PX,
} from "./task-links";
export type {
  DetailRelationRow,
  DetailRelationsGroups,
  DropIntent,
  DropIntentKind,
  TreeReorderPlan,
} from "./task-links";

// Font contract (ticket rrqdvoqkj5) — one stack + vendored files for every surface
/** Single source of truth for the kanban font stack (parity-tested). */
export {
  KANBAN_FONT_FAMILY,
  KANBAN_FONT_STACK,
  KANBAN_FONT_ROUTE,
  KANBAN_FONT_FILES,
} from "./fonts";
export type { KanbanFontFile } from "./fonts";

// Theme registry + resolver + persistence (shared by every kanban consumer)
export {
  THEME_REGISTRY,
  THEMES,
  THEME_STORAGE_KEY,
  DEFAULT_THEME,
  getThemeDefinition,
  isTheme,
  getStoredTheme,
  setStoredTheme,
  clearStoredTheme,
  resolveInitialTheme,
  applyTheme,
  applyInitialTheme,
} from "./theme";
export type { Theme, ThemeDefinition, ThemeBase } from "./theme";
export { default as RelationsSection } from "./components/RelationsSection";
