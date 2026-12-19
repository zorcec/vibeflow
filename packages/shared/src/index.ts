// Collab types
export type {
  UserId,
  WorkspaceId,
  RoomKey,
  UserPresence,
  PresenceArea,
  ClientEvent,
  ServerEvent,
  RedisEnvelope,
  Base64Bytes,
  DocJoinRequest,
  DocSyncMessage,
  DocUpdateMessage,
  DocAwarenessMessage,
  DocLeaveMessage,
  DocClientMessage,
} from "./collab-types";
// Value export (not `export type`): the ws server emits this subtype.
export { BOARD_REVISION_EVENT_TYPE } from "./collab-types";

// Schemas
export {
  TASK_DESCRIPTION_MAX,
  formatDescriptionTooLong,
  taskStatusValues,
  createWorkspaceSchema,
  createProjectSchema,
  createBoardSchema,
  createTaskSchema,
  updateTaskSchema,
  deleteTaskSchema,
  listTasksSchema,
  createCommentSchema,
  updateCommentSchema,
  deleteCommentSchema,
  listCommentsSchema,
  deviceInitResponseSchema,
  devicePollRequestSchema,
  devicePollResponseSchema,
} from "./schemas";
export type { SaasTaskStatus } from "./schemas";

// Shared fuzzy search (one ranker for CLI/MCP/web/v0 — ticket mq8azbxthl824162fnr4at49).
// Node-free: safe for the CLI browser overlay bundle.
export {
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_PREFETCH_CAP,
  SEARCH_ORDER,
  tokenizeSearchQuery,
  fuzzyScoreTokens,
  rankFuzzySearch,
} from "./fuzzy-search";
export type { FuzzyHaystack, FuzzyHit } from "./fuzzy-search";

// Agent registry — ONE shape for the local board, the hosted v0 API, the CLI
// and the MCP tools (ADR-0008; ticket q1mccsp5).
export {
  AGENT_ROLES,
  AGENT_HARNESSES,
  AGENT_NAME_MAX,
  AGENT_MODEL_MAX,
  AGENT_ERROR_CODES,
  AGENT_ERROR_STATUS,
  AGENT_WIRE_FIELDS,
  LOCAL_TEAM_MAX_AGENTS,
  ROLE_NOTIFY_DEFAULT,
  defaultNotifyForRole,
  attachRegistration,
  normalizeAgentName,
  agentNameKey,
  agentNameError,
  normalizeAgentModel,
  agentModelError,
  agentModelFromSettings,
  agentErrorStatus,
  agentAlreadyLiveRefusal,
  liveAgentConflict,
  agentSchema,
  agentRowSchema,
  agentWithPresenceSchema,
  serializeAgentRow,
  compareAgentsForList,
  listAgentsResponseSchema,
  createAgentSchema,
  updateAgentSchema,
  agentSettingsSchema,
  agentNotificationFilterSchema,
  parseAgentNotificationFilter,
  notificationFilterFromSettings,
  resolveFrontDoor,
  boardBriefSchema,
  normalizeBoardBriefText,
  BOARD_BRIEF_MAX_CHARS,
} from "./agent-registry";
export type {
  Agent,
  AgentRow,
  AgentRole,
  AgentHarness,
  AgentSettings,
  AgentNotificationFilter,
  AgentWithPresence,
  ListAgentsResponse,
  CreateAgentInput,
  UpdateAgentInput,
  AgentErrorCode,
  AgentLiveRefusal,
  AttachRegistration,
  AttachRegistrationAction,
  AttachRegistrationInput,
  LiveAgentHolder,
  FrontDoorCandidates,
  BoardBrief,
} from "./agent-registry";

// The result block (`{done, changed[], blocked, verify}`) — ONE reader for the
// CLI submit warning and `tasks --aggregate`.
export { parseResultBlock, RESULT_BLOCK_SHAPE } from "./result-block";
export type {
  TaskResultBlock,
  ResultBlockCheck,
  ResultBlockProblem,
  ResultBlockProblemCode,
} from "./result-block";

// Utils
export {
  generateId,
  userColor,
  buildRoomKey,
  parseRoomKey,
  slugify,
} from "./utils";

// Compression policy (single source of truth for CLI uploads + server
// at-rest storage — both sides implement their thin wrappers on top).
export {
  BROTLI_ENCODING,
  BROTLI_QUALITY,
  COMPRESSIBLE_EXTENSIONS,
  isCompressibleTextArtifact,
  shouldStoreCompressed,
} from "./compression";

// Push-delta hashing (canonical JSON + sha256) lives in the `./delta-hash`
// SUBPATH and is deliberately NOT re-exported from this barrel. It imports
// `node:crypto`, so a re-export here makes every consumer of this index pull
// it in — including the CLI's browser-target overlay bundle, whose esbuild
// pass fails outright with `Could not resolve "node:crypto"`. Import it as
// `@vibeflow-tools/shared/delta-hash`.
// The canonical TaskRecord schema below is node-free (zod only) and IS safe
// to re-export from this barrel. Hashing still lives in `./delta-hash`; mix
// the two only in Node runtimes:
//   import { parseTaskRecord } from "@vibeflow-tools/shared";
//   import { hashTaskRecord } from "@vibeflow-tools/shared/delta-hash";
export {
  TASK_RECORD_SCHEMA_VERSION,
  TASK_RECORD_DESCRIPTION_MAX,
  PERSISTED_COMMENT_TEXT_MAX,
  TASK_RECORD_STATUSES,
  TASK_RECORD_COMMENT_AUTHORS,
  TASK_RECORD_COMMENT_TYPES,
  TASK_RECORD_SOURCES,
  TASK_RECORD_LINK_TYPES,
  ISO_8601_UTC_RE,
  isRecordAuthorEmail,
  TaskLinkRecordSchema,
  TaskCommitRecordSchema,
  TaskCommentRecordSchema,
  TaskFileRecordSchema,
  TaskRecordSchema,
  parseTaskRecord,
  validateRecordDomain,
  toCanonicalBytes,
} from "./task-record";
export type {
  TaskRecordStatus,
  TaskLinkRecord,
  TaskCommitRecord,
  TaskCommentRecord,
  TaskFileRecord,
  TaskRecord,
  RecordIssue,
} from "./task-record";

// Signed webhooks (scheme documented in ./webhooks)
export {
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_VERSION,
  WEBHOOK_DEFAULT_MAX_AGE_SEC,
  WEBHOOK_MAX_FUTURE_SKEW_SEC,
  signWebhookBody,
  verifyWebhookSignature,
} from "./webhooks";
export type { SignedWebhook, VerifyWebhookOptions } from "./webhooks";

// Agent streaming chat contract (transport-free — see ./stream-protocol)
export {
  STREAM_PROTOCOL_VERSION,
  STREAM_FRAME_KINDS,
  STREAM_AGENT_FRAME_KINDS,
  STREAM_MESSAGE_STATUSES,
  STREAM_MESSAGE_STATUS_RANK,
  STREAM_ACK_STATUSES,
  STREAM_CLIENT_ID_MAX,
  STREAM_ROLES,
  STREAM_TOOL_STATUSES,
  STREAM_CLOSE_REASONS,
  STREAM_TEXT_MAX,
  STREAM_INPUT_IMAGE_MAX_COUNT,
  STREAM_INPUT_IMAGE_MAX_CHARS,
  STREAM_INPUT_IMAGE_MIME_TYPES,
  streamInputImageSchema,
  STREAM_BATCH_MAX_FRAMES,
  STREAM_BATCH_FLUSH_MS,
  STREAM_BATCH_FLUSH_BYTES,
  STREAM_RING_MAX_FRAMES,
  STREAM_RING_MAX_BYTES,
  STREAM_HEARTBEAT_MS,
  STREAM_AGENT_TTL_MS,
  STREAM_AGENT_STATUSES,
  STREAM_PING_INTERVAL_MS,
  STREAM_PING_MISS_LIMIT,
  STREAM_PING_TIMEOUT_MS,
  deriveAgentStatus,
  streamFrameInputSchema,
  streamFrameSchema,
  streamFramesBatchSchema,
  streamAgentHelloSchema,
  streamEndSchema,
  streamViewerInputSchema,
  streamFramePushSchema,
  streamToolRefSchema,
  streamReceiptSchema,
  streamAckSchema,
  parseStreamAgentHello,
  parseStreamFramesBatch,
  parseStreamViewerInput,
  parseStreamAck,
  isStreamTextWithinLimit,
} from "./stream-protocol";
export type {
  StreamInputImage,
  StreamFrameKind,
  StreamMessageStatus,
  StreamAckStatus,
  StreamReceipt,
  StreamAck,
  StreamRole,
  StreamToolStatus,
  StreamCloseReason,
  StreamToolRef,
  StreamFrame,
  StreamAgentHello,
  StreamRegistered,
  StreamOpen,
  StreamInputRequest,
  StreamFramesBatch,
  StreamEnd,
  StreamClose,
  StreamHeartbeat,
  StreamPing,
  StreamPong,
  StreamAgentStatus,
  StreamFramesPush,
  StreamViewerInput,
  StreamChatOpenResponse,
  StreamAgentInbound,
  StreamAgentOutbound,
  StreamViewerOutbound,
  StreamViewerInbound,
} from "./stream-protocol";
