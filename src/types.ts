import type {
  ExecutionFileReach,
  ExecutionHostFileReach,
} from "./file-reach.js";
import type { ExecutionProviderSessionCap } from "./session-cap.js";
import type { ExecutionMcpProvider } from "./mcp.js";
import type { ExecutionPullRequestFact } from "./pull-requests.js";
import type { HarnessEvidence } from "./harness-evidence.js";
import type {
  ExecutionToolAttachment,
  ExecutionToolAttachmentOmissions,
} from "./tool-attachments.js";
import type { ExecutionTurnUsage } from "./turn-usage.js";
import type { ExecutionWorksIn, ExecutionWorksInPlace } from "./works-in.js";
import type {
  ExecutionProviderChrome,
  ExecutionStartBrowser,
} from "./browser.js";

export const EXECUTION_PROTOCOL_VERSION = 1 as const;

export const EXECUTION_PROTOCOL_CAPABILITY_IDS = [
  "commands.approval",
  "events.replay",
  "sessions.metadata",
  "workspaces.materialize",
  "callbacks.status",
  "attachments.inline-image",
  "commands.cancelQueued",
  /**
   * The host fills an `input-request` item's `request` when its provider asks
   * in a structured way, within the bounds in `interactions.ts`, and takes a
   * `send-message` answering one with `options.interactionResponse`. A host
   * without it may drop that answer's choices and read its text alone, so
   * the shared client refuses to send one there (MAR-4002).
   */
  "interactions.structured",
  "turns.fileChanges",
  "turns.fileChanges.combined",
  "turns.fileChanges.multiRepo",
  "rooms.v1",
  "research.evidence",
  "projects.v1",
  "projects.v2",
  "environments.v1",
  /**
   * The host can send streaming text as `patch.textAppend` increments to a
   * subscriber that asks with `?deltas=append` (MAR-2218b). Hosts advertised it
   * before it was named here.
   */
  "deltas.append.v1",
  /**
   * The host reads `actor` and `commandId` on every command envelope and on the
   * start request, and records who sent each one (MAR-3633).
   */
  "commands.actor.v1",
  /**
   * The host echoes `author` and `clientMessageId` on the user `message` items
   * its commands create, so a client can match its own sends (MAR-3633).
   */
  "items.author.v1",
  /**
   * A session's model and effort change between turns (MAR-3662): the host
   * takes them on a session patch at any time, runs every turn that starts
   * after the change on them, reports the current ones on the session's
   * snapshot, and tells followers with a `session.patch` carrying both.
   */
  "sessions.modelSelection.v1",
  /**
   * A running session's mode changes by a session patch naming
   * `permissionConfig` (MAR-4052): the host applies it, says when in the
   * answer's `appliesFrom`, refuses one it cannot apply with an
   * `ExecutionSessionPatchRefusal`, reports the current policy on the
   * session's snapshot, and tells followers with a `session.patch` carrying
   * it. A host without it refuses the field as any unknown one, so the shared
   * client refuses such a patch itself, before sending it.
   */
  "sessions.permissionModes.v1",
  /**
   * The host answers `POST /v0/oneshot`: one answer to one prompt from one of
   * its providers, with no tools, no workspace, no session, and nothing kept
   * afterwards. The shared client always sends `contract: "oneshot.v1"`, and
   * a host that accepts a request carrying it keeps that promise for the call
   * (MAR-3775).
   */
  "oneshot.v1",
  /**
   * The resident session (MAR-3679): the host keeps one provider process per
   * session, so the agent's own work outlives its answer. The session reports
   * `answered` while tasks it started still run, `runningTasks` on
   * `session.patch`, each turn's `origin`, and `agentRunId` and `taskId` on
   * the items a subagent or a task produced.
   */
  "sessions.resident.v1",
  /**
   * The host sends the harness's own record of a session as `evidence` deltas
   * (MAR-3679): agent runs, tasks, hooks, retries and turn accounting, in
   * Convergence's `HarnessEvidence` model.
   */
  "evidence.v1",
  /** The host takes `stop-task`: one task stopped, the session left running (MAR-3679). */
  "commands.stopTask.v1",
  /** Authenticated `GET /v0/host`: the host's identity and probed tools (MAR-3699). */
  "host.profile.v1",
  /** The host reports its probed iOS Simulator inventory (MAR-3699). */
  "devices.iosSimulator.v1",
  /** The host reports its probed Android Emulator inventory (MAR-3699). */
  "devices.androidEmulator.v1",
  /**
   * The host checks a start's `requires` against its traits before preparing
   * anything, refuses one it cannot meet with a 400 coded
   * `requirements-unmet`, and echoes the `requires` it checked on its 201,
   * or on its 409 the ones the existing session was checked against
   * (MAR-3725). A host without it may ignore `requires` and start anyway, so
   * the shared client refuses such a start itself, before sending it, and
   * refuses a 201 or 409 that does not echo what it asked.
   */
  "start.requires.v1",
  /** The host applies config.instructions to every provider process of the session. */
  "start.instructions.v1",
  /**
   * The host takes `kind: "file"` entries in `inlineAttachments` beside images
   * (MAR-3783): it keeps each file for that session only, tells the agent
   * where to read it, never opens, unpacks, runs or renders it, trusts its
   * `name` and `mimeType` for nothing, and removes it when the session is torn
   * down. A host without it refuses the whole command, text included, so the
   * shared client never sends it a file.
   */
  "attachments.inline-file.v1",
  /** Persisted, immutable session image references on tool-result items (MAR-3926). */
  "items.toolAttachments.v1",
  /**
   * The host answers `GET /v0/execution/sessions/:sessionId/tasks/:taskId/output`:
   * at most 64 KiB of the file, from the end of one task's output file, as
   * whole lines of host-redacted UTF-8 text, with the task's status
   * (MAR-3981). It reads only a task its record of the session knows, from
   * the path the provider's structured event gave or derived inside that
   * session's own task directory, never one named by the request or parsed
   * from tool-result text.
   */
  "tasks.output.v1",
  /**
   * The host fills a provider's `usage` in `GET /v0/providers` with what it
   * last heard of its account's limits (MAR-4198). A provider without one on
   * such a host has nothing heard yet: unknown, as on a host without it.
   */
  "providers.usage.v1",
  /**
   * The host takes a start's `fileReach` (MAR-4352): it checks the reach
   * before preparing anything, refuses one it can't hold with a 400 coded
   * `file-reach-refused` (`ExecutionFileReachRefusal`), holds the session to
   * it for its whole life otherwise, and echoes it on its 201, or on its 409
   * what the existing session is held to (`ExecutionFileReachEcho`). Its
   * fence, places and ceiling are `fileReach` in `GET /v0/host`. A host
   * without it may ignore `fileReach` and start the session unfenced, so the
   * shared client refuses to send it there.
   */
  "start.fileReach.v1",
  /** Per-session MCP server and skill selections, including explicit empty lists. */
  "start.selections.v1",
  /**
   * What each turn cost (MAR-4943): the host sends a turn's
   * `ExecutionTurnUsage` once it ends, on the turn in a snapshot and on
   * followers' `turn.patch`, and keeps every record in a history it answers
   * at `GET /v0/usage/turns` (`listTurnUsage`). A host without it sends no
   * usage, and answers that route 404.
   */
  "turns.usage.v1",
  /**
   * The host reports the MCP servers its own Claude Code and Codex can use,
   * and signs in to them and out of them, at `/v0/mcp/:provider/…`
   * (`mcp.ts`, MAR-5668): for a host that runs as one person on their own
   * machine. A host shared by several people does not advertise it, and
   * refuses those routes 403 coded `unavailable-on-host`.
   */
  "mcp.connections.v1",
  /**
   * The host takes a start's `config.worksIn` (MAR-5673): a start in a
   * person's own checkout works in it, or in a worktree of its own, as it
   * says (`ExecutionWorksIn`), and its 201 says where (`worksIn`,
   * `ExecutionWorksInEcho`). It never puts two sessions to work in one
   * checkout: a `checkout` start while another works there is a 409 coded
   * `checkout-taken`. Its snapshots and list say which sessions are settled
   * (`settled`). A host without it decides by itself, so the shared client
   * sends it no `checkout` or `worktree` there.
   */
  "start.worksIn.v1",
  /**
   * The host takes a patch's `settled` (MAR-5673): the person's mark, kept
   * and echoed in the session's snapshot and the list. It frees no checkout:
   * a session holds its checkout until it is deleted or fully quiescent,
   * whether or not it is settled. A host without it refuses the field as any
   * unknown one, so the shared client sends it none.
   */
  "sessions.settled.v1",
  /**
   * The host reports the pull requests each session's agent acted on
   * (MAR-5696): what it ran (`gh pr …`), the GitHub MCP tools it called, PR
   * URLs in what its tools gave back, and its own branch, in any repository.
   * A snapshot and the list carry `pullRequests` whole, and a `session.patch`
   * carries it whole each time it changes. A host without it leaves
   * `pullRequests` out: unknown, never none.
   */
  "sessions.pullRequests.v1",
  /**
   * Beside `sessions.pullRequests.v1`, the host reads each pull request's
   * state and checks from GitHub itself, with its own sign-in (MAR-5696, the
   * personal profile on a Mac), and puts them on every fact as `state`,
   * sending the list again when they change. A host without it sends no
   * `state`.
   */
  "sessions.pullRequests.state.v1",
  /**
   * The host takes a start's `config.browser: "chrome"` (MAR-5726): the
   * session's Claude Code runs with Claude in Chrome on (the CLI's
   * `--chrome`), driving the person's own Chrome on the machine the host
   * runs on, for its whole life, every resume included. Only a host on a
   * person's own machine with its setting on advertises it, and it puts
   * `chrome` on every provider that can drive it in `GET /v0/providers`.
   * A host that knows `browser` never starts without it: one that doesn't
   * offer Chrome refuses it with a 400 coded `browser-unavailable-on-host`
   * whether it advertises this or not (its setting may turn off between a
   * client's `/health` and its start), and refuses another provider, or skill
   * picks, as `EXECUTION_START_BROWSER_REFUSAL_CODES` says. Only a legacy
   * host, predating the field, ignores it and starts without Chrome, so the
   * shared client sends it only where `/health` advertises this, and over a
   * port only for a provider whose `providers()` entry carries `chrome`.
   */
  "start.browser.chrome.v1",
  /**
   * The host says who started a session, where another session did
   * (MAR-5848): `startedBy` (`ExecutionSessionStarter`) on the session's
   * snapshot and in the list. Only a host on a person's own machine whose
   * sessions may start sessions advertises it. It writes the field itself,
   * from its own record of the session that asked, and reads none off a start
   * request. A host without it never says: absent is unknown there, and not
   * started by a session on a host that advertises it.
   */
  "sessions.startedBy.v1",
] as const;
export type KnownExecutionProtocolCapability =
  (typeof EXECUTION_PROTOCOL_CAPABILITY_IDS)[number];
export type ExecutionProtocolCapability =
  KnownExecutionProtocolCapability | (string & {});

export interface ExecutionProtocolDescriptor {
  version: typeof EXECUTION_PROTOCOL_VERSION;
  capabilities: ExecutionProtocolCapability[];
}

export interface ExecutionHostPlatform {
  /** Open to operating systems this reader does not yet know. */
  os: "linux" | "darwin" | (string & {});
  /** Open to architectures this reader does not yet know. */
  arch: "x64" | "arm64" | (string & {});
  osVersion: string | null;
}

export interface ExecutionHostToolchain {
  id: string;
  version: string;
  build?: string;
}

export interface ExecutionHostDeviceSlots {
  /** Non-negative integer, or null when no limit is reported. */
  max: number | null;
  /** Non-negative integer. Inventory is a snapshot, not a reservation. */
  inUse: number;
}

export interface ExecutionHostIosSimulator {
  runtimes: { id: string; name: string; version: string }[];
  deviceTypes: string[];
  slots: ExecutionHostDeviceSlots;
}

export interface ExecutionHostAndroidSystemImage {
  /** The SDK package path, e.g. `system-images;android-36.1;google_apis;arm64-v8a`. */
  id: string;
  /**
   * A positive integer: the platform's major API level, `36` for both
   * `android-36` and `android-36.1`. An extension image (`android-36-ext19`,
   * `36x` in the SDK repository) reports the level it extends; its extension
   * stays in `id`.
   */
  apiLevel: number;
  /**
   * A non-negative integer: the minor level when the SDK repository names
   * one, `1` for `36.1` and `0` for `37.0`. Absent for a level named without
   * one, such as `36` (MAR-3725).
   */
  apiMinor?: number;
  /**
   * A preview's codename (`CANARY`, `CinnamonBun`). An image with a codename
   * is not a release of its `apiLevel`: it builds on that level, as several
   * previews may at once. Absent on a stable release.
   */
  codename?: string;
  abi: string;
}

export interface ExecutionHostAndroidEmulator {
  systemImages: ExecutionHostAndroidSystemImage[];
  avds: string[];
  slots: ExecutionHostDeviceSlots;
}

/** The providers a host's skill may be for (MAR-4363). */
export const EXECUTION_HOST_SKILL_PROVIDERS = ["claude", "codex"] as const;
export type ExecutionHostSkillProvider =
  (typeof EXECUTION_HOST_SKILL_PROVIDERS)[number];

/** An MCP server a host has configured (MAR-4363). */
export interface ExecutionHostMcpServer {
  /** The name it is configured under, which a session would ask for it by. */
  name: string;
  /** A name for a person, where the host has one. */
  label?: string;
}

/** A skill a host has installed (MAR-4363). */
export interface ExecutionHostSkill {
  /** Its SKILL.md `name`, or its directory's where it says none. */
  name: string;
  /**
   * The providers whose sessions on this host get it: Codex's skills differ
   * from Claude Code's. Never empty.
   */
  providers: ExecutionHostSkillProvider[];
}

/**
 * What a host has for a session to use (MAR-4363): the MCP servers it has
 * configured and the skills it has installed. A listing, not an application:
 * every session gets the host's whole set until a start can pick from it.
 */
export interface ExecutionHostInventory {
  mcpServers: ExecutionHostMcpServer[];
  skills: ExecutionHostSkill[];
}

/**
 * A host's identity and probed tools: the body of authenticated `GET /v0/host`
 * (`host.profile.v1`, MAR-3699). Never part of public `/health`.
 *
 * Traits are open ids such as `xcode`, `ios.simulator` and `android.emulator`,
 * which a session start may require. Device inventories are optional: absence
 * makes no claim about installed devices. `checkedAt` is when the probe ran.
 *
 * It carries no `protocolVersion`: the version is negotiated once, on
 * `/health`, and the profile grows by capability ids (MAR-3725).
 */
export interface ExecutionHostProfile {
  id: string;
  label: string;
  platform: ExecutionHostPlatform;
  traits: string[];
  toolchains: ExecutionHostToolchain[];
  devices?: {
    iosSimulator?: ExecutionHostIosSimulator;
    androidEmulator?: ExecutionHostAndroidEmulator;
  };
  /**
   * How this host fences a session's files (`start.fileReach.v1`, MAR-4352).
   * Absent on a host predating it: no fence.
   */
  fileReach?: ExecutionHostFileReach;
  /**
   * The MCP servers and skills this host has (MAR-4363). Absent on a host
   * predating it, which lists nothing: read it as empty.
   */
  inventory?: ExecutionHostInventory;
  checkedAt: string;
}

/** The `code` of a host's refusal of a start whose `requires` it cannot meet. */
export const EXECUTION_START_REQUIREMENTS_UNMET = "requirements-unmet";

/**
 * What a host advertising `start.requires.v1` adds to its answer to a start
 * with `requires` (MAR-3725), so a client need not take enforcement on
 * `/health`'s word. On a 201, the traits it checked for this start. On a
 * 409, the traits the session it already has was checked against: an empty
 * list when it was started without any. A process that dropped `requires`,
 * or a rollback between `/health` and the start, answers without it.
 */
export interface ExecutionStartRequirementsEcho {
  requires: string[];
}

/**
 * The body of a host's refusal of a start whose `requires` it cannot meet
 * (`start.requires.v1`, MAR-3725), sent with a 400 before anything is
 * prepared. `code` is what a client branches on; `error` is for a person.
 */
export interface ExecutionStartRequirementsRefusal {
  error: string;
  code: typeof EXECUTION_START_REQUIREMENTS_UNMET;
  /** The required traits this host does not have; never empty. */
  missingTraits: string[];
}

/**
 * Where a session is. `running` — a turn is in progress. `answered` — the
 * agent has answered, but tasks it started (a background command, a subagent)
 * still run; `runningTasks` says how many, and when they finish the agent may
 * open a turn of its own (MAR-3679). `completed` and `failed` — the last turn
 * ended so.
 *
 * A session is **settled** when its status is `completed` or `failed`, no task
 * of its runs (`runningTasks` is 0), and nothing is queued for it. Only then
 * does its attention become `finished`: an answer with work still running is
 * not the end of it.
 */
export const EXECUTION_SESSION_STATUSES = [
  "idle",
  "running",
  "answered",
  "completed",
  "failed",
] as const;
export type ExecutionSessionStatus =
  (typeof EXECUTION_SESSION_STATUSES)[number];

export const EXECUTION_ATTENTION_STATES = [
  "none",
  "needs-input",
  "needs-approval",
  "finished",
  "failed",
] as const;
export type ExecutionAttentionState =
  (typeof EXECUTION_ATTENTION_STATES)[number];

export type ExecutionActivitySignal =
  | null
  | "streaming"
  | "thinking"
  | "compacting"
  | "waiting-approval"
  | `tool:${string}`;

export type ExecutionContextWindow =
  | {
      availability: "available";
      source: "provider" | "estimated";
      usedTokens: number;
      windowTokens: number;
      usedPercentage: number;
      remainingPercentage: number;
    }
  | {
      availability: "unavailable";
      source: "provider" | "estimated";
      reason: string;
    };

export type ExecutionMetadataAttributes = Record<string, unknown>;

export interface ExecutionSourceMetadata {
  surface: string;
  kind?: string | null;
  id?: string | null;
  url?: string | null;
  attributes?: ExecutionMetadataAttributes;
}

export interface ExecutionUserMetadata {
  id: string;
  displayName?: string | null;
  platformUserId?: string | null;
  username?: string | null;
  attributes?: ExecutionMetadataAttributes;
}

export interface ExecutionThreadMetadata {
  id: string;
  channelId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  rootMessageId?: string | null;
  url?: string | null;
  attributes?: ExecutionMetadataAttributes;
}

export interface ExecutionWorkspaceMetadata {
  id: string;
  branchName?: string | null;
  name?: string | null;
  organizationId?: string | null;
  pullRequestNumber?: number | null;
  ref?: string | null;
  repository?: string | null;
  tenantId?: string | null;
  attributes?: ExecutionMetadataAttributes;
}

export interface ExecutionSessionMetadata {
  source?: ExecutionSourceMetadata;
  user?: ExecutionUserMetadata;
  thread?: ExecutionThreadMetadata;
  workspace?: ExecutionWorkspaceMetadata;
  attributes?: ExecutionMetadataAttributes;
}

export const EXECUTION_ACTOR_KINDS = ["person", "agent"] as const;
export type ExecutionActorKind = (typeof EXECUTION_ACTOR_KINDS)[number];

/**
 * How a command reached the host (MAR-5634), recorded and said, never
 * refused on (MAR-5692):
 *
 * - `app`: a person in accent. (web, native, desktop, local).
 * - `token`: their AI app, through one of their tokens.
 * - `automation`: an Automation or a schedule, and any persona one starts.
 * - `line`: a queued start that the line fired.
 */
export const EXECUTION_ACTOR_VIAS = [
  "app",
  "token",
  "automation",
  "line",
] as const;
export type ExecutionActorVia = (typeof EXECUTION_ACTOR_VIAS)[number];

/**
 * Who sent a command (MAR-3633): a person, or an agent acting on its own.
 *
 * `id` is the sending client's own id for them — accent.'s user id, an agent's
 * handle — and `displayName` the name that client showed when it sent the
 * command. A host stores both as given and never resolves either: with several
 * people driving one session through one client, the client is the only party
 * that knows who they are.
 *
 * Not to be confused with a message item's `actor`, which is its role
 * (`user` or `assistant`); the person behind a user message is its `author`.
 */
export interface ExecutionActor {
  kind: ExecutionActorKind;
  /** Non-empty, at most 256 characters. */
  id: string;
  /** Non-empty, at most 256 characters. */
  displayName: string;
  /**
   * How it reached the host (MAR-5634). Required on a command envelope and a
   * start request: one without it, or with a value this build does not know,
   * is refused.
   */
  via: ExecutionActorVia;
}

/**
 * Who wrote a user message, as a host echoes it (`items.author.v1`): the
 * actor of the command that created it. `via` is absent on a message a host
 * recorded before it read one, and on one whose `via` this build does not
 * know.
 */
export type ExecutionMessageAuthor = Omit<ExecutionActor, "via"> & {
  via?: ExecutionActorVia;
};

export type ExecutionConversationItemState = "streaming" | "complete" | "error";

export interface ExecutionProviderMeta {
  providerId: string;
  providerItemId: string | null;
  providerEventType: string | null;
}

export interface ExecutionConversationItemBase {
  id: string;
  kind: string;
  state: ExecutionConversationItemState;
  createdAt: string;
  updatedAt: string;
  providerMeta: ExecutionProviderMeta;
  /**
   * The agent run (a subagent) whose work this item is: the `id` its
   * `agent.started` evidence named, or the one `agent.identified` renamed it
   * to — which a host patches in. Absent for the main agent's own items
   * (MAR-3679).
   */
  agentRunId?: string;
  /**
   * The task that produced this item: the `taskId` of its `task.changed`
   * evidence. Absent for items no task produced. A host may learn it after the
   * item was added, and patch it in (MAR-3679).
   */
  taskId?: string;
}

/** Persisted attachment metadata. Bytes are fetched from the owning host. */
export interface ExecutionConversationAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export type ExecutionMessageDelivery =
  "queued" | "delivered" | "undelivered" | "steered" | "cancelled";

export interface ExecutionInteractionChoiceOption {
  label: string;
  description?: string;
  preview?: string;
}

export interface ExecutionInteractionQuestion {
  id: string;
  question: string;
  header: string;
  options: ExecutionInteractionChoiceOption[];
  multiSelect: boolean;
}

export type ExecutionInteractionFormFieldType = "string" | "number" | "boolean";

export interface ExecutionInteractionFormField {
  id: string;
  label: string;
  description?: string;
  type: ExecutionInteractionFormFieldType;
  required: boolean;
  defaultValue?: string | number | boolean;
  multiline?: boolean;
}

/**
 * Structured human input requested by a provider. Unknown future kinds are
 * dropped by tolerant readers. A `choice` is read within the bounds in
 * `interactions.ts`: an option past them is dropped, and any question that
 * cannot be shown drops the whole request (MAR-4002).
 */
export type ExecutionInteractionRequest =
  | { kind: "text"; prompt: string }
  | { kind: "choice"; questions: ExecutionInteractionQuestion[] }
  | {
      kind: "plan";
      plan: string;
      planPath?: string;
      allowedPrompts?: string[];
    }
  | {
      kind: "form";
      title: string;
      message: string;
      fields: ExecutionInteractionFormField[];
    }
  | { kind: "url"; title: string; message: string; url: string };

/** The kinds an `ExecutionInteractionRequest` comes in (MAR-4052). */
export const EXECUTION_INTERACTION_REQUEST_KINDS = [
  "text",
  "choice",
  "plan",
  "form",
  "url",
] as const satisfies ReadonlyArray<ExecutionInteractionRequest["kind"]>;
export type ExecutionInteractionRequestKind =
  (typeof EXECUTION_INTERACTION_REQUEST_KINDS)[number];

/**
 * A structured answer to an input request, sent as a `send-message`'s
 * `options.interactionResponse` to a host advertising
 * `interactions.structured`. A `choice` answer names each question by its
 * `id` and each option by its `label`.
 */
export type ExecutionInteractionResponse =
  | {
      kind: "choice";
      answers: Array<{ questionId: string; values: string[] }>;
    }
  | { kind: "plan"; decision: "approve" | "reject"; message?: string }
  | {
      kind: "form";
      action: "accept" | "decline";
      values: Record<string, string | number | boolean>;
    }
  | { kind: "url"; action: "accept" | "decline" };

export type ExecutionConversationItem =
  | (ExecutionConversationItemBase & {
      kind: "message";
      /** The message's role. Who wrote a user message is its `author`. */
      actor: "user" | "assistant";
      text: string;
      attachments?: ExecutionConversationAttachment[];
      delivery?: ExecutionMessageDelivery;
      /**
       * Who sent the command that created this user message, echoed from the
       * envelope's `actor` by a host advertising `items.author.v1`. Absent on
       * assistant messages, and on any message whose sender did not say.
       */
      author?: ExecutionMessageAuthor;
      /**
       * The `commandId` of the request that created this user message — a
       * `send-message` or `steer` envelope, or the start request for the
       * initial message — echoed so a client can match the item to its own
       * send (`items.author.v1`).
       */
      clientMessageId?: string;
    })
  | (ExecutionConversationItemBase & {
      kind: "thinking";
      actor: "assistant";
      text: string;
    })
  | (ExecutionConversationItemBase & {
      kind: "tool-call";
      toolName: string;
      inputText: string;
    })
  | (ExecutionConversationItemBase & {
      kind: "tool-result";
      toolName: string | null;
      relatedItemId: string | null;
      outputText: string;
      /** Optional image references, at most 8; fixed when the item is added. */
      attachments?: ExecutionToolAttachment[];
      /** Fixed-code omission counts; fixed when the item is added. */
      attachmentOmissions?: ExecutionToolAttachmentOmissions;
    })
  | (ExecutionConversationItemBase & {
      kind: "approval-request";
      description: string;
    })
  | (ExecutionConversationItemBase & {
      kind: "input-request";
      prompt: string;
      request?: ExecutionInteractionRequest;
    })
  | (ExecutionConversationItemBase & {
      kind: "note";
      level: "info" | "warning" | "error";
      text: string;
    });

/**
 * Fields fixed when an item is added. A patch never carries them, and a reader
 * ignores them if one does: attachment references and omissions, who sent a
 * message, and which send it answers do not change after the fact.
 */
type ImmutableConversationItemField =
  | "id"
  | "kind"
  | "attachments"
  | "attachmentOmissions"
  | "author"
  | "clientMessageId";

type MutableConversationItemPatch<
  Item extends ExecutionConversationItem = ExecutionConversationItem,
> = Item extends unknown
  ? Partial<Omit<Item, ImmutableConversationItemField>>
  : never;

export type ExecutionConversationItemPatch = MutableConversationItemPatch & {
  /**
   * Text to append to the item's current text, instead of `text` restating the
   * whole thing.
   *
   * A host sends this only to a subscriber that asked for it (see the
   * `deltas.append.v1` capability); every other subscriber keeps receiving
   * full-text patches unchanged. It exists because a patch carrying the whole
   * accumulated reply makes a stream cost the square of its own length: one
   * production session spent 1.51 GB of envelopes on a ~110 KB reply
   * (MAR-2218).
   *
   * Appends apply strictly in `seq` order onto the item's current text. A
   * client that cannot be sure it has every append in order — after a resume,
   * or when it joined mid-item — must not guess: it falls back to the session
   * snapshot, or to the item's next full-text patch, both of which always
   * carry the complete text.
   *
   * `text` and `textAppend` are alternatives, never a pair to merge: when both
   * are present, `text` is authoritative and `textAppend` is redundant.
   */
  textAppend?: string;
};

export type ExecutionTurnStatus = "running" | "completed" | "errored";

/**
 * Who opened a turn (MAR-3679). `user` — a person's message. `harness` — the
 * provider opened it by itself, as Claude Code does when a background task it
 * started finishes and it reports back.
 */
export const EXECUTION_TURN_ORIGINS = ["user", "harness"] as const;
export type ExecutionTurnOrigin = (typeof EXECUTION_TURN_ORIGINS)[number];
export type ExecutionTurnFileChangeStatus = "added" | "modified" | "deleted";

export interface ExecutionTurn {
  id: string;
  sessionId: string;
  sequence: number;
  startedAt: string;
  endedAt: string | null;
  status: ExecutionTurnStatus;
  summary: string | null;
  /**
   * Fixed when the turn is added: a `turn.patch` never carries it. A host
   * built on 0.19 or later sends it on every turn. A turn without one comes
   * from a host that predates it, where a person's message opened every turn,
   * so readers take it as `user` (MAR-3823). An origin a reader does not know
   * is refused, never taken as `user`.
   */
  origin: ExecutionTurnOrigin;
  /**
   * What the turn cost, once it ended, on a host advertising
   * `turns.usage.v1` (MAR-4943). Absent while it runs, from a host without
   * it, and when the host heard nothing: unknown, never nothing. A reader
   * that cannot read it leaves it out and says so; the turn stays.
   */
  usage?: ExecutionTurnUsage;
}

export interface ExecutionTurnFileChange {
  id: string;
  sessionId: string;
  turnId: string;
  /** Workspace-relative repository root. Absent means the workingDirectory root repository. */
  repoRoot?: string;
  filePath: string;
  oldPath: null;
  status: ExecutionTurnFileChangeStatus;
  additions: number;
  deletions: number;
  diff: string;
  truncated: boolean;
  binary: boolean;
  createdAt: string;
}

export type ExecutionSessionDelta =
  | {
      kind: "session.patch";
      patch: {
        status?: ExecutionSessionStatus;
        attention?: ExecutionAttentionState;
        activity?: ExecutionActivitySignal;
        contextWindow?: ExecutionContextWindow;
        continuationToken?: string | null;
        /**
         * The pull requests the session's agent acted on, whole, newest
         * first (`sessions.pullRequests.v1`, MAR-5696): a reader replaces
         * what it held with it.
         */
        pullRequests?: ExecutionPullRequestFact[];
        /**
         * @deprecated An older host's word (before 0.43, MAR-5698): the
         * address of the pull request it opened, a pull request's address on
         * github.com, or null for none. Kept for readers whose hosts send no
         * `pullRequests` yet; a host on 0.43 sends `pullRequests` instead.
         * Decoded only where the patch has no `pullRequests`: a list, even an
         * empty one, wins, and a `prUrl` beside it is dropped.
         */
        prUrl?: string | null;
        roomId?: string | null;
        /**
         * The model the session's turns run on from the next one, after a
         * change between turns (`sessions.modelSelection.v1`); null is the
         * provider's default. A host sends `effort` with it: the two are one
         * selection.
         *
         * A turn runs on the selection in force when its `turn.add` was sent.
         * One already running when this arrives keeps what it started with.
         */
        model?: string | null;
        /** The reasoning effort those turns run with; null is the model's default. */
        effort?: string | null;
        /**
         * The session's permission policy, whole, after a change to a running
         * session (MAR-4052). It applies from the next turn: one already
         * running keeps the mode it started with.
         */
        permissionConfig?: ExecutionPermissionConfig;
        /**
         * How many tasks the session's agent started that still run: a
         * background command, a subagent (MAR-3679). With status `answered`
         * it is what the agent is still doing after its answer; a session is
         * settled only once it is 0.
         */
        runningTasks?: number;
        updatedAt?: string;
      };
    }
  | { kind: "conversation.item.add"; item: ExecutionConversationItem }
  | {
      kind: "conversation.item.patch";
      itemId: string;
      patch: ExecutionConversationItemPatch;
    }
  | { kind: "turn.add"; turn: ExecutionTurn }
  | {
      kind: "turn.patch";
      turnId: string;
      /**
       * `usage` comes once the turn ends, with its end or after it
       * (`turns.usage.v1`), whole: a later one replaces it.
       */
      patch: Partial<
        Pick<ExecutionTurn, "endedAt" | "status" | "summary" | "usage">
      >;
    }
  | {
      kind: "turn.fileChanges.add";
      turnId: string;
      fileChanges: ExecutionTurnFileChange[];
    }
  | {
      /**
       * One fact from the harness's record of the session (MAR-3679), in
       * Convergence's model: `HarnessEvidenceService.apply(sessionId, turnId,
       * evidence)` takes the delta's two fields as they are. `turnId` is the
       * turn it belongs to, null for one that belongs to none (a process
       * ending between turns).
       */
      kind: "evidence";
      turnId: string | null;
      evidence: HarnessEvidence;
    };

export type ExecutionHostEvent =
  | { kind: "delta"; delta: ExecutionSessionDelta }
  | { kind: "status"; status: ExecutionSessionStatus }
  | { kind: "attention"; attention: ExecutionAttentionState }
  | { kind: "continuation-token"; token: string }
  | { kind: "context-window"; contextWindow: ExecutionContextWindow }
  | { kind: "activity"; activity: ExecutionActivitySignal }
  | { kind: "heartbeat" }
  | {
      /**
       * The session's agent reported that one of its MCP servers needs a
       * sign-in (MAR-5668): a client offers it, on a host advertising
       * `mcp.connections.v1`, with `mcpSignIn(provider, server)`. Sent once
       * each time the server comes to need one, not on every report.
       */
      kind: "mcp.needs-sign-in";
      provider: ExecutionMcpProvider;
      /** As `ExecutionMcpServer.name`. */
      server: string;
    };

export interface ExecutionHostEventEnvelope {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  sessionId: string;
  seq: number;
  event: ExecutionHostEvent;
}

export interface ExecutionSendMessageOptions {
  deliveryMode?: string;
  queuedInputId?: string | null;
  expectedProviderTurnId?: string | null;
  interactionResponse?: ExecutionInteractionResponse;
  metadata?: ExecutionSessionMetadata | null;
}

/**
 * Small image transported inline with a start or command envelope. The daemon
 * owns byte decoding, limits, staging, and cleanup. The legacy `attachments`
 * command field remains opaque for compatibility with existing consumers.
 */
export interface ExecutionInlineImageAttachment {
  kind: "image";
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}

/**
 * Any file transported inline beside images, to a host advertising
 * `attachments.inline-file.v1` (MAR-3783). `name` and `mimeType` are the
 * sender's words: a host trusts them for nothing.
 */
export interface ExecutionInlineFileAttachment {
  kind: "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}

/**
 * An entry of `inlineAttachments`. A reader refuses a `kind` it does not know,
 * the whole command with it, rather than drop part of what was sent.
 */
export type ExecutionInlineAttachment =
  ExecutionInlineImageAttachment | ExecutionInlineFileAttachment;

export type ExecutionPermissionPreset = "ask" | "yolo" | "custom";
export type ExecutionCodexApprovalPolicy = "untrusted" | "on-request" | "never";
export type ExecutionCodexSandboxMode =
  "read-only" | "workspace-write" | "danger-full-access";
/**
 * Who answers Codex's approval requests: the person (`user`), or Codex's own
 * reviewer, which approves for them (`auto_review`). Codex's own words.
 */
export type ExecutionCodexApprovalsReviewer = "user" | "auto_review";
/**
 * Codex's collaboration mode, in its own words: `plan` investigates and
 * proposes a plan before changing anything, asking its questions as `choice`
 * requests; `default` works as Codex always has.
 */
export type ExecutionCodexCollaborationMode = "default" | "plan";
export type ExecutionClaudePermissionMode =
  "default" | "acceptEdits" | "auto" | "dontAsk" | "plan" | "bypassPermissions";
/** Antigravity's own modes (MAR-5634). */
export type ExecutionAntigravityPermissionMode =
  "default" | "accept-edits" | "auto" | "plan";

/**
 * Provider permission policy selected for a Session: at its start
 * (`config.permissionConfig`), or for a running one by a session patch
 * (MAR-4052).
 *
 * The `preset` decides, and a provider part (`codex`, `claudeCode`,
 * `antigravity`) applies
 * only under `custom`:
 *
 * - `ask`: the provider asks before what it would ask about by default
 *   (Claude Code's `default` mode; Codex `on-request` in `workspace-write`).
 * - `yolo`: full access (Claude Code's `bypassPermissions`; Codex `never` in
 *   `danger-full-access`).
 * - `custom`: the part for the session's provider, whole. Without one, the
 *   session runs as `ask`.
 *
 * Under `ask` and `yolo` the parts are still read, and must be valid, but
 * change nothing: a client may send both parts with every preset. The part for
 * another provider is ignored under any preset. So Codex's plan collaboration
 * mode and its reviewer, like Claude Code's `plan`, are asked for under
 * `custom`.
 */
export interface ExecutionPermissionConfig {
  preset: ExecutionPermissionPreset;
  codex?: {
    approvalPolicy: ExecutionCodexApprovalPolicy;
    sandbox: ExecutionCodexSandboxMode;
    /** Absent leaves it to the host, which asks the person (`user`). */
    approvalsReviewer?: ExecutionCodexApprovalsReviewer;
    /** Absent is `default`. */
    collaborationMode?: ExecutionCodexCollaborationMode;
  };
  claudeCode?: {
    permissionMode: ExecutionClaudePermissionMode;
  };
  antigravity?: {
    mode: ExecutionAntigravityPermissionMode;
  };
}

/** A bounded retained-message passage supplied as untrusted research evidence. */
export interface ExecutionResearchEvidenceSource {
  sourceId: string;
  endpointId: string;
  endpointName: string;
  sessionId: string;
  itemId: string;
  sessionTitle: string | null;
  providerId: string;
  createdAt: string;
  text: string;
}

/** Point-in-time evidence gathered by a client before one research turn. */
export interface ExecutionResearchEvidencePack {
  capturedAt: string;
  question: string;
  coverage: {
    selectedEndpointCount: number;
    searchedEndpointCount: number;
    candidatePassageCount: number;
    failedEndpointIds: string[];
    indexingEndpointIds: string[];
  };
  sources: ExecutionResearchEvidenceSource[];
}

export type ExecutionHostCommand =
  | {
      kind: "send-message";
      text: string;
      attachments?: unknown[];
      inlineAttachments?: ExecutionInlineAttachment[];
      skillSelections?: unknown[];
      options?: ExecutionSendMessageOptions;
      researchEvidence?: ExecutionResearchEvidencePack;
    }
  | { kind: "approve"; providerApprovalId?: string }
  | { kind: "deny"; providerApprovalId?: string }
  | {
      kind: "steer";
      text: string;
      expectedProviderTurnId?: string;
    }
  | { kind: "interrupt"; expectedProviderTurnId?: string }
  | { kind: "cancel-queued"; itemId: string }
  /**
   * Stops one task — a background command, a subagent — by the `taskId` its
   * evidence named, without interrupting the session or its turn (MAR-3679).
   */
  | { kind: "stop-task"; taskId: string }
  | { kind: "stop" };

export interface ExecutionHostCommandEnvelope {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  sessionId: string;
  /**
   * The client's own id for this command: non-empty, at most 256 characters,
   * unique within the session (a UUID will do). A retry of the same command
   * carries the same id. The user message a `send-message` or `steer` creates
   * echoes it as `clientMessageId` (MAR-3633).
   */
  commandId?: string;
  /** Who sent the command (MAR-3633). Absent means the sender did not say. */
  actor?: ExecutionActor;
  command: ExecutionHostCommand;
}

export interface ExecutionStartConfig {
  /**
   * Session-level provider instructions, at most 32 KiB of UTF-8.
   * Requires start.instructions.v1 and provider features.sessionInstructions.
   * Fixed at first start: 409 / exists neither updates nor confirms them.
   */
  instructions?: string;
  /**
   * Names from host.inventory. Omitted: host defaults; []: none (MAR-4365).
   * Requires start.selections.v1. Fixed at first start; 409 neither updates nor confirms picks.
   */
  mcpServers?: string[];
  /** Names from host.inventory for this provider. Omitted: host defaults; []: none. */
  skills?: string[];
  sessionId: string;
  workingDirectory?: string;
  /**
   * Where a start in a person's own checkout works (MAR-5673): in it while
   * nobody else works there (else refused, `checkout-taken`), in a worktree
   * of its own, or `auto`, as absent. Requires `start.worksIn.v1` for
   * `checkout` and `worktree`; ignored by a host for a start that isn't in a
   * checkout.
   */
  worksIn?: ExecutionWorksIn;
  /**
   * The browser the session's agent may drive (MAR-5726): `chrome`, the
   * person's own Chrome on the host's machine, for Claude Code. Requires
   * `start.browser.chrome.v1`; a host that knows it but doesn't offer Chrome
   * refuses it (400 `browser-unavailable-on-host`), never drops it, and only
   * a legacy host ignores it. Fixed at first start, kept on every resume;
   * a 409 / exists neither changes nor confirms it. Absent: none.
   */
  browser?: ExecutionStartBrowser;
  initialMessage: string;
  model: string | null;
  effort: string | null;
  continuationToken: string | null;
  /** Named Room whose memory should orient this Session. */
  roomId?: string;
  permissionConfig?: ExecutionPermissionConfig;
  /** @deprecated Use permissionConfig. Retained for existing clients. */
  automationMode?: boolean;
  inlineAttachments?: ExecutionInlineAttachment[];
  researchEvidence?: ExecutionResearchEvidencePack;
}

export interface ExecutionRoom {
  id: string;
  name: string;
  createdAt: string;
  lastActiveAt: string;
  sessionCount: number;
  /** Absent on hosts predating the asynchronous founding lifecycle. */
  founding?: "pending" | "furnished" | "failed";
  foundingMemoryEntryCount?: number | null;
  foundingError?: string | null;
}

export interface ExecutionRoomListResponse {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  rooms: ExecutionRoom[];
}

export interface ExecutionRoomChristenRequest {
  name: string;
  sessionId: string;
}

export interface ExecutionRoomChristenResponse {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  room: ExecutionRoom;
  /** New daemons return pending immediately; retained clients can ignore it. */
  founding?: "pending" | "furnished" | "failed";
  /** Retained for clients from the synchronous christening era. */
  foundingMemoryEntryCount: number;
}

export interface ExecutionWorkspaceSource {
  repository: string;
  ref?: string | null;
  branchName?: string | null;
}

export interface ExecutionCallbackConfig {
  url: string;
  secret: string;
}

export interface ExecutionStartRequest {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  providerId: string;
  config: ExecutionStartConfig;
  /**
   * Traits this session needs, such as `ios.simulator` (MAR-3699). A host
   * advertising `start.requires.v1` checks all of them before starting,
   * refuses a missing trait with an `ExecutionStartRequirementsRefusal`, and
   * echoes them on its 201 and 409 (`ExecutionStartRequirementsEcho`).
   * Absent or empty means none. A host without that capability may ignore
   * this field, so the shared client refuses to send it there (MAR-3725).
   */
  requires?: string[];
  /**
   * What the session's files may be (MAR-4352): a host advertising
   * `start.fileReach.v1` holds it to this, narrower than or as wide as what
   * the host allows, or refuses the start (`ExecutionFileReachRefusal`), and
   * echoes it on its 201 and 409 (`ExecutionFileReachEcho`). Absent means
   * the host's own choice for the session, as before. A host without that
   * capability may ignore this field, so the shared client refuses to send
   * it there.
   */
  fileReach?: ExecutionFileReach;
  metadata?: ExecutionSessionMetadata | null;
  workspace?: ExecutionWorkspaceSource;
  callback?: ExecutionCallbackConfig;
  /**
   * The named Environment on the host whose declared variables this session
   * should be prepared with (ADR-0011). A residency (Project) that names none
   * gets the Project's default; an errand that names none runs naked, on the
   * base set alone. The host never infers it, and a value never travels here —
   * this is a name, and the host holds what it stands for.
   */
  environment?: string | null;
  /**
   * The client's id for this start, as on a command envelope. The session's
   * initial user message echoes it as `clientMessageId` (MAR-3633).
   */
  commandId?: string;
  /** Who started the session, and so wrote its initial message (MAR-3633). */
  actor?: ExecutionActor;
}

/**
 * A change to a session's settings: the body of
 * `PATCH /v0/execution/sessions/:sessionId` (MAR-3662).
 *
 * Every field is optional, and one left out keeps its value; but a patch names
 * at least one, and a field the host does not know is refused rather than
 * dropped — a misspelt field that was dropped would read as a change made.
 *
 * `model` and `effort` are what the session's turns run on. On a host
 * advertising `sessions.modelSelection.v1` they change between turns: the host
 * takes the change at any time, leaves a turn already running on what it
 * started with, and runs every turn that starts afterwards on the new
 * selection, resuming the same conversation. It checks the selection against
 * its provider's catalog of models and the efforts each takes, and refuses one
 * the catalog does not offer.
 *
 * `permissionConfig` changes a running session's mode, on a host advertising
 * `sessions.permissionModes.v1` (MAR-4052). It replaces the session's whole
 * permission policy, as a start's `config.permissionConfig` sets it. A turn
 * already running keeps the mode it started with: the host either takes the
 * change for when that turn ends, and answers `appliesFrom: "next-turn"`, or
 * refuses it while the turn runs, with a 409 coded `turn-running`. Between
 * turns it applies at once (`appliesFrom: "now"`). A mode the host or the
 * session's provider cannot run is a 400 coded `unsupported-on-host` or
 * `unsupported-for-provider` (`ExecutionSessionPatchRefusal`). A refused patch
 * changes nothing it names. A host that predates the field refuses it as any
 * unknown field, rather than drop it.
 */
export interface ExecutionSessionPatchRequest {
  /** The session's display title; null clears it. The host may shorten it, and refuses a blank one. */
  title?: string | null;
  /** The model the session's turns run on from the next one; null is the provider's default. */
  model?: string | null;
  /** The reasoning effort they run with; null is the model's default. */
  effort?: string | null;
  /** The session's permission policy from the next turn, whole (MAR-4052). */
  permissionConfig?: ExecutionPermissionConfig;
  /**
   * The person settled the session (true), or took that back (false), on a
   * host advertising `sessions.settled.v1` (MAR-5673). The person's word,
   * kept and echoed: it never frees a checkout the session still works in,
   * which it holds until it is quiescent, and it changes nothing else: the
   * session still takes messages. Idempotent: settling a settled session, or
   * taking back a settle that isn't there, changes nothing and answers the
   * same.
   */
  settled?: boolean;
}

/**
 * A host's answer to a session patch (MAR-3662). A patch naming a model or an
 * effort is answered with the selection the session's next turn will run on —
 * `model` and `effort` both, whichever one it named — and with the title as
 * the host stored it, when it named one too. A patch naming a
 * `permissionConfig` is answered with the policy the next turn runs under,
 * and with `appliesFrom` (MAR-4052). A patch naming only a title is answered
 * as hosts have always answered one: `{ sessionId, title }`.
 */
export interface ExecutionSessionPatchResponse {
  /** Absent from a title-only answer, which predates the contract. */
  protocolVersion?: typeof EXECUTION_PROTOCOL_VERSION;
  sessionId: string;
  title?: string | null;
  model?: string | null;
  effort?: string | null;
  permissionConfig?: ExecutionPermissionConfig;
  /** Whether the session is settled now, when the patch named it (MAR-5673). */
  settled?: boolean;
  /**
   * When the patch's changes take effect (MAR-4052). Absent when the host does
   * not say, or says it in words this build does not know: unknown.
   */
  appliesFrom?: ExecutionSessionPatchAppliesFrom;
}

/**
 * `now` — no turn was running: the session is under the change already, and
 * its next turn runs with it. `next-turn` — a turn is running, and keeps what
 * it started with; the change applies when it ends, to every turn after it.
 * Either way the host has taken the change: its snapshot and the
 * `session.patch` it sends carry it from the answer on.
 */
export const EXECUTION_SESSION_PATCH_APPLIES_FROM = [
  "now",
  "next-turn",
] as const;
export type ExecutionSessionPatchAppliesFrom =
  (typeof EXECUTION_SESSION_PATCH_APPLIES_FROM)[number];

/**
 * Why a host refused a session patch, as `ExecutionSessionPatchRefusal.code`
 * says it (MAR-4052). Each comes with one status:
 *
 * - `turn-running` (409): a turn is running and this host does not change a
 *   session's mode during one. Nothing changed; the same patch may be sent
 *   again once the turn ends.
 * - `unsupported-on-host` (400): this host cannot change this session's mode
 *   while it runs. Sending it again will not help.
 * - `unsupported-for-provider` (400): the session's provider does not offer
 *   what the policy asks of it: a preset, mode, policy, sandbox, reviewer or
 *   collaboration mode its listing's `permissions` leave out. Only the part
 *   for the session's own provider is checked.
 * - `checkout-taken` (409, MAR-5673): a 0.40 host's refusal to take back the
 *   settle of a session at work beside another in its checkout. A host from
 *   0.41 never sends it, since a settle frees no checkout; it stays readable.
 */
export const EXECUTION_SESSION_PATCH_REFUSAL_CODES = [
  "turn-running",
  "unsupported-on-host",
  "unsupported-for-provider",
  "checkout-taken",
] as const;
export type ExecutionSessionPatchRefusalCode =
  (typeof EXECUTION_SESSION_PATCH_REFUSAL_CODES)[number];

/** The status each `ExecutionSessionPatchRefusalCode` comes with. */
export const EXECUTION_SESSION_PATCH_REFUSAL_STATUS = {
  "turn-running": 409,
  "unsupported-on-host": 400,
  "unsupported-for-provider": 400,
  "checkout-taken": 409,
} as const satisfies Record<ExecutionSessionPatchRefusalCode, number>;

/**
 * The body of a host's coded refusal of a session patch (MAR-4052), as the
 * start-requirements refusal is one of a start. `code` is what a client
 * branches on; `error` is for a person. A refusal with no code, such as a
 * model the catalog does not offer, stays the host's words alone.
 */
export interface ExecutionSessionPatchRefusal {
  error: string;
  code: ExecutionSessionPatchRefusalCode;
}

/**
 * Where a session actually worked, as the host prepared it — not as the client
 * asked. The two modes are the daemon's own vocabulary (ADR-0011 §2): an
 * **errand** clones a repository and disposes of it, a **residency** runs in a
 * standing Project on the host's shelf.
 *
 * `environment` is the name the host resolved, `null` when the session ran on
 * the base set alone. Nothing here is inferred: in project mode `branchName` is
 * the checkout's actual HEAD at start, and when the dispatcher asked for a
 * different one `requestedBranchName` reports what was asked so the two can be
 * compared instead of silently reconciled.
 */
export type ExecutionSessionWorkspace =
  | {
      mode: "repository";
      repository: string;
      branchName: string;
      baseRef: string;
      /** Absent on hosts that did not report the clone's path. */
      workspacePath: string | null;
      environment: string | null;
    }
  | {
      mode: "project";
      projectId: string;
      workingDirectory: string;
      /** Remote URL of the checkout, credential-redacted; null for non-git. */
      origin: string | null;
      /** `normalizeOriginKey(origin)` — the join key clients compare on. */
      originKey: string | null;
      /** Actual HEAD at start; null when detached or not a git checkout. */
      branchName: string | null;
      requestedBranchName?: string | null;
      environment: string | null;
      /**
       * Where it works in the project's checkout (MAR-5673): in it, or in a
       * worktree of its own, on a host advertising `start.worksIn.v1`.
       * Absent where the host didn't say, as from every host before it.
       */
      place?: ExecutionWorksInPlace;
    };

/** One Environment a Project may be started with, and whether it is ready. */
export interface ExecutionProjectEnvironmentRef {
  name: string;
  /** True for the Project's default — the one a session gets by naming none. */
  default: boolean;
  /** Every declared key of this environment is present on the host. */
  provisioned: boolean;
  /** Declared keys the host does not have. NAMES ONLY — never values. */
  missing: string[];
}

/**
 * A standing anchored workspace this host advertises. `origin`/`originKey` and
 * `environments` are derived facts the host computes at catalog load; they are
 * read-only and absent on hosts predating `projects.v2`.
 */
export interface ExecutionProject {
  id: string;
  name: string;
  workingDirectory: string;
  origin: string | null;
  originKey: string | null;
  environments: ExecutionProjectEnvironmentRef[];
}

export interface ExecutionProjectListResponse {
  /** Absent on hosts that served projects before the payload was contracted. */
  protocolVersion?: typeof EXECUTION_PROTOCOL_VERSION;
  projects: ExecutionProject[];
}

/**
 * A model a provider offers (`GET /v0/providers`): the `slug` a session names
 * in `config.model` or a patch's `model`, and the efforts it takes.
 */
export interface ExecutionProviderModel {
  slug: string;
  /** What to call it; the slug when the host sends no label. */
  label: string;
  /** The effort it runs with when none is named; null when the host names none. */
  defaultEffort: string | null;
  /**
   * The effort ids it takes: its own `effortOptions`, or else its provider's
   * `effortLevels`, or none when the host says neither.
   */
  efforts: string[];
}

/**
 * A provider a host serves (`GET /v0/providers`), the catalogue a session's
 * model and effort are checked against (MAR-3662). `available` and
 * `authenticated` are absent when the host does not say, which is not the same
 * as `false`.
 */
export interface ExecutionProvider {
  id: string;
  /** What to call it; the id when the host sends no label. */
  label: string;
  /** Installed on the host. */
  available?: boolean;
  /** Signed in: with `available`, it can serve a turn now. */
  authenticated?: boolean;
  /** The efforts the provider takes as a whole (`features.effortLevels`): what its default model takes. */
  effortLevels: string[];
  models: ExecutionProviderModel[];
  /**
   * The attachment kinds the provider takes (`features.attachmentKinds`), in
   * the host's own words (`image`, `pdf`). Absent when the host does not say,
   * or says it in a shape this build cannot read: unknown, not none (MAR-3783).
   */
  attachmentKinds?: string[];
  /** Whether features.sessionInstructions says this provider applies session instructions. Absent: unknown. */
  sessionInstructions?: boolean;
  /** Per-field support from features.sessionSelections. Absent: unknown. */
  sessionSelections?: { mcpServers: boolean; skills: boolean };
  /**
   * The account the provider is signed in as, as the host says it (MAR-3821).
   * Absent when the host does not say, or says it in a shape this build
   * cannot read: unknown, not "signed out".
   */
  account?: ExecutionProviderAccount;
  /**
   * How much of its account's limits the provider has used, as the host last
   * heard it (MAR-4198), on a host advertising `providers.usage.v1`. Absent
   * when the host does not say, or says it in a shape this build cannot read:
   * unknown, never "0%" and never "limited".
   */
  usage?: ExecutionProviderUsage;
  /**
   * The permission modes a session of this provider can ask for
   * (`features.permissions`, MAR-4052). Absent when the host does not say, or
   * says it in a shape this build cannot read: unknown, not none.
   */
  permissions?: ExecutionProviderPermissions;
  /**
   * The structured requests the provider asks with (`features.interactions`,
   * MAR-4052). Absent when the host does not say, or says it in a shape this
   * build cannot read: unknown, not none.
   */
  interactions?: ExecutionProviderInteractions;
  /**
   * Its own cap on its live sessions on this host, and how many are live now
   * (MAR-5692): Antigravity's, on the daemon. Absent when the host has none
   * for the provider, or says it in a shape this build cannot read (with a
   * warning): unknown, not "no cap".
   */
  sessionCap?: ExecutionProviderSessionCap;
  /**
   * What the host found of the person's Chrome for a provider that can drive
   * it (MAR-5726), on a host advertising `start.browser.chrome.v1`. Absent
   * when the provider can't, the host doesn't say, or says it in a shape this
   * build can't read: unknown, never "not installed".
   */
  chrome?: ExecutionProviderChrome;
}

/**
 * What a provider's sessions can ask for in `permissionConfig`: the presets,
 * and each provider's own settings. A value this build does not know is left
 * out, since nothing could ask for it. A provider's part is absent when the
 * provider has none.
 */
export interface ExecutionProviderPermissions {
  presets: ExecutionPermissionPreset[];
  codex?: {
    approvalPolicies: ExecutionCodexApprovalPolicy[];
    sandboxModes: ExecutionCodexSandboxMode[];
    /**
     * What each sandbox a session asks for really runs as on this host
     * (MAR-4054), whichever preset or part asked for it. A host may raise one:
     * where a container or the machine itself is the boundary,
     * `workspace-write` runs as `danger-full-access`, and so Codex's `ask`
     * runs with full access there. Null is a sandbox this host does not offer.
     * A sandbox left out, or the whole map absent, is one the host does not
     * speak for: unknown, not "as asked".
     */
    effectiveSandboxModes?: Partial<
      Record<ExecutionCodexSandboxMode, ExecutionCodexSandboxMode | null>
    >;
    /**
     * The reviewers a session may name. Absent when the host does not offer a
     * choice, and then a session names none.
     */
    approvalsReviewers?: ExecutionCodexApprovalsReviewer[];
    /**
     * The collaboration modes a session may name. Absent when the host does
     * not offer a choice, and then a session names none.
     */
    collaborationModes?: ExecutionCodexCollaborationMode[];
  };
  claudeCode?: {
    permissionModes: ExecutionClaudePermissionMode[];
  };
  antigravity?: {
    modes: ExecutionAntigravityPermissionMode[];
  };
}

/**
 * How a provider asks a person something. A kind this build does not know is
 * left out of both lists.
 */
export interface ExecutionProviderInteractions {
  /**
   * The kinds it asks with, as structured `input-request` items (on a host
   * advertising `interactions.structured`). Which ones a session meets
   * depends on its mode: a full-access session may never ask.
   */
  inputRequests: ExecutionInteractionRequestKind[];
  /** The kinds it never asks with. */
  unavailable: ExecutionInteractionRequestKind[];
}

/**
 * Who a provider on a host is signed in as: the host's word, never verified.
 * Nothing in the protocol checks it against the provider, so it is a label to
 * show an owner, never an authorisation. It is personal data (an email):
 * show it to owners only (MAR-3818).
 */
export interface ExecutionProviderAccount {
  /**
   * Who it is: an email, or what the host's operator wrote. Read cleaned of
   * control and bidirectional-formatting characters, trimmed, and cut to
   * `EXECUTION_PROVIDER_ACCOUNT_TEXT_MAX_LENGTH`.
   */
  label: string;
  /** The account's plan (`pro`), when the host knows it; read as `label` is. */
  plan?: string;
  /**
   * Where the host got it: `sign-in` when the provider's own sign-in said so
   * (still unverified: the host read it, nobody checked it), `label` when an
   * operator wrote it beside the token.
   */
  source: ExecutionProviderAccountSource;
  /**
   * The calendar day the sign-in ends (`2027-09-30`), when the operator wrote
   * one. No time and no zone: it is the day as written.
   */
  expiresOn?: string;
}

export const EXECUTION_PROVIDER_ACCOUNT_SOURCES = ["sign-in", "label"] as const;
export type ExecutionProviderAccountSource =
  (typeof EXECUTION_PROVIDER_ACCOUNT_SOURCES)[number];

/**
 * The longest an account's `label` or `plan` is read, in UTF-16 units: past
 * it the text is cut. An email is at most 254, so a real one is never cut.
 */
export const EXECUTION_PROVIDER_ACCOUNT_TEXT_MAX_LENGTH = 256;

/**
 * How much of a provider's account's limits are used, as its host last heard
 * it (MAR-4198). It ages: `observedAt` says when, and a window past its
 * `resetsAt` no longer says anything (`executionProviderUsageWindowLimits`).
 */
export interface ExecutionProviderUsage {
  /** When the host heard it (ISO 8601). */
  observedAt: string;
  /**
   * `turn`: a session's own report during a turn (Claude's numbers move only
   * when a turn runs). `read`: the host asked the provider.
   */
  source: ExecutionProviderUsageSource;
  /**
   * The provider's own verdict, when it gives one: `limited` refuses turns
   * now, `warning` is close. Absent when it gives none, or one this build
   * does not know.
   */
  status?: ExecutionProviderUsageStatus;
  /** Each limit window, in the host's order. A window this build cannot read is left out. */
  windows: ExecutionProviderUsageWindow[];
  /**
   * The provider's credits, for display in usage details only (MAR-4249).
   * Optional under `providers.usage.v1`; absent or unreadable is unknown.
   * Credits do not change whether a used-up window refuses a turn.
   */
  credits?: ExecutionProviderUsageCredits;
}

/** A provider's reported credits, independent of its limit windows. */
export interface ExecutionProviderUsageCredits {
  hasCredits: boolean;
  unlimited: boolean;
  /**
   * A plain decimal string, with an optional minus sign, as reported: never
   * converted to a number. Controls and bidi formatting are removed and
   * surrounding whitespace trimmed. More than
   * `EXECUTION_PROVIDER_USAGE_CREDITS_BALANCE_MAX_LENGTH` UTF-16 units after
   * cleaning drops the credits rather than changing the amount by cutting it.
   */
  balance?: string;
  /**
   * When the host heard the credits (ISO 8601), if different from the usage's
   * `observedAt`. Absent or unreadable: use the usage's timestamp.
   */
  observedAt?: string;
}

/** Maximum cleaned credit balance length; an overlong balance is never cut. */
export const EXECUTION_PROVIDER_USAGE_CREDITS_BALANCE_MAX_LENGTH = 128;

/** One limit window of a provider's account: how much of it is used. */
export interface ExecutionProviderUsageWindow {
  /**
   * The provider's name for it: `five_hour`, `seven_day`, `seven_day_opus`,
   * `codex`. One per usage: a later window with the same id is left out.
   */
  id: string;
  /** `session` (a few hours), `week`, or `other`: what else it is, or a span this build does not know. */
  span: ExecutionProviderUsageWindowSpan;
  /** Short words for people: "Session", "Week", "Opus week". The id when the host sends none. */
  label: string;
  /** 0–100, as used. Clamped on read. */
  usedPercent: number;
  /** When it starts again (ISO 8601). Absent when the provider doesn't say. */
  resetsAt?: string;
  /**
   * The model family it limits: `opus`, `sonnet`, `fable`, or a Codex model
   * slug. Absent: every model.
   */
  modelFamily?: string;
  /**
   * When the host heard this window (ISO 8601), where it heard the usage's
   * windows at different times (MAR-4943), so a reader can keep each one's
   * history. Absent or unreadable: the usage's `observedAt`.
   */
  observedAt?: string;
}

export const EXECUTION_PROVIDER_USAGE_SOURCES = ["turn", "read"] as const;
export type ExecutionProviderUsageSource =
  (typeof EXECUTION_PROVIDER_USAGE_SOURCES)[number];

export const EXECUTION_PROVIDER_USAGE_STATUSES = [
  "ok",
  "warning",
  "limited",
] as const;
export type ExecutionProviderUsageStatus =
  (typeof EXECUTION_PROVIDER_USAGE_STATUSES)[number];

export const EXECUTION_PROVIDER_USAGE_WINDOW_SPANS = [
  "session",
  "week",
  "other",
] as const;
export type ExecutionProviderUsageWindowSpan =
  (typeof EXECUTION_PROVIDER_USAGE_WINDOW_SPANS)[number];

/**
 * The longest a usage window's `id`, `label` or `modelFamily` is read, in
 * UTF-16 units: past it the text is cut, as an account's is.
 */
export const EXECUTION_PROVIDER_USAGE_TEXT_MAX_LENGTH = 128;

export interface ExecutionProviderListResponse {
  /** Absent on hosts that served the catalogue before the payload was contracted. */
  protocolVersion?: typeof EXECUTION_PROTOCOL_VERSION;
  providers: ExecutionProvider[];
}

/**
 * A named template on a host: declared variable NAMES, never their values.
 * Values live in one file per environment on the box and never cross this wire
 * — a payload carrying a `values` field is rejected outright, not sanitised,
 * because a host that offered one has misunderstood the contract (ADR-0011 §5).
 */
export interface ExecutionEnvironment {
  name: string;
  keys: string[];
  /** Composition: this environment's bundle unions its includes'; own keys win. */
  includes?: string[];
  provisioned: boolean;
  missing: string[];
}

export interface ExecutionEnvironmentListResponse {
  protocolVersion: typeof EXECUTION_PROTOCOL_VERSION;
  environments: ExecutionEnvironment[];
}

/** The declarable half of an Environment: its shape, never its contents. */
export interface ExecutionEnvironmentDeclaration {
  /** Optional in a PUT body; the URL names the environment. */
  name?: string;
  keys: string[];
  includes?: string[];
}

export type ExecutionDecodeFailureReason =
  | "malformed-json"
  | "unsupported-protocol-version"
  | "invalid-envelope"
  | "unknown-kind"
  | "invalid-payload";

/**
 * `dropped-invalid-field`: what is at `path` could not be read and was left
 * out. `dropped-excess-entries`: the list at `path` was cut at its cap, and
 * its later entries left unread (host profiles, MAR-3725; a choice question's
 * options, MAR-4002).
 */
export interface ExecutionDecodeWarning {
  reason: "dropped-invalid-field" | "dropped-excess-entries";
  path: string;
}

/**
 * A well-formed event envelope of a kind this reader does not know (MAR-3633).
 *
 * Not a broken frame: a host newer than this build sent something it predates.
 * The envelope cannot be applied, but its place in the stream is certain, so a
 * reader steps over it — advances its cursor to `seq` — instead of treating it
 * as lost. That is what lets a host add an event, delta or item kind without
 * breaking the readers that do not know it.
 */
export interface ExecutionSkippedEnvelope {
  sessionId: string;
  seq: number;
  /**
   * The discriminant that was not recognised: `event.kind`, `event.provider`,
   * `event.delta.kind`, or `event.delta.item.kind`.
   */
  path: string;
  /** Its value, for a log line. */
  kind: string;
}

export type ExecutionDecodeResult<T> =
  | { ok: true; value: T; warnings?: ExecutionDecodeWarning[] }
  | {
      ok: false;
      reason: ExecutionDecodeFailureReason;
      /**
       * Present only from `decodeExecutionHostProfile`: the field that made
       * the whole answer unreadable, such as `platform.os` (MAR-3725).
       */
      path?: string;
      /**
       * Present only from `decodeExecutionEventEnvelope`, with reason
       * `unknown-kind`: where the unknown envelope sat, so a stream reader can
       * skip it and keep its place.
       */
      skipped?: ExecutionSkippedEnvelope;
    };
