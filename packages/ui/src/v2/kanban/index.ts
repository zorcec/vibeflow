// V2 kanban data types (canonical Task re-exported alongside v2 view fields)
export type {
  Comment,
  FileEntry,
  Priority,
  Task,
  TaskStatus,
  TaskType,
  V2ActionEvent,
  V2BoardData,
  V2Filter,
  V2KanbanHandlers,
  V2MoveEvent,
  V2PanelMode,
  V2PanelSection,
  V2StatusFilter,
  V2CreateResult,
  V2DeleteOptions,
  V2Task,
  V2TaskChange,
  V2TaskDraft,
  V2Theme,
  V2ToastMessage,
  V2User,
} from "./types";

// Canonical helpers shared with the v2 board
export {
  v2StatusTone,
  v2StatusLabel,
  v2StatusClass,
  v2PriorityLabel,
  v2PriorityClass,
  v2TaskCode,
  v2ParentId,
  v2IsRoot,
  v2ChildrenOf,
  v2CountDescendants,
  v2DescendantIds,
  v2CanNest,
  v2ProgressOf,
  v2FileCount,
  v2UserFor,
  v2UserInitials,
  v2UserToneFor,
  v2OrderTasks,
  v2FormatRelative,
  v2TaskMatchesQuery,
  v2MatchesFilter,
  v2StatusOptions,
  v2PriorityOptions,
  v2TypeOptions,
  v2TypeLabel,
  v2AssigneeOptions,
  v2NextTaskIdentity,
  v2DefaultType,
  V2_LANES,
  V2_PRIORITIES,
  V2_FILTERS,
  V2_STATUS_FILTERS,
} from "./utils";
export type { V2Progress } from "./utils";

// Controller (host adapters can drive the board directly too)
export { useV2Kanban, makeDraft, draftFromTask } from "./useV2Kanban";
export type {
  UseV2KanbanOptions,
  V2FlipRequest,
  V2KanbanController,
} from "./useV2Kanban";
export { useV2Drag } from "./useV2Drag";
export type {
  V2DragApi,
  V2DragState,
  V2DragTarget,
  UseV2DragOptions,
} from "./useV2Drag";

// V2 kanban components
export { V2KanbanApp } from "./V2KanbanApp";
export type { V2KanbanAppProps } from "./V2KanbanApp";
export { V2Header } from "./V2Header";
export type { V2HeaderProps } from "./V2Header";
export { V2FilterBar } from "./V2FilterBar";
export type { V2FilterBarProps } from "./V2FilterBar";
export { V2LanePager } from "./V2LanePager";
export type { V2LanePagerProps } from "./V2LanePager";
export { V2Board } from "./V2Board";
export type { V2BoardProps } from "./V2Board";
export { V2Lane } from "./V2Lane";
export type { V2LaneProps } from "./V2Lane";
export { V2TaskCard } from "./V2TaskCard";
export type { V2TaskCardProps } from "./V2TaskCard";
export { V2CardSubtasks } from "./V2CardSubtasks";
export type { V2CardSubtasksProps } from "./V2CardSubtasks";
export { V2DetailPanel } from "./V2DetailPanel";
export type { V2DetailPanelProps } from "./V2DetailPanel";
export { V2TaskForm } from "./V2TaskForm";
export type { V2TaskFormProps } from "./V2TaskForm";
export { V2MetaGrid } from "./V2MetaGrid";
export type { V2MetaGridProps } from "./V2MetaGrid";
export { V2SubtaskList } from "./V2SubtaskList";
export type { V2SubtaskListProps } from "./V2SubtaskList";
export { V2MoveMenu } from "./V2MoveMenu";
export type { V2MoveMenuProps } from "./V2MoveMenu";
export { V2Comments } from "./V2Comments";
export type { V2CommentsProps } from "./V2Comments";
export { V2Files } from "./V2Files";
export type { V2FilesProps } from "./V2Files";
export { V2AgentLiveStrip } from "./V2AgentLiveStrip";
export type { V2AgentLiveStripProps } from "./V2AgentLiveStrip";
export { V2Toast } from "./V2Toast";
export type { V2ToastProps } from "./V2Toast";
