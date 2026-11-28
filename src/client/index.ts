/**
 * `@mrck-labs/execution-host-protocol/client` — one client for an execution
 * host (MAR-3638).
 *
 * The package root is the wire contract and stays transport-free; this subpath
 * is the one place it meets HTTP and SSE. It is built to plain JavaScript with
 * explicit extensions and has no dependencies beyond the contract beside it,
 * so a consumer that cannot build — Node running TypeScript by type stripping
 * — loads it as it is.
 */

export {
  ExecutionStartInstructionsError,
  type ExecutionStartInstructionsErrorCode,
  hostTakesInstructions,
} from "./instructions.js";
export {
  ExecutionInlineAttachmentsError,
  hostTakesInlineFiles,
  type ExecutionInlineAttachmentsErrorCode,
} from "./attachments.js";
export { type ExecutionHostApi } from "./api.js";
export {
  createExecutionHostClient,
  type ExecutionAttachmentDownloadOptions,
  type ExecutionCommandOptions,
  type ExecutionCommandResult,
  type ExecutionDeleteSessionResult,
  type ExecutionHostClient,
  type ExecutionHostClientOptions,
  type ExecutionHostProfileReading,
  type ExecutionRequestOptions,
  type ExecutionSessionPatchResult,
  type ExecutionStartResult,
  type ExecutionWarningsNotice,
} from "./client.js";
export {
  type ExecutionAttachmentDownloadKind,
  type ExecutionAttachmentDownloadResult,
} from "./attachment-download.js";
export {
  executionRetryDelayMs,
  type ExecutionFollowEnd,
  type ExecutionFollowEnvelopeInfo,
  type ExecutionFollowGap,
  type ExecutionFollowOptions,
  type ExecutionFollowSkip,
  type ExecutionFollowStatus,
  type ExecutionSessionFollow,
} from "./follow.js";
export {
  ExecutionSessionPatchError,
  hostTakesPermissionModes,
  hostTakesSettled,
  type ExecutionSessionPatchErrorCode,
} from "./session-patch.js";
export {
  ExecutionStartWorksInError,
  hostTakesWorksIn,
  type ExecutionStartWorksInErrorCode,
} from "./works-in.js";
export {
  ExecutionStartBrowserError,
  hostTakesChrome,
  type ExecutionStartBrowserErrorCode,
} from "./browser.js";
export {
  ExecutionInteractionResponseError,
  hostTakesStructuredInteractions,
  type ExecutionInteractionResponseErrorCode,
} from "./interactions.js";
export {
  hostEnforcesFileReach,
  hostEnforcesStartRequirements,
  parseExecutionHostHealth,
  SUPPORTED_EXECUTION_HOST_API_VERSIONS,
  type ExecutionHostConnectionStatus,
  type ExecutionHostHandshake,
  type ExecutionHostHealth,
  type ExecutionHostProviderReadiness,
} from "./health.js";
export {
  ExecutionHostError,
  ExecutionStartFileReachError,
  ExecutionStartRequirementsError,
  type ExecutionHostErrorKind,
  type ExecutionStartFileReachErrorCode,
  type ExecutionStartRequirementsErrorCode,
} from "./http.js";
export {
  ExecutionOneShotError,
  type ExecutionOneShotErrorCode,
  type ExecutionOneShotOptions,
  type ExecutionOneShotResult,
} from "./oneshot.js";
export {
  EXECUTION_CAUGHT_UP_EVENT,
  EXECUTION_REPLAY_EVENT,
  decodeExecutionCaughtUp,
  nextExecutionStreamPhase,
  readExecutionSeq,
  type ExecutionSeqReading,
  type ExecutionStreamPhase,
} from "./sequence.js";
export {
  decodeExecutionSessionSnapshot,
  type ExecutionSessionSnapshot,
  type ExecutionSessionSnapshotTurn,
} from "./snapshot.js";
export {
  decodeExecutionSessionChanges,
  EXECUTION_SESSION_CHANGES_UNAVAILABLE_STATUS,
  type ExecutionSessionChangesResult,
} from "./session-changes.js";
export {
  decodeExecutionSessionList,
  encodeExecutionSessionListQuery,
  type ExecutionSessionList,
  type ExecutionSessionListQuery,
  type ExecutionSessionSummary,
  hostSaysStartedBy,
} from "./session-list.js";
export { createSseParser, type SseFrame } from "./sse.js";
export {
  type ExecutionDeltaMode,
  type ExecutionEventStreamOptions,
  type ExecutionStreamFrame,
} from "./stream.js";
export {
  ExecutionTaskOutputError,
  hostReadsTaskOutput,
  type ExecutionTaskOutputErrorCode,
  type ExecutionTaskOutputOptions,
  type ExecutionTaskOutputResult,
} from "./task-output.js";

export { hostRecordsTurnUsage } from "./turn-usage.js";

export {
  ExecutionMcpError,
  hostManagesMcpConnections,
  type ExecutionMcpErrorCode,
} from "./mcp.js";

export {
  ExecutionStartSelectionError,
  hostTakesSelections,
  type ExecutionStartSelectionErrorCode,
} from "./selections.js";
