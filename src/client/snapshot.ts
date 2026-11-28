import {
  decodeExecutionActivitySignal,
  decodeExecutionContextWindow,
  decodeExecutionConversationItem,
  decodeExecutionPermissionConfig,
  decodeExecutionSessionMetadata,
  decodeExecutionSessionWorkspace,
  decodeExecutionTurn,
  decodeExecutionTurnFileChange,
} from "../codecs.js";
import {
  EXECUTION_ATTENTION_STATES,
  EXECUTION_PROTOCOL_VERSION,
  EXECUTION_SESSION_STATUSES,
  type ExecutionActivitySignal,
  type ExecutionAttentionState,
  type ExecutionContextWindow,
  type ExecutionConversationItem,
  type ExecutionDecodeResult,
  type ExecutionDecodeWarning,
  type ExecutionPermissionConfig,
  type ExecutionSessionMetadata,
  type ExecutionSessionStatus,
  type ExecutionSessionWorkspace,
  type ExecutionTurn,
  type ExecutionTurnFileChange,
} from "../types.js";
import {
  decodeExecutionPullRequests,
  type ExecutionPullRequestFact,
} from "../pull-requests.js";
import {
  decodeExecutionSessionStarter,
  type ExecutionSessionStarter,
} from "../started-by.js";

export interface ExecutionSessionSnapshotTurn extends ExecutionTurn {
  fileChanges: ExecutionTurnFileChange[];
}

/**
 * A session as its host holds it now (`GET /v0/execution/sessions/:id`): the
 * conversation the delta log adds up to, its turns with their diffs, and
 * `lastSeq`, the newest envelope it includes. A reader seeds from it and
 * streams from `lastSeq`, or refetches it to reconcile after a gap.
 *
 * The host's own projection rather than an envelope, so it lives beside the
 * client rather than in the contract; its parts are read by the contract's own
 * decoders.
 */
export interface ExecutionSessionSnapshot {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  sessionId: string;
  providerId: string;
  /**
   * The model the session's next turn runs on; null is the provider's default.
   * Absent when the host did not say, as one predating
   * `sessions.modelSelection.v1` does not (MAR-3662).
   */
  model?: string | null;
  /** The reasoning effort it runs with; null is the model's default. Absent as `model` is. */
  effort?: string | null;
  /**
   * The permission policy the session's next turn runs under, whoever set it:
   * the start, a session patch, or the host itself, as when an approved plan
   * leaves plan mode (MAR-4052). Absent when the host did not say — by leaving
   * it out, or with null — or said it in a shape this build cannot read:
   * unknown, not the host's default.
   */
  permissionConfig?: ExecutionPermissionConfig;
  /** Whether the host will take commands for it now. */
  commandable: boolean;
  status: ExecutionSessionStatus;
  /**
   * Tasks the session's agent started that still run (MAR-3679), as
   * `session.patch` reports them; 0 when the host did not say.
   */
  runningTasks: number;
  attention: ExecutionAttentionState;
  activity: ExecutionActivitySignal;
  metadata: ExecutionSessionMetadata | null;
  continuationToken: string | null;
  contextWindow: ExecutionContextWindow | null;
  conversation: ExecutionConversationItem[];
  /** In `sequence` order. */
  turns: ExecutionSessionSnapshotTurn[];
  lastSeq: number;
  /** Where the host prepared the session; null when it reported none. */
  workspace: ExecutionSessionWorkspace | null;
  /**
   * The pull requests the session's agent acted on, newest first, one per
   * pull request and role (`sessions.pullRequests.v1`, MAR-5696). Its
   * primary is `primaryPullRequestOf(pullRequests)`. Absent from a host
   * without it, or when unreadable, which `warnings` names: unknown, never
   * none.
   */
  pullRequests?: ExecutionPullRequestFact[];
  roomId: string | null;
  /**
   * The person settled it, and no turn of its has begun since (MAR-5673,
   * `sessions.settled.v1`): their mark alone. It frees no checkout: a session
   * holds its checkout until it is deleted or fully quiescent, whether or not
   * it is settled. Absent: not settled, or a host that doesn't say.
   */
  settled?: true;
  /**
   * The session that started it, on the same host (MAR-5848,
   * `sessions.startedBy.v1`), in the host's own word. Absent: nobody's
   * session started it, a host that doesn't say, or one this build can't
   * read, which `warnings` names.
   */
  startedBy?: ExecutionSessionStarter;
}

/**
 * Reads a snapshot. The frame of it is required — protocol version, ids, the
 * conversation, `lastSeq` — and, given `expectedSessionId`, it must be about
 * that session: a crossed answer is refused, not filed under the wrong one.
 *
 * Everything else degrades rather than costing the snapshot: an item of a kind
 * this build does not know, an unreadable item, turn or file change is dropped,
 * and a field it cannot read falls back to its empty value — each one named in
 * `warnings`, because a drop nobody can see is its own defect.
 */
export function decodeExecutionSessionSnapshot(
  raw: unknown,
  expectedSessionId?: string,
): ExecutionDecodeResult<ExecutionSessionSnapshot> {
  if (!isRecord(raw)) return { ok: false, reason: "invalid-payload" };
  if (raw.protocolVersion !== EXECUTION_PROTOCOL_VERSION) {
    return { ok: false, reason: "unsupported-protocol-version" };
  }
  if (
    !isNonEmptyString(raw.sessionId) ||
    (expectedSessionId !== undefined && raw.sessionId !== expectedSessionId) ||
    !isNonEmptyString(raw.providerId) ||
    !Array.isArray(raw.conversation) ||
    !Number.isSafeInteger(raw.lastSeq) ||
    (raw.lastSeq as number) < 0
  ) {
    return { ok: false, reason: "invalid-payload" };
  }

  const warnings: ExecutionDecodeWarning[] = [];
  const field = <T>(
    key: string,
    fallback: T,
    read: (value: unknown) => { ok: true; value: T } | { ok: false },
  ): T => {
    const value = raw[key];
    if (value === undefined) return fallback;
    const decoded = read(value);
    if (decoded.ok) return decoded.value;
    warnings.push({ reason: "dropped-invalid-field", path: key });
    return fallback;
  };

  const conversation: ExecutionConversationItem[] = [];
  raw.conversation.forEach((entry, index) => {
    const item = decodeExecutionConversationItem(entry);
    if (item.ok) {
      conversation.push(item.value);
      for (const warning of item.warnings ?? []) {
        warnings.push({
          ...warning,
          path: warning.path.replace(/^item/, `conversation.${index}`),
        });
      }
    } else {
      warnings.push({
        reason: "dropped-invalid-field",
        path: `conversation.${index}`,
      });
    }
  });

  // Absent stays absent: null already means the default, so a host that did
  // not say is not one that said "the default" (MAR-3662).
  const selectionId = (value: unknown) =>
    value === null || isNonEmptyString(value)
      ? { ok: true as const, value }
      : { ok: false as const };
  const model = field<string | null | undefined>(
    "model",
    undefined,
    selectionId,
  );
  const effort = field<string | null | undefined>(
    "effort",
    undefined,
    selectionId,
  );
  // As tolerant as the rest of the snapshot (MAR-4052): a policy this build
  // cannot read is left out and named, and never costs the snapshot. Null is
  // how a host says it does not know, which is no defect to name.
  const permissionConfig =
    raw.permissionConfig === null
      ? undefined
      : field<ExecutionPermissionConfig | undefined>(
          "permissionConfig",
          undefined,
          decodeExecutionPermissionConfig,
        );

  return {
    ok: true,
    value: {
      protocolVersion: EXECUTION_PROTOCOL_VERSION,
      sessionId: raw.sessionId,
      providerId: raw.providerId,
      ...(model === undefined ? {} : { model }),
      ...(effort === undefined ? {} : { effort }),
      ...(permissionConfig === undefined ? {} : { permissionConfig }),
      commandable: field<boolean>("commandable", false, (value) =>
        typeof value === "boolean" ? { ok: true, value } : { ok: false },
      ),
      status: field<ExecutionSessionStatus>("status", "idle", (value) =>
        oneOf(EXECUTION_SESSION_STATUSES, value),
      ),
      runningTasks: field<number>("runningTasks", 0, (value) =>
        Number.isSafeInteger(value) && (value as number) >= 0
          ? { ok: true, value: value as number }
          : { ok: false },
      ),
      attention: field<ExecutionAttentionState>("attention", "none", (value) =>
        oneOf(EXECUTION_ATTENTION_STATES, value),
      ),
      activity: field<ExecutionActivitySignal>(
        "activity",
        null,
        decodeExecutionActivitySignal,
      ),
      metadata: field("metadata", null, decodeExecutionSessionMetadata),
      continuationToken: field("continuationToken", null, nullableString),
      contextWindow: field<ExecutionContextWindow | null>(
        "contextWindow",
        null,
        (value) =>
          value === null
            ? { ok: true, value: null }
            : decodeExecutionContextWindow(value),
      ),
      conversation,
      turns: readTurns(raw.turns, warnings),
      lastSeq: raw.lastSeq as number,
      workspace: field<ExecutionSessionWorkspace | null>(
        "workspace",
        null,
        (value) =>
          value === null
            ? { ok: true, value: null }
            : decodeExecutionSessionWorkspace(value),
      ),
      ...pullRequestsOf(raw.pullRequests, warnings),
      roomId: field<string | null>("roomId", null, (value) =>
        value === null || isNonEmptyString(value)
          ? { ok: true, value: value as string | null }
          : { ok: false },
      ),
      ...(raw.settled === true ? { settled: true as const } : {}),
      ...startedByOf(field),
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

function readTurns(
  raw: unknown,
  warnings: ExecutionDecodeWarning[],
): ExecutionSessionSnapshotTurn[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    warnings.push({ reason: "dropped-invalid-field", path: "turns" });
    return [];
  }
  const turns: ExecutionSessionSnapshotTurn[] = [];
  raw.forEach((entry, index) => {
    const turn = decodeExecutionTurn(entry);
    if (!turn.ok) {
      warnings.push({
        reason: "dropped-invalid-field",
        path: `turns.${index}`,
      });
      return;
    }
    for (const warning of turn.warnings ?? []) {
      warnings.push({ ...warning, path: `turns.${index}.${warning.path}` });
    }
    const rawChanges = (entry as { fileChanges?: unknown }).fileChanges;
    const fileChanges: ExecutionTurnFileChange[] = [];
    if (Array.isArray(rawChanges)) {
      rawChanges.forEach((change, changeIndex) => {
        const decoded = decodeExecutionTurnFileChange(change);
        if (decoded.ok) fileChanges.push(decoded.value);
        else {
          warnings.push({
            reason: "dropped-invalid-field",
            path: `turns.${index}.fileChanges.${changeIndex}`,
          });
        }
      });
    } else if (rawChanges !== undefined) {
      warnings.push({
        reason: "dropped-invalid-field",
        path: `turns.${index}.fileChanges`,
      });
    }
    turns.push({ ...turn.value, fileChanges });
  });
  return turns.sort((left, right) => left.sequence - right.sequence);
}

export function oneOf<T extends string>(
  values: readonly T[],
  value: unknown,
): { ok: true; value: T } | { ok: false } {
  return (values as readonly unknown[]).includes(value)
    ? { ok: true, value: value as T }
    : { ok: false };
}

export function nullableString(
  value: unknown,
): { ok: true; value: string | null } | { ok: false } {
  return value === null || typeof value === "string"
    ? { ok: true, value }
    : { ok: false };
}

/**
 * A snapshot's or a listed session's `pullRequests`, as a spread: absent
 * stays absent, and one that is no list is dropped and named, at `place`
 * (`sessions.3.` for a listed one).
 */
export function pullRequestsOf(
  raw: unknown,
  warnings: ExecutionDecodeWarning[],
  place = "",
): { pullRequests?: ExecutionPullRequestFact[] } {
  if (raw === undefined) return {};
  const decoded = decodeExecutionPullRequests(raw);
  if (!decoded.ok) {
    warnings.push({
      reason: "dropped-invalid-field",
      path: `${place}pullRequests`,
    });
    return {};
  }
  for (const warning of decoded.warnings ?? []) {
    warnings.push({ ...warning, path: `${place}${warning.path}` });
  }
  return { pullRequests: decoded.value };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A snapshot's or a list entry's `startedBy` (MAR-5848): absent, or null,
 * stays absent; one this build can't read is left out and named.
 */
export function startedByOf(
  field: <T>(
    key: string,
    fallback: T,
    read: (value: unknown) => { ok: true; value: T } | { ok: false },
  ) => T,
): { startedBy?: ExecutionSessionStarter } {
  const startedBy = field<ExecutionSessionStarter | undefined>(
    "startedBy",
    undefined,
    (value) =>
      value === null
        ? { ok: true, value: undefined }
        : decodeExecutionSessionStarter(value),
  );
  return startedBy ? { startedBy } : {};
}
