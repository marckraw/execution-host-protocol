# Execution Host Protocol

Public, transport-agnostic wire contract shared by agent execution runtimes and
clients. It contains TypeScript types plus dependency-free runtime codecs for
the versioned JSON envelopes used to start Sessions, send commands, and stream
events — and, under its `client` subpath, one client that speaks them to a
host over HTTP and SSE, with `port` carrying the same API over a
`MessagePort` and `testing` holding any carrier to it.

## Boundaries

The package root is the contract: public request/envelope types, defensive
validators, encoders, and recorded contract fixtures. It has no transport and
never imports the client, so a consumer of the contract loads none.

`@mrck-labs/execution-host-protocol/client` is the one place the contract meets
HTTP: a host's routes, its event stream, stream sequencing, and the session
snapshot it serves. It has no dependencies beyond the contract beside it.

`/port` carries the client's `ExecutionHostApi` over a `MessagePort`, for a
host in an Electron utility process or a worker thread, and `/testing` is the
conformance suite every carrier passes. Neither has dependencies, and neither
is reachable from the root.

Excluded from both: persistence, provider implementations, and daemon-internal
state.

Readers ignore unknown object fields so additive producers remain compatible.
Required known fields and discriminants are still validated. Package semver
tracks library releases; `EXECUTION_PROTOCOL_VERSION` tracks wire compatibility.

## Session instructions

`ExecutionStartRequest.config.instructions` supplies session-level provider
instructions separately from `initialMessage`. A host advertising
`start.instructions.v1` applies them on start, resume, and every replacement
process, including after a host restart. The host preserves its provider's
default prompt and appends the instructions at system/developer priority.

The limit is 32 KiB of UTF-8, including whitespace. Empty strings are valid;
omission preserves existing behavior. Instructions are fixed by the first
successful start for a session id. A `409` / `status: "exists"` neither updates
nor confirms the frame: the existing session may have different instructions,
or none. A caller that needs to establish a particular frame must use a fresh
session id; the client does not echo or compare an instructions digest.

Support is per provider. The host-wide capability means the host understands
the field; `/v0/providers` advertises `features.sessionInstructions` for each
adapter (decoded as `ExecutionProvider.sessionInstructions` by the shared
client). A capable host refuses an unsupported provider with HTTP 400 and
`{ "code": "instructions-unsupported-provider" }`. The shared client types this
as `ExecutionStartInstructionsError` with the same code and `status: 400`.
`instructions-unsupported` is reserved for the missing host capability; that
refusal has `status: null` and nothing is sent.

Invalid or oversized values fail decoding
with `invalid-payload`; the shared client rejects them with a `TypeError` before
probing. For any supplied string the client probes `/health` once (shared with
other start gates) and refuses `ExecutionStartInstructionsError` with code
`instructions-unsupported` before sending unless the capability is advertised.

## Session MCP servers and skills

`config.mcpServers?: string[]` and `config.skills?: string[]` select names from
`GET /v0/host`'s inventory. Omit a field to retain its host/provider defaults;
`[]` enables none. Each list has at most 1024 unique names, each 1–256
characters and not blank. Duplicate, malformed, or oversized lists are refused
as `invalid-payload`; the client rejects them locally with `TypeError`.
Unknown MCP names get HTTP 400 `unknown-mcp-server`. Unknown skills, including
skills unavailable to the chosen provider, get HTTP 400 `unknown-skill`.

Picks are fixed at first start and persist across resume, process replacement,
and host restart. A 409 / `status: "exists"` neither changes nor confirms them;
use a fresh session id to establish a particular selection.

The host advertises `start.selections.v1`. The client refuses to send picks,
including empty lists, to a host without it: `ExecutionStartSelectionError`,
code `selection-unsupported`, `status: null`. Per-provider support is offered
as `/v0/providers`' `features.sessionSelections`, decoded as
`ExecutionProvider.sessionSelections`. Both have the shape
`{ mcpServers: boolean, skills: boolean }`; absent means unknown. Each field
is checked independently, including when its selection is `[]`. A capable host's
unsupported-provider refusal is a distinct HTTP 400 code,
`selection-unsupported-provider`. Coded 400s become `ExecutionStartSelectionError`
with `code`, `reason` (`"mcpServers"` or `"skills"`, identifying the refused field),
`operation: "start"`, and `status: 400`.

For agents-daemon provider support and enforcement details, see the
[daemon FAQ](https://github.com/ef-global/agents-daemon/blob/master/docs/ecosystem-faq.md#can-a-session-choose-only-some-host-mcp-servers-and-skills).

## Streaming text: full patches and negotiated increments

A `conversation.item.patch` normally carries `text`: the item's **whole** text
as of that envelope. That is simple and self-healing — any single patch is
enough to reach the right state — but it makes a stream cost the square of its
own length, because every envelope restates everything before it. One
production session spent 1.51 GB of envelopes on a ~110 KB reply (MAR-2218).

A host may therefore offer `patch.textAppend`: the text to **append** to the
item's current text. It is an additive field, not a new envelope kind, and it
is **opt-in**. A host advertises `deltas.append.v1` among its capabilities, and
a subscriber that wants increments asks for them when it subscribes. A
subscriber that does not ask receives full-text patches exactly as before —
adopting this changes nothing for a client that ignores it.

Rules a client must follow:

- **Order matters.** Appends apply strictly in `seq` order onto the item's
  current text. Applying them out of order, or twice, corrupts the item;
  `text` has neither property, which is why it stays the default.
- **Never guess after a gap.** A client that cannot be certain it has every
  append in order — after a resume, after a dropped connection, or when it
  joined mid-item — must not try to reconstruct. It falls back to the session
  snapshot or to the item's next full-text patch, both of which always carry
  the complete text.
- **`text` wins.** The two are alternatives, not a pair to merge. When a patch
  carries both, `text` is authoritative and `textAppend` is redundant.
- **A terminal patch always carries `text`.** An item leaving `streaming`
  restates its whole text, so every stream ends on a self-contained value no
  matter what happened in the middle.

## Who sent it: actors and command ids

Several people may drive one session through one client, so a command says who
sent it. Every command envelope, and the start request, may carry an `actor` —
a person or an agent, by the sending client's own id for them, the name it
showed, and how it reached the host — and a `commandId`, the client's own id
for that command: unique within the session, reused when the same command is
retried.

```json
{
  "protocolVersion": 1,
  "sessionId": "accent_8f2c",
  "commandId": "4b7e1a52-6f0e-4d0b-9a57-0c3f5d2e8a11",
  "actor": {
    "kind": "person",
    "id": "usr_piotr",
    "displayName": "Piotr",
    "via": "app"
  },
  "command": { "kind": "send-message", "text": "Ship the staging banner" }
}
```

A host advertising `items.author.v1` echoes both on the user `message` item the
command created — `author`, and the command id as `clientMessageId` — so a
client can match the transcript to its own sends. A `send-message` or `steer`
creates such an item; so does the start request, for the initial message.
Beside the fields every item carries, it reads:

```json
{
  "kind": "message",
  "actor": "user",
  "text": "Ship the staging banner",
  "delivery": "queued",
  "author": {
    "kind": "person",
    "id": "usr_piotr",
    "displayName": "Piotr",
    "via": "app"
  },
  "clientMessageId": "4b7e1a52-6f0e-4d0b-9a57-0c3f5d2e8a11"
}
```

(The item's `actor` stays what it was, the role. The person is the `author`.)

An actor's `via` (MAR-5634) is how the command reached the host, recorded and
said, never refused on:

| `via`        | What sent it                                                       |
| ------------ | ------------------------------------------------------------------ |
| `app`        | a person in accent.: the web app, the native app, desktop or local |
| `token`      | their own AI app, through one of their tokens                      |
| `automation` | an Automation or a schedule, and any persona one starts            |
| `line`       | a queued start that the line fired                                 |

- **Optional, everywhere.** An envelope without either decodes exactly as
  before, and a host predating them (0.14 and older) ignores both, so sending
  them is always safe. A host advertising `commands.actor.v1` reads and records
  them.
- **Strict coming in, tolerant going out.** A host refuses, as
  `invalid-payload`, a command or start request whose `actor` or `commandId` is
  present but unreadable — an unknown actor kind, `null`, an empty id or name,
  one over 256 characters, or, since 0.38.0, an actor without a `via` or with
  one this build does not know — because dropping either would look like
  success. A reader drops an unreadable `author` or `clientMessageId` from an
  item with a `dropped-invalid-field` warning and keeps the message. An
  `author` a host recorded before `via`, or with a `via` this build does not
  know, keeps who it was and leaves `via` out (`ExecutionMessageAuthor`).
- **Fixed at creation.** A patch never carries `author` or `clientMessageId`,
  and a reader ignores them if one does.
- **The host records; the client vouches.** `actor` is the sending client's
  word. A host has no users of its own, so authorizing who may act stays with
  the client that knows them. No host refuses on it.

## A provider's session cap

A host may cap how many of a provider's sessions are live at once: Antigravity's,
on the daemon (`ANTIGRAVITY_MAX_SESSIONS`). Such a provider carries a
`sessionCap` in `GET /v0/providers` (`ExecutionProviderSessionCap`, MAR-5692):

```json
{ "maxConcurrentSessions": 2, "liveSessions": 1 }
```

- **It protects the machine and the provider's quota**, and is no check on who
  asks. A session is live while it holds a process of the provider's or is
  being given one. Past the cap, a start, or a command that needs a new
  process, is refused, whoever sent it, as the host refuses anything, in its
  own words. A stop, an interrupt or an approval never counts against it.
- **It is configuration on the host**, reported with the host's live count as
  it is now. A client reads it to say how many run and how many may; it never
  changes it.
- **Unknown is not "no cap".** A cap the listing cannot read is left out of the
  provider, named in `warnings` (`providers.N.sessionCap`), and never costs the
  catalogue. `decodeExecutionProviderSessionCap` reads one on its own.

The drive policy of 0.38 (an owner, switches, `drivePolicyRefusalOf`,
`providers.drivePolicy.v1`) is gone since MAR-5692: a provider is offered where
it is installed and signed in, and nothing refuses on who asks. A listing that
still carries a `drivePolicy` has it ignored.

## Images in tool results

A host advertising `items.toolAttachments.v1` may include optional
`attachments` and `attachmentOmissions` on a `tool-result` (MAR-3926).
All existing required fields remain required, including `toolName` and
`relatedItemId` (both nullable) and `outputText`. Keep the full tool text,
including existing `[image]` placeholders, alongside the references:

```json
{
  "kind": "tool-result",
  "toolName": "Read",
  "relatedItemId": "call-1",
  "outputText": "Screenshot captured.\n[image]",
  "attachments": [
    {
      "id": "image-1",
      "name": "screen.png",
      "mimeType": "image/png",
      "sizeBytes": 1024,
      "width": 800,
      "height": 600
    }
  ],
  "attachmentOmissions": { "turn-limit": 2 }
}
```

As with the other examples, the item's base fields are omitted here. Image
references reuse the message attachment metadata names, adding positive integer
`width` and `height`. `sizeBytes` is the positive integer size of the original.
Ids are opaque session-scoped tokens, starting with an
ASCII letter or digit and continuing with letters, digits, `.`, `_` or `-`.
Names are non-empty display filenames, without slashes, backslashes or
control characters. MIME metadata is a bounded `image/<token>` string, at most
255 code units (reusing the existing attachment MIME bound), with no parameters
or whitespace. It is open to JPEG and future
image types; it is not a PNG-only wire type. Metadata does not promise that a
consumer can decode or render that format. Initial host admission is for static
PNG; JPEG admission can follow without changing this shape.

**Persist, then emit.** The host stores an image before emitting its reference
on `conversation.item.add`. That reference belongs to the owning session and is
immutable after emission. The same metadata appears in replayed adds and the
snapshot's `conversation`; a snapshot must not invent new ids or re-admit the
image. Patches cannot add or change either metadata field, and readers ignore
them on `conversation.item.patch`. Bytes, base64, URLs, filesystem paths and
arbitrary provider/error text never belong in this metadata. Fetching images,
persistence, decoding and quota accounting are outside this contract change.

**Tolerant readers.** Absent fields stay absent; empty lists/maps are valid.
Readers project known fields and ignore unknown ones. A malformed attachment
is dropped with a `dropped-invalid-field`
warning at its index; valid siblings and all valid tool text remain. A non-array
or a list longer than eight is dropped as a whole before traversal, with one
warning. The item decoder serves standalone items, events/replay and client
snapshots, whose warning paths point into `conversation`. Invalid required tool
fields still reject the item. Published 0.17.0 and 0.22.0 readers ignore both
new fields and preserve the text unchanged; old hosts can omit them. Keep them
optional across at least one release of hosts, servers and apps. Wire
`protocolVersion` stays 1.

**Bounded omissions.** `attachmentOmissions` is a fixed code-to-count map:

| Code                    | Meaning                                             |
| ----------------------- | --------------------------------------------------- |
| `unsupported-mime-type` | The host does not admit this image format.          |
| `invalid-image`         | The image or its dimensions could not be validated. |
| `image-too-large`       | The image exceeds a per-image limit.                |
| `turn-limit`            | The outer turn's count or byte budget is exhausted. |
| `session-limit`         | A session or all-attachment budget is exhausted.    |
| `storage-failed`        | The host could not persist an admitted image.       |

Counts are non-negative safe integers (0 through `Number.MAX_SAFE_INTEGER`),
so the reader can represent them exactly; no separate product quota is inferred.
An absent code or a zero count means no omissions. Unknown codes are ignored, malformed
known counts drop individually with warnings, and an invalid map drops as a
whole. Only the six known codes are traversed, so omissions do not create an
unbounded list or warning stream. Omission counts do not grant image slots or
reset admission budgets.

The following exported constants capture the owner's admission budgets. Readers
bound each result list and each image's metadata; hosts enforce accumulated
turn/session quotas independently, including subagents and late resident results
in the same outer turn:

| Constant                                               | Limit                      |
| ------------------------------------------------------ | -------------------------- |
| `EXECUTION_TOOL_ATTACHMENT_MAX_BYTES`                  | 8,388,608 bytes (8 MiB)    |
| `EXECUTION_TOOL_ATTACHMENT_MAX_PIXELS`                 | 16,000,000 pixels          |
| `EXECUTION_TOOL_ATTACHMENT_MAX_SIDE`                   | 8,000 px on either side    |
| `EXECUTION_TOOL_ATTACHMENTS_MAX_COUNT`                 | 8 images per outer turn    |
| `EXECUTION_TOOL_ATTACHMENTS_MAX_TURN_BYTES`            | 67,108,864 original bytes  |
| `EXECUTION_TOOL_ATTACHMENTS_MAX_SESSION_COUNT`         | 100 lifetime image slots   |
| `EXECUTION_TOOL_ATTACHMENTS_MAX_SESSION_BYTES`         | 335,544,320 original bytes |
| `EXECUTION_TOOL_ATTACHMENTS_MAX_SESSION_PREVIEW_BYTES` | 167,772,160 preview bytes  |
| `EXECUTION_TOOL_ATTACHMENT_MAX_RENDITION_BYTES`        | 2,097,152 bytes            |

The daemon's existing 500 MiB all-attachment ceiling still includes
person-supplied files; it stores no accent. previews. Failed admissions and
replay must not create unlimited records or reset lifetime slots. A host serving
many sessions must also bound memory, active I/O and queues across its process.
These are host obligations, not state or quota enforcement in this package.

## Changing the model between turns

A session's model and effort are set when it starts (`config.model`,
`config.effort`). On a host advertising `sessions.modelSelection.v1` they
change between turns, by patching the session:

```http
PATCH /v0/execution/sessions/accent_8f2c
Content-Type: application/json

{ "model": "claude-opus-5-5", "effort": "high" }
```

The host answers with the selection the next turn will run on:

```json
{
  "protocolVersion": 1,
  "sessionId": "accent_8f2c",
  "model": "claude-opus-5-5",
  "effort": "high"
}
```

- **Any time; from the next turn.** The host takes a change whether the
  session is idle or mid-turn. A turn already running keeps what it started
  with, and every turn that starts afterwards runs on the new selection — a
  message queued behind the running turn included — resuming the same
  conversation. Exactly: a turn runs on the selection in force when its
  `turn.add` was sent, so a follower can tell what each turn ran on from the
  stream alone.
- **Checked against the catalog.** The model must be one the session's
  provider offers, and the effort one that model takes — or, with the
  provider's default model, one the provider takes. Anything else is a `400`
  that says which. null asks for the default. A field left out keeps its
  value, and it is the selection that results which is checked. The provider
  itself never changes: continuation tokens belong to it.
- **Strict coming in.** `ExecutionSessionPatchRequest` is
  `{ title?, model?, effort? }`; a patch naming none of them, or anything else,
  is `invalid-payload` (`decodeExecutionSessionPatchRequest`). One naming only a
  title is the title patch hosts have always taken, answered as always with
  `{ sessionId, title }`.
- **Followers hear it.** The change is a `session.patch` delta carrying
  `model` and `effort` together. A reader older than 0.17 decodes it as an
  empty patch and carries on. The session's snapshot carries its current
  `model` and `effort`; a host that does not report them leaves both absent,
  which is not the same as reporting the defaults.

## Permission modes, and changing a running session's

A session's permission policy is its `permissionConfig`
(`ExecutionPermissionConfig`): a `preset`, and each provider's own settings in
its own words. Claude Code's part is a `permissionMode`. Antigravity's is a
`mode`: `default`, `accept-edits`, `auto` or `plan` (MAR-5634). Codex's is an
`approvalPolicy` and a `sandbox`, and two more it may name:

- **`approvalsReviewer`**: who answers Codex's approval requests, `user` (the
  person) or `auto_review` (Codex's own reviewer, which approves for them).
  Absent leaves it to the host, which asks the person.
- **`collaborationMode`**: `plan` has Codex investigate and propose a plan
  before changing anything, asking its questions as `choice` requests;
  `default`, as when it is absent, works as Codex always has.

**The preset decides; a provider part applies only under `custom`.**

| `preset` | Claude Code                        | Codex                                |
| -------- | ---------------------------------- | ------------------------------------ |
| `ask`    | `default`                          | `on-request` in `workspace-write`    |
| `yolo`   | `bypassPermissions` (full access)  | `never` in `danger-full-access`      |
| `custom` | its `claudeCode` part, or as `ask` | its `codex` part, whole, or as `ask` |

- Under `custom`, the part for the session's own provider is the policy, whole.
  `custom` without that part runs as `ask`.
- Under `ask` and `yolo`, the parts are still read, and must be valid, but they
  change nothing. A client may send every provider's part with every preset,
  as accent.'s full access does (`yolo` with both parts spelt out).
- The part for another provider is ignored under any preset.
- So Codex's plan collaboration mode and its reviewer are asked for under
  `custom`, as Claude Code's `plan` is.
- A Codex sandbox is what a session asks for, not always what runs. Where a
  container or the machine itself is the boundary, a host may run
  `workspace-write` as `danger-full-access`, so `ask` runs with full access
  there. The provider listing says so per host, in `effectiveSandboxModes`
  (see [the client](#the-client)).

```json
{
  "preset": "custom",
  "codex": {
    "approvalPolicy": "on-request",
    "sandbox": "workspace-write",
    "approvalsReviewer": "auto_review",
    "collaborationMode": "plan"
  }
}
```

A session starts with one (`config.permissionConfig`). On a host advertising
`sessions.permissionModes.v1`, a running session's changes by patching it, as
its model does:

```http
PATCH /v0/execution/sessions/accent_8f2c
Content-Type: application/json

{ "permissionConfig": { "preset": "yolo" } }
```

```json
{
  "protocolVersion": 1,
  "sessionId": "accent_8f2c",
  "permissionConfig": { "preset": "yolo" },
  "appliesFrom": "now"
}
```

- **Whole.** The patch's `permissionConfig` replaces the session's whole
  policy; nothing is merged.
- **Never under a running turn.** A turn already running keeps the mode it
  started with. Between turns the change applies at once, and the answer says
  `appliesFrom: "now"`. During a turn the host does one of two things:
  - it takes the change for when the turn ends, and answers
    `appliesFrom: "next-turn"`;
  - or it refuses, with a 409 coded `turn-running`.

  An `appliesFrom` in words a reader does not know is left out (unknown), and
  never costs the answer: by then the change was made.

- **Refused with a code.** A refusal a client should branch on is an
  `ExecutionSessionPatchRefusal`, `{ error, code }`
  (`decodeExecutionSessionPatchRefusal`). Each code has one status
  (`EXECUTION_SESSION_PATCH_REFUSAL_STATUS`):
  - `turn-running` (409): a turn is running. Send it again once it ends.
  - `unsupported-on-host` (400): this host cannot change this session's mode
    while it runs. Sending it again will not help.
  - `unsupported-for-provider` (400): the session's provider does not offer
    what the policy asks of it: something its listing's `permissions` leave
    out. Only the part for the session's own provider is checked.

  A refused patch changes nothing it names. Any other refusal, such as a model
  the catalog does not offer, stays the host's words alone.

- **Heard.** Once the host takes a change, it tells followers with a
  `session.patch` delta carrying the whole `permissionConfig`, and so it does
  for a change of its own, as when an approved plan leaves plan mode.
- **On the snapshot.** The session's snapshot carries the `permissionConfig`
  its next turn runs under, whoever set it, so a client that reconnects, or
  never saw the start, reads the mode there. It is read as tolerantly as the
  rest of the snapshot:
  - a host that does not say leaves it absent, by leaving it out or with null,
    which is unknown, not the host's default;
  - a field inside it this build does not know is ignored;
  - one it cannot read is left out, named in `warnings`, and never costs the
    snapshot (`decodeExecutionPermissionConfig` reads it).
- **Strict coming in.** A preset, mode, policy, sandbox, reviewer or
  collaboration mode this build does not know is `invalid-payload`. So is a
  field it does not know anywhere inside the policy: a misspelt
  `approvalReviewer` that was dropped would read as a change made.
- **Not sent where it would be misread.** A host without the capability
  refuses the field as any unknown patch field, in words about something else.
  So the client asks `/health` first and throws `unsupported-on-host` itself,
  without sending anything, and a client can hide its switcher there
  (`hostTakesPermissionModes`).

Which modes a provider has, and which of them ask, is on its catalogue entry:
`permissions` and `interactions` (see [the client](#the-client)).

## Files beside images

A `send-message` and a start's `config` carry `inlineAttachments`: an array of
`ExecutionInlineAttachment`, each an image or, on a host advertising
`attachments.inline-file.v1`, a file (MAR-3783):

```json
[
  {
    "kind": "image",
    "name": "diagram.png",
    "mimeType": "image/png",
    "sizeBytes": 3,
    "dataBase64": "AQID"
  },
  {
    "kind": "file",
    "name": "notes.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 3,
    "dataBase64": "AQID"
  }
]
```

The decoders read both kinds. A `kind` they do not know fails the whole
command or start (`invalid-payload`); it is never dropped, since a message
delivered without part of what was sent with it is worse than a refused one.

**What a host promises under `attachments.inline-file.v1`.**

- It keeps each file for that session only, and tells the agent where to
  read it.
- It never opens, unpacks, runs or renders a file. What the agent does with
  it is the agent's turn, like anything else it reads.
- `name` and `mimeType` are the sender's words, trusted for nothing: not as a
  path, not as a type.
- The file goes when the session is torn down.

A host without the id refuses the whole command, text included, with a `400`,
so a person's message would be lost with the file.

**The limits**, for images and files together, are agents-daemon's image
limits, and caps on the two strings beside the bytes, exported as constants:

| Constant                                           | Limit                            |
| -------------------------------------------------- | -------------------------------- |
| `EXECUTION_INLINE_ATTACHMENTS_MAX_COUNT`           | 4 attachments a command or start |
| `EXECUTION_INLINE_ATTACHMENT_MAX_BYTES`            | 10 MiB each, decoded             |
| `EXECUTION_INLINE_ATTACHMENTS_MAX_TOTAL_BYTES`     | 20 MiB together, decoded         |
| `EXECUTION_INLINE_ATTACHMENT_NAME_MAX_LENGTH`      | 255 characters of `name`         |
| `EXECUTION_INLINE_ATTACHMENT_MIME_TYPE_MAX_LENGTH` | 255 characters of `mimeType`     |

A character is a UTF-16 code unit, JavaScript's string length, as the
one-shot's caps count them; without the two caps a 3-byte image could carry a
name of any size. `dataBase64` is padded standard base64, and `sizeBytes` is
exactly the length it decodes to. **An empty attachment cannot be sent**: one
of 0 bytes is refused, image or file, as agents-daemon refuses an image of
`sizeBytes <= 0`. A host refuses the whole command past any of these.
`checkExecutionInlineAttachments(attachments)` checks all of this without
decoding a byte, and says how many entries are files; a problem names the
entry by its `index`, never by its name.

**The shared client never sends a file to a host that has not said it takes
one.** `command()` with a `send-message`, and `start()`, check
`inlineAttachments` first; past a limit, or malformed, they throw an
`ExecutionInlineAttachmentsError` (codes `invalid`, `name-too-long`,
`mime-type-too-long`, `empty`, `too-many`, `too-large`, `size-mismatch`,
`total-too-large`) and send nothing. That holds for images too: the host
would have refused them whole, except a name or type past 255 characters,
which agents-daemon took and the client now refuses. Then a request carrying a
`kind: "file"` entry reads `/health`, within the health timeout or the
caller's `timeoutMs` when shorter (a start with `requires` shares the one
read). A host that does not advertise the id, or whose descriptor is
unreadable, is refused here, unsent, with code `files-unsupported`; a failed
probe is its `ExecutionHostError` with `operation: "health"`. A request
without a file is unchanged: no probe, one request, the same bytes.
`hostTakesInlineFiles(health)` asks the question ahead of time.

The older `attachments` field of a `send-message` (`unknown[]`, opaque to this
package) is not the way to send a file: nothing checks or gates it, so a file
put there goes to any host, one without the id included.

**No error carries a file.** The client's own refusals name an entry by index.
A host's refusal may quote a file's name (agents-daemon's do), and a
transport's error the body being sent, so for a request carrying a file the
client carries neither: an `ExecutionHostError` keeps its `kind` and `status`
but its `reason` is the client's own sentence and it has no `cause`, and a
`requirements-unmet` start keeps `missingTraits` but not the host's `error`. A
caller's own abort is handed back as it came.

One race is left: a host rolled back between the probe and the send refuses
the command with its `400`, as above. Nothing is half-delivered: the caller
gets that `400` as an `ExecutionHostError`, and can send the text again
without the file.

## New kinds without breaking old readers

Readers have always ignored unknown _fields_; an unknown _kind_ used to fail the
whole envelope. `decodeExecutionEventEnvelope` now reports an event, delta, or
item kind it does not know as `unknown-kind` **with** `skipped`: where the
envelope sat in the stream.

```json
{
  "ok": false,
  "reason": "unknown-kind",
  "skipped": {
    "sessionId": "accent_8f2c",
    "seq": 42,
    "path": "event.delta.item.kind",
    "kind": "image"
  }
}
```

A stream reader steps over it: it applies nothing, moves its cursor to `seq`,
and reads on, without mistaking the frame for a gap. That is what lets a host
add a kind without breaking the readers that predate it.

- **Only well-formed envelopes are skippable.** A newer item still carries the
  fields every item shares (`id`, `state`, timestamps, `providerMeta`); without
  them it is `invalid-payload`. A later patch for an item you skipped names an
  id you do not hold: skip it too.
- **Commands are not.** A host refuses a command kind it does not know, since a
  silently dropped command is worse than a refused one. A client checks a
  capability before sending a newer command.
- **Every new kind comes with a capability id** on `/health`, so a client knows
  it can arrive. Readers older than 0.15 still reject unknown kinds, so until
  they are gone a host sends a new kind only to a subscriber that asked for it,
  the way increments wait for `?deltas=append`.

## The events

An event envelope carries one event; a `delta` carries one change to the
session's record.

| Event                | Carries                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `delta`              | one of the deltas below                                                                                        |
| `status`             | the session's status: `idle`, `running`, `answered`, `completed` or `failed`                                   |
| `attention`          | what the session needs: `none`, `needs-input`, `needs-approval`, `finished` or `failed`                        |
| `continuation-token` | the provider's token for resuming the conversation                                                             |
| `context-window`     | how full the context window is, or why that is unknown                                                         |
| `activity`           | what the agent is doing now: `streaming`, `thinking`, `compacting`, `waiting-approval`, `tool:<name>`, or null |
| `heartbeat`          | nothing; the host is there                                                                                     |

| Delta                     | Carries                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.patch`           | `status`, `attention`, `activity`, `contextWindow`, `continuationToken`, `pullRequests`, `roomId`, `model`, `effort`, `runningTasks`, `updatedAt` — whichever changed |
| `conversation.item.add`   | a new item, with `agentRunId` and `taskId` when a subagent or a task produced it                                                                                      |
| `conversation.item.patch` | an item's changed fields, or `textAppend`                                                                                                                             |
| `turn.add`                | a new turn, with its `origin`                                                                                                                                         |
| `turn.patch`              | a turn's `endedAt`, `status`, `summary` or, once it ends, its `usage` ([what each turn cost](#what-each-turn-cost))                                                   |
| `turn.fileChanges.add`    | the files a turn changed                                                                                                                                              |
| `evidence`                | one fact of the harness's record — `turnId` and `evidence`                                                                                                            |

Commands: `send-message`, `approve`, `deny`, `steer`, `interrupt`,
`cancel-queued`, `stop-task` and `stop`.

## Resident sessions: answered, settled, and the agent's own work

On a host advertising `sessions.resident.v1` (protocol 0.19, MAR-3679) a
session keeps one provider process for its whole life, so the agent's work can
outlive its answer: a test run it backgrounded, a subagent it sent off.

- **`answered`** sits between `running` and `completed`. The agent has
  answered, but tasks it started still run. `session.patch` carries
  `runningTasks`, how many; the host sends it whenever the count changes, 0
  included. A session's snapshot carries it too (0 when the host does not
  say).
- **A turn has an `origin`.** `user` — a person's message opened it. `harness`
  — the provider opened it by itself, as Claude Code does when a background
  task finishes and it reports back. It is fixed when the turn is added. A
  host sends it on every turn. A turn without one comes from a host that
  predates 0.19, where a person's message opened every turn, so it reads as
  `user`: agents-daemon on 0.17 sends none, and its turns read. An origin this
  build does not know is refused, never read as `user` (MAR-3823).
- **Settled** is `completed` or `failed`, with `runningTasks` at 0 and nothing
  queued. Attention `finished` comes only then: an answer with work still
  running is not the end of it, and neither is one with a message waiting
  behind it.
- **`stop-task`** (`{ kind: "stop-task", taskId }`, `commands.stopTask.v1`)
  stops one task, by the `taskId` its evidence named, and leaves the session
  and its turn running.
- **A task's output** (`tasks.output.v1`) is readable by the same `taskId`:
  see [a task's output](#a-tasks-output).

### Evidence

On a host advertising `evidence.v1`, an `evidence` delta carries one fact of
the harness's record of the session:

```json
{
  "kind": "evidence",
  "turnId": "turn-3",
  "evidence": {
    "kind": "task.changed",
    "taskId": "task-b7x2",
    "at": "2026-10-03T21:40:00.000Z",
    "patch": { "status": "completed", "endedSummary": "212 tests passed" }
  }
}
```

`evidence` is Convergence's `HarnessEvidence`, unchanged and under its own
names (`marckraw/convergence`, `harness-evidence.types.ts`; MAR-2869), so
Convergence applies a remote session's evidence as it applies its own:
`HarnessEvidenceService.apply(sessionId, delta.turnId, delta.evidence)`.
`turnId` is null for a fact that belongs to no turn, such as a process ending
between turns. The members:

- **Agent runs** — `agent.started`, `agent.identified`, `agent.changed`,
  `agent.ended`, keyed by `spawnedByItemId`, the item that spawned the run; and
  `process.ended`, which settles every run and task still open.
- **Tasks** — `task.changed`: one patch per change, start, progress and end
  alike, carrying `status`, `description`, `endedSummary` and the rest of what
  changed.
- **The harness** — `harness.hook`, `harness.retry`, `harness.compaction`,
  `harness.denial`, `harness.rateLimit`, `harness.init`, `harness.mcpStatus`;
  and `harness.unknown`, an event family the model keeps without modelling.
- **Turn accounting** — `turn.accounting`: the result subtype, usage, cost,
  permission denials and subagent stats of the turn named by `turnId`.

An item a subagent or a task produced says so: `agentRunId` names the run (its
`agent.started` id, or the id `agent.identified` renamed it to), `taskId` the
task. Both are absent for the main agent's own items, and a host patches either
in when it learns it after the item was added.

- **Strict about the model.** Every field `HarnessEvidence` names is checked,
  optional ones included, because a fact applied with a field dropped is a
  projection wrong without saying so: one present with the wrong shape is
  `invalid-payload`. The `unknown`-typed fields (`usage`, `payload`, …) are
  required keys whose value is the harness's own; send null for none. Fields
  the model does not name are ignored.
- **A newer fact is skipped.** An evidence kind this build does not know is
  `unknown-kind`, at `event.delta.evidence.kind`, and a follower steps over it.

## Host identity, devices, and start requirements

On a host advertising `host.profile.v1`, authenticated `GET /v0/host` returns
an `ExecutionHostProfile` directly (no envelope). `decodeExecutionHostProfile`
in the package root reads it. The shared client's `host()` fetches and decodes
it with the bearer token and the health timeout, and returns
`{ profile, warnings }`.

The profile names the host (`id`, `label`), its `platform` (`os`, `arch`,
`osVersion`), probed `traits` and `toolchains`, and when those facts were
checked (`checkedAt`). OS, architecture and trait ids are open strings. A host
with no device tools reports empty traits and toolchains and may omit
`devices`; the reader never infers tools from the OS. A toolchain has an `id`,
`version`, and optional `build`.

The profile carries no `protocolVersion`, unlike the provider list. The
version is negotiated once, on `/health`, whose descriptor already gates the
endpoint, and the profile grows by capability ids such as the device ones
below. A `protocolVersion` a host sends anyway is an unknown field, ignored.

Device capabilities advertise probed inventories:

- `devices.iosSimulator.v1`: `devices.iosSimulator` has `runtimes` (each an
  `id`, `name`, `version`), `deviceTypes` (ids), and `slots`.
- `devices.androidEmulator.v1`: `devices.androidEmulator` has `systemImages`
  (each an `id`, `apiLevel`, optional `apiMinor`, optional `codename`, `abi`),
  `avds` (names), and `slots`.

A system image's `id` is its SDK package path, e.g.
`system-images;android-36.1;google_apis;arm64-v8a`, and it is the exact name.
The Android SDK repository's `<api-level>` is a string (`36`, `36.1`, `37.0`,
`36x`), which a host splits into integers and never sends as a float.
`apiLevel` is the positive integer major level, and `apiMinor` the minor level
when the repository names one: `36.1` is `apiLevel: 36, apiMinor: 1`, `37.0`
is `37` and `0`, and `36` has no `apiMinor`. A float would read `37.0` as
`37` and `36.10` as `36.1`. A 0.20.0 reader, which requires an integer
`apiLevel`, still reads such a profile and ignores the two new fields.

- **A preview** carries the level it builds on and its `codename` (`CANARY`,
  `CinnamonBun`). An image with a `codename` is not a release of its
  `apiLevel`. The repository calls four images `37.1`: the stable release and
  three previews, which `codename` and `id` tell apart.
- **An extension image** (`android-36-ext19`, `36x` in the repository)
  reports the level it extends, `apiLevel: 36` with no `apiMinor`. Its
  extension stays in the `id`.

Each `slots` contains `inUse` and `max`. `inUse` is a non-negative safe
integer; `max` is one too, or null when no limit is reported. These are a snapshot, not a
reservation. Absent inventories are unknown, not fabricated empty inventories.

**One bad entry costs only itself.** The host's identity and platform (`id`,
`label`, `platform.os`, `platform.arch`, `platform.osVersion`, `checkedAt`),
and the `traits` and `toolchains` arrays themselves, are strict: one unreadable
is `invalid-payload`, with the field at the result's `path`, and `host()`
throws `malformed` naming it. The inventory degrades: an unreadable trait,
toolchain, runtime, device type, system image or AVD is dropped, and so is a
device family whose lists or `slots` cannot be read, or a `devices` that is
not an object. Each drop is a `dropped-invalid-field` warning at its path
(`toolchains.0`, `devices.iosSimulator`). `host()` returns the warnings beside
the profile, and the client's `onWarnings` hears them as
`{ operation: "host", sessionId: null, warnings }`. A drop can only
under-claim, so a caller treats an absence the warnings explain as unknown,
not as none: a Mac whose Xcode entry was unreadable may well have Xcode.

The reader is bounded, so a hostile body costs little. Each string is 1 to
256 characters (`osVersion` may be empty). A list is read to its 1024th
entry, and the rest are named once as `dropped-excess-entries` at the list's
path (`traits`). At most 64 dropped entries are named; past that, later
entries go unnamed. A dropped `devices` or device family, and a cut list,
are always named, so a lost family never hides behind the cap. There are at
most eight such warnings, and two more for the inventory below. When 64 entries have been named, treat every absent
entry as unknown.

**Authenticated only.** `/health` advertises the capability ids, never the
profile or device inventory. `health()` and `handshake()` keep their existing
requests; callers fetch a profile explicitly with `host()`. An older host's
404 is `ExecutionHostError` of kind `not-found`, never an empty profile.

**A start says what it needs.** `ExecutionStartRequest.requires?: string[]`
names traits at the top level, for example `requires: ["ios.simulator"]`.
Absent or empty requires none. Present requirements must be an array of
non-empty strings; an invalid one is `invalid-payload`, never dropped.
Unknown trait ids remain intact for the host to decide.

**Only a host that says so enforces it.** A host predating `requires` drops
it, as it drops any unknown field, and starts the session anyway. So
enforcement has its own capability id, `start.requires.v1`, apart from
`host.profile.v1`: serving a profile is not checking a start. A host
advertising it does three things:

- It checks every required trait against its profile before preparing a
  workspace or starting a provider.
- It refuses a missing trait with a `400` whose body is an
  `ExecutionStartRequirementsRefusal`:

  ```json
  {
    "error": "Missing required host traits: ios.simulator",
    "code": "requirements-unmet",
    "missingTraits": ["ios.simulator"]
  }
  ```

  `code` is what a client branches on; `error` is for a person. A client
  honours the code only on a `400`.

- It echoes `requires` (`ExecutionStartRequirementsEcho`). On its `201`,
  beside `sessionId`, it echoes the traits it checked for this start. On its
  `409` for a session it already has, it echoes the traits that session was
  checked against: `[]` when it was started without any. So enforcement is
  not taken on `/health`'s word: a process that dropped `requires` behind a
  `/health` listing the id, or a rollback between the probe and the start,
  answers without the echo. `confirmsExecutionStartRequirements` reads
  it. The echo should hold trait ids only; an entry that is
  not one is ignored, not held against the host.

The host is authoritative: a cached profile may be stale.

The shared client makes this mechanical. `start()` with a non-empty
`requires` first reads `/health`, within the health timeout or the caller's
`timeoutMs` when shorter. A probe that fails is that request's
`ExecutionHostError`, with `operation: "health"`, and nothing is sent. Every
other outcome is an `ExecutionStartRequirementsError`, whose `code` says
which:

- `requirements-unenforced`: the host does not advertise `start.requires.v1`,
  or its descriptor is unreadable. The start is never sent.
- `requirements-unmet`: the host's coded `400`. `missingTraits` keeps only
  traits the start required (null when the host named none of them), and
  `reason` is the host's `error`, or the decoder's own sentence, scrubbed and
  cut.
- `requirements-unconfirmed`: an answer that does not echo every required
  trait. `sessionId` names the session, and `sessionDeleted` says what
  became of it:
  - After a `201`, this request created the session, so the client makes a
    best-effort delete before throwing. Nothing older is lost, and an
    unfollowed session no longer holds a host's place while its turn runs.
    `sessionDeleted` is `true` when the delete worked (or the host no longer
    had the session), and `false` when it failed and the session may still
    run. The delete runs outside the caller's signal, since cleanup is not
    the caller's to cancel. It does take the start's request timeout (the
    caller's `timeoutMs`, else the client's `requestTimeoutMs`, 60 s by
    default), so against a host that stops answering it can add up to that
    much to a failed `start()`. `status` is the status the host gave (`201`,
    or any other success).
  - After a `409`, the session is older than this request, so the client
    leaves it alone (`sessionDeleted: null`). A retry therefore never adopts
    an unconfirmed session as `exists`.

This error is not an `ExecutionHostError`, so a caller converting errors
checks for both. Any other refusal stays an `ExecutionHostError`. A
`requires` that is not an array of non-empty strings is a `TypeError`, thrown
before anything is sent. A start without `requires` is unchanged: one
request, no probe, the same bytes. `hostEnforcesStartRequirements(health)`
asks the question ahead of time, of a `health()` result or a handshake's
`.health`. Device allocation and probing are the host implementation's work,
outside this package.

## A session's file reach

A host advertising `start.fileReach.v1` holds a session's files to a
**reach** the start carries (MAR-4352): which of the session's places its
provider, and everything that provider starts, may read or write. On a Linux
host it is enforced by the kernel (Landlock), not asked for in a prompt.

**What the host can do** is `fileReach` in authenticated `GET /v0/host`
(`ExecutionHostFileReach`, read by `decodeExecutionHostProfile`):

```json
{
  "fence": "landlock",
  "abi": 6,
  "places": ["worktree", "tmp", "clone", "home", "attachments"],
  "ceiling": {
    "worktree": "write",
    "tmp": "write",
    "clone": "read",
    "home": "write",
    "attachments": "read"
  },
  "floor": ["home", "tmp"]
}
```

- `fence` is `landlock` where the host fences sessions, and `none` where it
  can't (a Mac, a kernel below ABI 4, a helper that failed its boot
  self-test), with a `reason` for a person. A host with `none` refuses every
  start carrying a reach. Anything else is a fence this reader does not know.
  A `landlock` fence names an `abi` of 4 or newer
  (`EXECUTION_FILE_REACH_MIN_LANDLOCK_ABI`); one that names none, or an
  older one, is dropped as unreadable and the host reads as one without a
  fence.
- `places` are the names a reach may use here. `ceiling` is the most each
  may be granted; a place left out is never granted.
- `floor` is what every fenced session here writes whatever its reach says:
  its own `home` and `tmp`, which its provider can't run without and which
  hold nothing of anyone else's. The host also adds what every fenced process
  reads (its toolchain), which no reach names or removes.
- An unreadable place, ceiling or floor entry is dropped and named. A
  `fileReach` whose `fence`, `abi` or lists don't read is dropped whole,
  named at `fileReach`, and the host reads as one without a fence.

**A start carries a reach** at the top level, as `fileReach`
(`ExecutionFileReach`), at most 32 entries:

```json
{
  "fileReach": {
    "entries": [
      { "path": "{worktree}", "access": "read" },
      { "path": "{worktree}/apps/server/src/**", "access": "write" },
      { "path": "{tmp}", "access": "write" }
    ]
  }
}
```

A path is a place, then optional segments below it: letters, digits and
`. _ - @ +`, never `.` or `..`. A trailing `/**` says "and everything in it"
and means the same as the path without it: `{worktree}/**` is `{worktree}`.
An empty segment (`{worktree}/`, `{worktree}//**`) is refused. No other
wildcard exists, and no
path is absolute: the host maps each place to the session's own folder, and
no real path travels. `read` also lists and runs; `write` also creates,
changes, renames and removes. Rights add up. `parseExecutionFileReachPath`
reads one path. A reach that isn't `{ entries }` of `{ path, access }` with
paths of 1 to 256 characters is `invalid-payload`, never dropped.

**A reach only narrows.** The host's own choice for a session (an
Environment that fences it, or none) is the most it can get: an entry past
it is refused, never granted, and a session its host fences is fenced
whether or not the wire says so. Without `fileReach`, a session is what the
host would make it, as before.

**The host refuses** a reach it can't hold with a `400`, before anything is
prepared, whose body is an `ExecutionFileReachRefusal`:

```json
{
  "error": "This session's file reach can't be held: \"{clone}\" asks to write; this host allows {clone} read only.",
  "code": "file-reach-refused",
  "problems": [{ "problem": "past-ceiling", "entry": 1 }]
}
```

`entry` is the index in `fileReach.entries`, or null for the whole reach.
The problems are:

| `problem`       | The entry                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `unknown-place` | names no place the host knows, or no place                                                                                              |
| `escapes-place` | is absolute, has `.` or `..` or an empty segment, a character a segment can't hold, or a symlink: it isn't a plain path below its place |
| `past-ceiling`  | asks for more than the host allows its place                                                                                            |
| `path-missing`  | isn't there when the session starts: refused, never skipped                                                                             |
| `cannot-fence`  | (`entry: null`) this host, or the session's provider or folder, can't be fenced                                                         |

`executionFileReachProblems(reach, hostFileReach)` says what an
advertisement can tell before sending: everything but `path-missing`.
`decodeExecutionFileReachRefusal` reads the body, keeping the problems it
knows.

**The host echoes** what it holds the session to (`ExecutionFileReachEcho`):
on its `201`, `fileReach: { entries, abi }`, the entries as they were asked;
on its `409`, the same for the session it already has, or `fileReach: null`
when that session is held to no reach of the wire's.
`confirmsExecutionFileReach` reads it: the same entries, path for path and
access for access, and an ABI of 4 or newer, or it confirms nothing.

The shared client mirrors `requires`. `start()` with a `fileReach` reads
`/health` first (once, with `requires` or files), and every outcome but a
failed probe is an `ExecutionStartFileReachError`, whose `code` says which:

- `file-reach-unenforced`: the host does not advertise `start.fileReach.v1`,
  or its descriptor is unreadable. Nothing is sent: a host predating
  `fileReach` would drop it and start the session unfenced.
- `file-reach-refused`: the host's coded `400`. `problems` keeps only those
  about this reach (null when none were), and `reason` is the host's
  `error`, scrubbed and cut. A start that also carries a file keeps the code
  and `problems` but not the host's words, which may quote the file.
- `file-reach-unconfirmed`: a `201` or `409` that does not echo exactly this
  reach. After a `201` (or any success) the client deletes the session it
  asked for, as for `requires`. So it does when the answer can't be read,
  names no session, or names another: that request still made the session it
  asked for, and nothing confirms its fence. After a `409` it leaves the
  older session alone (`sessionDeleted: null`).

A confirmed start returns the echo as `fileReach` on its `started` or
`exists` result. A `fileReach` of the wrong shape is a `TypeError`, unsent.
`hostEnforcesFileReach(health)` asks the question ahead of time. A start
without `fileReach` is unchanged: one request, no probe.

## Where a start in a checkout works, and settling

A start that names a `workingDirectory` in a person's own git checkout, and
no `workspace` to clone, can say where it works (MAR-5673), on a host
advertising `start.worksIn.v1`, in `config.worksIn` (`EXECUTION_WORKS_IN`):

- `auto`, the default and the same as leaving it out: the checkout when no
  session is working in it, else a worktree of its own from the checkout's
  HEAD.
- `checkout`: the checkout, only while nobody else is working in it. A host
  never puts two sessions to work in one checkout: while another works there
  it refuses the start with a 409 coded `checkout-taken`, naming who
  (`ExecutionCheckoutTakenRefusal`, `workingThere`), and starts nothing. It
  judges and claims the checkout at once, so of two such starts at once one
  is refused. The same start with `auto` or `worktree` gets a worktree.
- `worktree`: a worktree of its own, always.

A session **holds** its checkout from its start until it is deleted or fully
quiescent: no turn running, nothing queued for it (the host's queue or its
provider's), no task of its running, and no turn of the provider's own still
possible after one ended. Never two sessions in one checkout: the host takes
the hold once, when the session starts or begins work again in a checkout it
let go of (refused `checkout-taken` while another holds it), and drops it
once, when the session is quiescent. A session that finished, failed or
stopped leaves the checkout to the next start; settling one changes nothing
of it. Its snapshot and the list say `settled: true` while it is settled, in
the host's own word: a new turn ends that, whatever the person's own mark of
it says.

The host's 201 says where it works, as `worksIn`
(`ExecutionWorksInEcho`): `place` (`checkout` or `worktree`), the checkout's
top as `checkoutRoot`, and `workingThere`, the ids of the sessions working in
it as it started (at most 32): with a worktree `auto` chose, those that made
it take one. In the checkout, there are none. A host says
nothing for a start that isn't in a checkout.

```json
{
  "sessionId": "session-1",
  "worksIn": {
    "place": "worktree",
    "checkoutRoot": "/Users/person/code/shop",
    "workingThere": ["session-0"]
  }
}
```

Where each project session works stays on its workspace echo, in snapshots
and lists alike: `workspace.place` is `checkout` or `worktree` on such a host,
and absent from every other (a place this build doesn't know is left out).

A value outside the three is refused as `invalid-payload`, never dropped. A
host without the capability drops the field and decides by itself, so the
client sends `checkout` or `worktree` only after `/health` advertises it and
otherwise refuses the start unsent, with an `ExecutionStartWorksInError`
coded `works-in-unsupported` (`hostTakesWorksIn`). `auto` goes to any host,
unprobed. An echo the client can't read is left out of the result and named
in `warnings` (`worksIn`): the session runs either way.

**Settling.** A person's settle reaches the host as a patch,
`{ "settled": true }`, and taking it back as `{ "settled": false }`, on a host
advertising `sessions.settled.v1`. It is the person's word, kept and echoed:
it never frees a checkout a session still works in (0.41: before it, a host
let go of a settled session's running turn), and the session still takes
messages. The answer echoes `settled`. It is idempotent: settling a settled
session, or taking back a settle that isn't there, changes nothing and
answers the same, and a take-back is never refused for the checkout. (A
host from 0.40 may refuse one with a 409 coded `checkout-taken`; the code
stays readable.) A host
without the capability refuses the field as an unknown one, so the client
refuses the patch unsent there, with an `ExecutionSessionPatchError` coded
`unsupported-on-host` (`hostTakesSettled`).

## A session's pull requests

A host advertising `sessions.pullRequests.v1` reports the pull requests each
session's agent acted on (MAR-5696), in any repository: what it ran
(`gh pr create`, `merge`, `edit`, `review`, `comment`, `checkout`, with
`--repo`), the GitHub MCP tools it called, PR URLs in what its tools gave
back, and its own branch being a PR's head. Each is one
`ExecutionPullRequestFact`:

```json
{
  "repository": "acme/app",
  "number": 412,
  "role": "opened",
  "source": "command",
  "itemId": "item-31",
  "at": "2026-11-24T10:00:00.000Z"
}
```

- `role` is what the session did: `opened`, `pushed` (to its head),
  `merged`, `edited`, `reviewed`, or only `mentioned`, which shows in the
  session's list and never on a row.
- `source` is how the host knows: `command`, `mcp-tool`, `output-url`, or
  `branch`.
- `itemId` is the conversation item it came from, and `agentRunId` the
  subagent that acted, when there were ones.

A snapshot and the list carry `pullRequests` whole, and a `session.patch`
carries it whole each time it changes, so a reader replaces what it held
with it. It holds one fact per pull request and role, the newest (the same
role again moves its fact up), newest first. Its bound is part of the
contract: every fact of the roles opened, pushed, merged, edited and
reviewed is kept; at most 100 `mentioned` facts are kept, newest first
(`EXECUTION_PULL_REQUEST_MENTIONS_MAX`). Mentions never raise a row and are
never primary, so no number of them can push out the pull request a session
opened. A pull request is its repository and number,
the repository without regard to case: `pullRequestKeyOf` is its one key.
The same number in another repository is another pull request. A host
without the capability leaves `pullRequests` out: unknown, never none.

A host advertising `sessions.pullRequests.state.v1` as well reads each pull
request from GitHub itself, with its own sign-in (the personal profile on a
Mac), and puts what it read on each of its facts as `state`, sending the list
again when it changes: `state` (`draft`, `open`, `merged` or `closed`),
`checks` (`passed`, `failed`, `running`), `reviewDecision` (`approved`,
`changes-requested` or `review-required`) and `mergeable` when GitHub knows
them, `title`, `url` and `checkedAt`.

**The primary.** `primaryPullRequestOf(facts)` is the one rule for a
session's primary pull request, which its chip and after-chains follow: the
newest it opened; else the newest it pushed to; else the newest still open
(open or a draft) of those it edited or reviewed; else the newest it merged;
else none. Still open is known, never assumed: the pull request's state,
the one read last (`checkedAt`) of any of its facts, is open or a draft, and
the session did not merge it. One whose state nobody read is not still
open, so on a host that reads no state an edit or a review is never
primary, while a push still is. A mention is never primary. It is pure and
blind to order (newest is the latest `at`, then the higher number, then the
repository first in order, then the role first in
`EXECUTION_PULL_REQUEST_ROLES`), takes any shape with `repository`,
`number`, `role`, `at` and an optional `state` of `state` and `checkedAt`,
and hands back the fact it chose.

The reader (`decodeExecutionPullRequests`, which the snapshot, the list and
`session.patch` use) refuses a `pullRequests` that is no list, and drops a
fact it cannot read, as one of a role or source it doesn't know, naming it
in `warnings`; a state it cannot read is dropped from its fact the same way.
What it keeps holds to the rules above whatever the host sent, every fact of
one pull request carrying the state read last, chosen from every fact the
host sent, before an older one of the same role is dropped.

This replaces `prUrl` (on the snapshot and the list) and the start request's
`automation.autoCreatePr`, with its capability `automation.create-pr`, which
are gone (0.43): an older client's `automation` is read past as any unknown
field. On `session.patch` an older host's `prUrl` is still read (0.43.1,
MAR-5698), and only where the patch has no `pullRequests`: a list, even an
empty one, is the whole word and wins, and a `prUrl` beside it is dropped.
Without a list it's kept, deprecated, while it is a pull request's address on
github.com (a repository named `.` or `..` is none) or null, and dropped with
a warning otherwise, so a reader whose hosts don't send `pullRequests` yet
still has their one word on it. The decoder makes nothing of it: what it
means is the reader's.

## A session that drives the person's own Chrome

A start can ask for the person's own Chrome (MAR-5726), on a host advertising
`start.browser.chrome.v1`, with `config.browser: "chrome"`
(`EXECUTION_START_BROWSERS`). The session's Claude Code runs with Claude in
Chrome on (the CLI's `--chrome`), for its whole life and every resume. Its
tools reach the Chrome extension through Chrome's native-messaging host on the
same machine and as the same user, so only a host on a person's own machine
offers it, and only with its setting on.

```json
{ "config": { "sessionId": "session-1", "browser": "chrome", "…": "…" } }
```

- A value outside the list is refused as `invalid-payload`, never dropped.
- A host that knows `browser` never starts without it. One that doesn't
  offer Chrome refuses the start with a 400 coded
  `browser-unavailable-on-host`, whether it advertises the capability or not:
  its setting may turn off between a client's `/health` and its start.
- Only a legacy host, predating the field, ignores it and starts the session
  without Chrome. So the client refuses such a start itself, unsent, with an
  `ExecutionStartBrowserError` coded `browser-unsupported`, when `/health`
  doesn't advertise the capability (`hostTakesChrome`). A start without
  `browser` is unchanged: one request, no probe.
- A port has no `/health`, so the port client first asks the host's
  `providers()`. It sends a browser start only for a provider whose entry
  has a `chrome` that reads whole (`readExecutionProviderChrome`). A host
  whose providers have none, can't be read or aren't a list gets
  `browser-unsupported`; one where another provider has one gets
  `browser-unsupported-provider`. Both are unsent. A cancel while it asks is
  the caller's own abort reason, and a port that closes meanwhile is the
  port's `network` error.
- A host that knows `browser` refuses with a 400 and a code
  (`EXECUTION_START_BROWSER_REFUSAL_CODES`), and starts nothing:
  `browser-unavailable-on-host` (it doesn't offer Chrome),
  `browser-unsupported-provider` (only Claude Code drives Chrome), or
  `browser-unsupported-with-skills` (the start also picks skills, and a
  picked session's Claude Code would point Chrome at a helper in a config
  folder that goes with the session). The client throws the same error with
  that code and status 400, in its own words.
- It is fixed at the first start: a 409 / exists neither changes nor
  confirms it.

The same host puts `chrome` on each provider that can drive it in
`GET /v0/providers` (`ExecutionProviderChrome`), every one of them, looked at as it answers:
`nativeHost`, whether Chrome's native-messaging host for Claude Code is
installed (the `com.anthropic.claude_code_browser_extension` manifest in
Chrome's `NativeMessagingHosts`, and the helper it names), and `extension`,
whether the Claude extension is in one of Chrome's profiles. Claude Code
installs the native host itself the first time it runs with Chrome on, after
which Chrome has to reconnect the extension. Absent is unknown; one this build
can't read is left out and named in `warnings`.

## Who started a session

On a person's own machine a session the host runs may start sessions in the
person's other projects, and read, message and stop them, through tools the
host gives it (MAR-5848). A host advertising `sessions.startedBy.v1` says on
each session one of its sessions started who did:
`startedBy: { kind: "session", sessionId }` (`ExecutionSessionStarter`), on
the snapshot and in the list, so a client can show "started by" that session.

- The host writes it from its own record of the session that asked. No start
  request sets it, and a host reads none off the wire.
- Absent, on a host advertising it: nobody's session started it. On a host
  without it, absent says nothing either way (`hostSaysStartedBy`).
- A `startedBy` this build can't read (another `kind`, say) is left out and
  named in `warnings`, as any field is; the session is read as ever.

## A host's MCP servers and skills

Authenticated `GET /v0/host` lists what the host has for a session to use
as `inventory` (`ExecutionHostInventory`, MAR-4363), read by
`decodeExecutionHostProfile` and so by the client's `host()`:

```json
{
  "mcpServers": [{ "name": "linear" }, { "name": "slack", "label": "Slack" }],
  "skills": [
    { "name": "code-review", "providers": ["claude", "codex"] },
    { "name": "design-pattern-fit", "providers": ["claude"] }
  ]
}
```

- An MCP server has the `name` it is configured under, and a `label` for a
  person where the host has one.
- A skill has its `name` and the `providers` whose sessions on this host get
  it, never empty: a host's Codex skills differ from its Claude Code ones.
  `EXECUTION_HOST_SKILL_PROVIDERS` lists the providers this reader knows. One
  it doesn't know is skipped, and a skill left for none it knows is left out,
  unnamed: it isn't unreadable, only for a newer reader.

**A listing, not an application.** Every session on the host gets its whole
set; a start can't pick from it yet.

**Absent is empty.** A host predating the inventory sends none, and the
profile reads without one: it lists nothing, so a caller treats it as no
servers and no skills. No capability id gates it.

**One bad entry costs only itself**, as for devices. An unreadable server or
skill (a name of 1 to 256 characters, a label or provider of the same, at
most 16 providers) is dropped and named (`inventory.skills.0`). Either list
that isn't an array, or is missing, reads as empty, named at its path
(`inventory.mcpServers`), and an `inventory` that isn't an object is dropped
whole, named at `inventory`. A list is read to its 1024th entry. Each drop
under-claims, so a caller treats a name the warnings explain as unknown, not
as missing.

## MCP connections: signing in to a host's MCP servers

On a host that runs as one person on their own machine (agents-daemon's
`personal` profile), the MCP servers its Claude Code and Codex use are that
person's, and so are their sign-ins. `mcp.connections.v1` (MAR-5668) lets a
client show them and sign in to them, so nobody has to open a terminal for
`/mcp`. The tokens stay where the provider keeps them: nothing passes through
the client but a URL to open.

Six calls on `ExecutionHostApi`, each for one provider, `claude` or `codex`
(`EXECUTION_MCP_PROVIDERS`):

| Call                                             | Route                                             | Answer                                       |
| ------------------------------------------------ | ------------------------------------------------- | -------------------------------------------- |
| `mcpServers(provider)`                           | `GET /v0/mcp/:provider/servers`                   | `{ servers, warnings }`                      |
| `mcpSignIn(provider, server)`                    | `POST /v0/mcp/:provider/sign-in` `{ server }`     | `{ signInUrl, callbackExpected, expiresAt }` |
| `mcpSignInState(provider, server)`               | `GET /v0/mcp/:provider/sign-in?server=`           | `{ state, reason? }`                         |
| `mcpFinishSignIn(provider, server, callbackUrl)` | `POST …/sign-in/finish` `{ server, callbackUrl }` | `{ state, reason? }`                         |
| `mcpCancelSignIn(provider, server)`              | `POST …/sign-in/cancel` `{ server }`              | `{ state, reason? }`                         |
| `mcpSignOut(provider, server)`                   | `POST …/sign-out` `{ server }`                    | 204                                          |

**A server** has its `name` (what a call names), a `source` (`user`,
`project`, `plugin` or `claude.ai`), the provider's `transport` word, a
`state` (`connected`, `needs-sign-in`, `failed`, or `connecting` when it was
still connecting as the host stopped waiting), a `reason` for a person where
the host has one, and a remote server's `urlHost` — its host name, never its
path or query. A server that can't be read, or a second by the same name, is
dropped and named in `warnings`; an unreadable `reason` or `urlHost` is
dropped alone. A claude.ai connector is listed but managed on claude.ai: it
offers no sign-in here.

**Signing in.** `mcpSignIn` answers the provider's page to open in the
owner's browser. Claude Code listens for the browser's return on the host's
own loopback (`callbackExpected: true`) and keeps the token itself, so the
client opens the page and watches `mcpSignInState`: `pending`, then
`connected`, `failed` (expiry included, at `expiresAt`) or `cancelled`.
Asking again while one is pending answers the same sign-in. When the browser
cannot reach the host's loopback, `mcpFinishSignIn` hands the host the URL
the page sent it to. `mcpCancelSignIn` answers the state after it: `connected`
if the browser won. `mcpSignOut` makes the server need a sign-in again and
forgets its last one; signing out of a server not signed in is no error.

**Secrets.** `signInUrl` and `callbackUrl` are secrets: one finishes the
sign-in as its owner, the other carries the authorization code. Open the one
and pass the other; never log, record or store either. A server travels in
a body or the query and a callback URL in a body only, never a path, and no
error the client throws quotes either: its reasons are its own words, never
the host's. Over a port too: an MCP call's error is made there exactly as the
HTTP client makes it — its code held to its status, its operation, provider
and server what the caller asked — and a host's `TypeError`, failure or
`ExecutionHostError` arrives with its class and kind but none of its words.
Both carriers check what a call names before sending anything. A sign-in URL
is `https:` or `http:` and nothing else, so a client can open it as it is.

**Refusals** are an `ExecutionMcpError` (`/client`) with a `code`, honoured
only with its status (`EXECUTION_MCP_REFUSAL_STATUSES`):

- `unavailable-on-host` (403): the host manages no MCP connections, as a
  host shared by several people does not. It doesn't advertise
  `mcp.connections.v1`.
- `unsupported`: a 404 with no code, from a host predating the routes.
- `unknown-server` (404), `no-sign-in` (404: none to report, finish or
  cancel), `not-offered` (409: the server needs no sign-in or is managed
  elsewhere), `provider-unavailable` (503: the CLI is missing, would not
  start, or did not answer), `rejected` (400 or anything else; `status` says
  which), and `malformed` for a 2xx the client can't read.

A provider or server name the protocol refuses, or a callback URL that is
not `http:` or `https:`, is a `TypeError` before anything is sent, on every
carrier. No call reads `/health` first: gate on
`hostManagesMcpConnections(health)`.

**In a session.** When a session's agent reports that a server needs a
sign-in, the host sends `{ kind: "mcp.needs-sign-in", provider, server }`
once each time the server comes to need one: a client offers the sign-in
there. A reader that predates it skips it; one that meets a provider it
doesn't know skips it too, at `event.provider`.

## One-shots: one answer, no tools

On a host advertising `oneshot.v1`, authenticated `POST /v0/oneshot` answers
one prompt with one of the host's providers. The body is agents-daemon's route
as it already is plus one required field —
`{ contract: "oneshot.v1", providerId, model, effort?, prompt, timeoutMs? }`,
read and written by `encodeExecutionOneShotRequest` and
`decodeExecutionOneShotRequest` — and the answer is `{ text }`
(`decodeExecutionOneShotResponse`).

**What a host promises under `oneshot.v1`.** One answer to one prompt, and
nothing else: no tools, no workspace, no session, and no memory of it
afterwards. The prompt is data the caller may not trust; the host runs it as a
prompt and as nothing more. A host that serves the route without making this
promise does not advertise the id, and the client will not send it a prompt.

**The promise is made per request, by `contract`.** A host that accepts a
request carrying `contract: "oneshot.v1"` keeps the promise for that call. A
request without the field is not a `oneshot.v1` request, whatever the host
does with it. The field exists because `/health` is read a moment before the
request is sent, and a host can change in that moment: one rolled back to a
release that predates `oneshot.v1` would run the prompt as that release does,
with tools on, in its data directory, and nothing afterwards could undo it.
Released agents-daemons validate the body strictly and answer `400` to a field
they do not know, so they refuse the request instead, whatever their `/health`
said. A `oneshot.v1` host may go on taking requests without the field for the
callers that already send them; those calls are not under the promise.

What `contract` does not protect against: a host that ignores fields it does
not know instead of refusing them, and a host that advertises `oneshot.v1`
falsely. Either would take the request and run the prompt as it pleases, and
the answer carries no proof of who wrote it or how.

**Caps.** The prompt is not blank and at most 65,536 characters
(`EXECUTION_ONESHOT_PROMPT_MAX_LENGTH`); the answer's `text` is at most 65,536
characters (`EXECUTION_ONESHOT_TEXT_MAX_LENGTH`) and may be empty. Characters
are UTF-16 code units, JavaScript's `length`. Provider, model and effort are
ids of 1 to 256 characters, not blank. `timeoutMs` is how long the provider
may take, a whole number of milliseconds from 1 to 120,000
(`EXECUTION_ONESHOT_TIMEOUT_MAX_MS`); absent, the host's default is 45 s. The
request reader is strict: a field it does not know is refused, not dropped, so
a one-shot never silently answers a different question than it was asked.

**Refusals** are a status and a body `{ error, code }`
(`decodeExecutionOneShotRefusal`):

| Status | `code`                 | Meaning                                                                              |
| ------ | ---------------------- | ------------------------------------------------------------------------------------ |
| 404    | `provider-unknown`     | The host has no provider by that id. Always sent with its `code`.                    |
| 503    | `provider-unavailable` | The provider is not installed, not signed in, or answers no one-shot.                |
| 429    | `busy`                 | The host is answering as many one-shots as it will.                                  |
| 504    | `timed-out`            | The provider did not answer within `timeoutMs`.                                      |
| 502    | `failed`               | The provider failed to answer.                                                       |
| 400    | `rejected`             | The host will not take the body: a field it does not know, or a value out of bounds. |

A host's `error` is for its own logs. It never echoes the prompt or the
answer, and the client does not repeat it either way.

**The client.** `oneShot({ provider, model, effort?, prompt, timeoutMs?, signal? })`
resolves `{ text }`:

- A request the caps refuse throws a `TypeError` before anything is sent, and
  so does an option it does not take (`tools`, `workspace`, …): a caller who
  thinks they asked for tools learns they did not.
- The body always carries `contract: "oneshot.v1"`.
- It reads `/health` first, within the health timeout. A host that does not
  advertise `oneshot.v1` exactly (`oneshot.v2` and `oneshot.v1 ` are other
  ids), or whose descriptor is unreadable, is refused there as `unsupported`,
  and the prompt is never sent. The caller's `signal` ends the probe too. A
  failed probe is the probe's `ExecutionHostError`, operation `health`.
- Every refusal after that is an `ExecutionOneShotError` with a `code`: the
  host's code where it gave a known one, else its status as in the table
  above. A `404` with no code is `unsupported`: no route, from a host without
  one or a proxy in front of it. agents-daemon's `422` is read as
  `provider-unavailable`, any other 5xx as `failed`, and any other refusal (a
  400 — a released daemon refusing `contract` among them — or a 401 or 403
  whatever its body says) as `rejected`. `timed-out` is also the client's own deadline:
  `timeoutMs` (or 45 s) plus 10 s for the host to say so, with `status` null.
  A 2xx that is not an answer, or is over the cap, is `malformed`. The client
  reads at most 512 KiB of an answer's body and 64 KiB of a refusal's,
  however much more the host sends.
- The error's `sent` is false when the client refused before sending. Its
  message and `reason` are the client's own sentences, so neither the prompt,
  the answer, nor the token is ever in them.
- Only a host that cannot be reached at all is an `ExecutionHostError`, kind
  `network`, and it too is in the client's words — "the connection to the
  host failed" — with no `cause`: a `fetch` may quote the request it failed to
  send. A caller's abort is rethrown as it came.

Not part of `oneshot.v1`: streaming, tools, images, several turns, or any link
to a session.

## Questions with choices

On a host advertising `interactions.structured` (MAR-1637), an agent's
question can carry what a person may press, not only what they may type. An
`input-request` item has a `prompt`, the question as text, and beside it an
optional `request`, the same question in a structured form: `text`, `choice`,
`plan`, `form` or `url`. A `choice` is what Claude Code's `AskUserQuestion`
and Codex's `request_user_input` ask:

```json
{
  "id": "input-1",
  "kind": "input-request",
  "state": "streaming",
  "prompt": "Which target?",
  "request": {
    "kind": "choice",
    "questions": [
      {
        "id": "target",
        "question": "Which target?",
        "header": "Target",
        "options": [
          { "label": "Local", "description": "Run on this Mac." },
          { "label": "Remote" }
        ],
        "multiSelect": false
      }
    ]
  }
}
```

(`createdAt`, `updatedAt` and `providerMeta` are left out here.)

**What a host promises under `interactions.structured`.**

- It fills `request` when its provider asked in one of these forms, and
  leaves it out when the provider asked in plain text. `prompt` is always
  there, so a reader that ignores `request` can still answer by typing.
- `request` is fixed when the item is added. A patch never carries it, and a
  reader ignores one that does.
- A `choice` stays within the bounds below, in the provider's order. Past
  them, readers drop an option, or the whole request, so what the host sent
  is not what a client shows.
- It takes a `send-message` whose `options.interactionResponse` answers the
  request, and gives the answer to the provider: each question by its `id`,
  and each option by its `label`, as the request gave them.

**Bounds** (MAR-4002; `interactions.ts`). They leave headroom over what the
providers ask today. Claude Code's `AskUserQuestion` (Agent SDK 0.3.299,
`sdk-tools.d.ts`) takes 1 to 4 questions of 2 to 4 options. Codex's
`request_user_input` (`request_user_input_spec.rs`) takes 1 to 3 questions of
2 to 3 options. Both tell the model to keep a header to 12 characters, and
neither bounds any other text. Lengths are UTF-16 code units.

| Field                | Bound                 | Past it                                                                  |
| -------------------- | --------------------- | ------------------------------------------------------------------------ |
| `questions`          | 8 questions           | The whole request is dropped, and no question read.                      |
| a question's options | 16 options            | Later options dropped, and never read.                                   |
| a question's `id`    | 1 to 4,000 characters | The whole request is dropped.                                            |
| `question`           | 1 to 4,000            | The whole request is dropped.                                            |
| `header`             | 1 to 64               | The whole request is dropped.                                            |
| an option's `label`  | 1 to 256              | The option is dropped. A question left with no option drops the request. |
| `description`        | at most 2,000         | The description is dropped; the option stays.                            |
| `preview`            | at most 8,000         | The preview is dropped; the option stays.                                |

A question's `id` is as long as its text because `AskUserQuestion` gives a
question no id, and agents-daemon uses the question's text as one.

Required text past its bound is dropped, never cut. An answer names a
question by its `id` and an option by its `label`, so a cut one would answer
something the agent did not ask.

**Any question the host asked that cannot be shown means no request.** An
answer must answer every question, and a host fills a question the client
never showed with an empty answer, which the agent reads as the person's. So
a request that would lose a question, whether past the cap, unreadable, past
a bound or left with no option, is dropped whole, and a person answers its
`prompt` by typing. An option is different: a person picks from what is left.

**Readers.** `decodeExecutionEventEnvelope`,
`decodeExecutionConversationItem` and the client's snapshot read a `choice`
within these bounds.

- More than 8 questions, or a question that cannot be read, is past a
  bound, or has every option dropped, drops the request, with one
  `dropped-invalid-field` warning at `….request`. So does a request with no
  question.
- An option that cannot be read, or whose `label` is past its bound, is
  dropped with a `dropped-invalid-field` warning at its path
  (`event.delta.item.request.questions.1.options.2`). A `description` or
  `preview` past its bound is dropped the same way, and its option kept.
- Options past their cap are cut. The cut is named once, as
  `dropped-excess-entries` at the options' path.
- A request of another kind is dropped whole when it cannot be read, as is
  one of a kind this build does not know.
- The item and its `prompt` are always kept.

An item within bounds reads byte for byte as it did before.

**The answer** is a `send-message`. Its `text` is the answer as a person
would read it, and `options.interactionResponse` gives the labels picked
(more than one only where `multiSelect` is true):

```json
{
  "protocolVersion": 1,
  "sessionId": "session-1",
  "commandId": "c-1",
  "command": {
    "kind": "send-message",
    "text": "Local",
    "options": {
      "deliveryMode": "answer",
      "queuedInputId": "input-1",
      "interactionResponse": {
        "kind": "choice",
        "answers": [{ "questionId": "target", "values": ["Local"] }]
      }
    }
  }
}
```

`decodeExecutionCommandEnvelope` reads it as strictly as any command: an
`interactionResponse` it cannot read refuses the command (`invalid-payload`).
It does not check the answer against the request, which it never sees, and
it does not bound the values: a person's own answer, the "Other" both
providers offer, may be long.

**The client.** `command()` never sends an `interactionResponse` to a host
that has not said it takes one.

- **Before sending.** A `send-message` carrying `options.interactionResponse`
  first reads `/health`, within the health timeout or the caller's
  `timeoutMs` when shorter. A message that also carries a file shares the one
  read.
- **Refusal.** If the host does not advertise `interactions.structured`, or
  its descriptor is unreadable, the client throws an
  `ExecutionInteractionResponseError` with code `interactions-unsupported`
  and sends nothing. The answer is still the caller's to send as text.
- **A failed probe** is its `ExecutionHostError`, with `operation: "health"`.
- **Without `interactionResponse`** nothing changes: no probe, one request,
  the same bytes.
- **Asking ahead.** To decide whether to draw choices as buttons at all,
  call `hostTakesStructuredInteractions(await host.health())` once.

One race is left. A host rolled back between the probe and the send may drop
the choices and read `text` alone, so a client puts the picked labels in
`text` too.

Not part of `interactions.structured`: ids for options, a request that
changes after it is added, or choices on an `approval-request`.

## A task's output

On a host advertising `tasks.output.v1` (MAR-3981), authenticated
`GET /v0/execution/sessions/:sessionId/tasks/:taskId/output?tail=<bytes>`
returns the end of what one task — a background command such as `pnpm check`
— has written to its output file, at most 64 KiB of the file, with the task's
status. `taskId` is the one the task's evidence named (`task.changed`), and
the one `stop-task` takes.

**The request names a task, never a file.** Its path holds a session id and a
task id, and its query holds `tail` and nothing else.

- **Task id.** 1 to 248 ASCII letters, digits, `.`, `_` or `-`, starting with
  a letter or digit, so it cannot be a path, a separator or a dot segment.
  248 leaves `<taskId>.output` within the 255-byte filename limit, so a
  derived path never fails to open for its length.
- **Session id.** 1 to 256 characters, as agents-daemon's
  `assertSafeStorageSegment` takes one: no `/`, `\`, control character (C0,
  DEL, C1) or lone surrogate, and not `.` or `..`. This holds before and after
  NFKC normalization, so a fullwidth `．．` or `／` is refused too.
- **`tail`.** A whole number of bytes from 1 to 65,536
  (`EXECUTION_TASK_OUTPUT_MAX_BYTES`), written in decimal without sign or
  leading zeros. Without it, the host reads 65,536 bytes.

`encodeExecutionTaskOutputRequest` writes the target and throws on anything
past these bounds. `decodeExecutionTaskOutputRequest` reads a target as it is
on the request line (`/v0/…/output?tail=4096`). A host passes it the raw
target it received, not its framework's decoded params, which may have been
normalized on the way. It is strict: an empty `?`, a second `tail`, a `path`
or `file` parameter, or any other parameter is refused, not ignored.

**Where the host reads from.** These rules are for the host; the client can
check none of them.

- **The task.** The host serves only a task its own record of the session
  knows. Otherwise it answers `task-unknown`.
- **The path.** The host takes the path from the provider's structured event
  for the task, or derives it as
  `<the session's own provider task directory>/<taskId>.output`. The
  derivation is safe given the task-id grammar, and lets a running task be
  read before the provider has named its file. Claude Code names it only when
  the task ends. The host **never** takes a path from tool-result text, or any
  other text a model or a tool wrote: any `Read`, MCP or `WebFetch` result can
  forge "Output is being written to: …". Nothing in the request is part of the
  path except the task id.
- **The directory.** The file must sit directly inside **that session's own**
  provider task directory. That means not the provider's temporary root
  (Claude's `/tmp/claude-<uid>/…` holds every session's tasks), and not the
  session's worktree, where a forged `<worktree>/.env` would pass. The
  comparison is exact: `realpath(sessionTaskDir) === realpath(dirname(path))`.
  The host then opens `join(realDir, basename(path))`, never `path` itself.
- **The file.**
  - Open it read-only, refusing a symlink as the last component
    (`O_NOFOLLOW`), and without blocking (`O_NONBLOCK`), so a FIFO cannot hang
    the host. On Linux the host may also check that
    `readlink("/proc/self/fd/<fd>")` names that same path.
  - `fstat` the open descriptor. It must be a regular file with `st_nlink`
    of 1, since a hard link passes a real-path check.
  - Size the read from that one `fstat`
    (`executionTaskOutputReadRange(size, tail)`), and read exactly that range
    with one `pread`, so a file that grows meanwhile cannot push the read past
    the tail.
- **Refusals, never a 500.**
  - A file that fails any of these checks is `read-refused`.
  - A file that does not exist, or a path that cannot be opened for its form
    (`ENOENT`, `ENOTDIR`, `ENAMETOOLONG`), is `no-output`.
  - A `pread` that returns fewer bytes than the range asked for is
    `no-output`: the file shrank after its `fstat`, and the output it had is
    gone. `decodeExecutionTaskOutputWindow` throws on such bytes rather than
    make a window from them.
  - A refusal never names the path.
- **Caching.** The host answers with `Cache-Control: no-store`.

**The window holds whole lines** (`decodeExecutionTaskOutputWindow(bytes,
position, tail)`, which the host calls on the bytes it read, before it
redacts). A line ends at `\n` (0x0A).

- **Its start.** Within the tail, the window starts at the first line start:
  the file's first byte, or a byte after `\n`. The read reaches one byte
  before the tail, so a line the tail reaches exactly is kept. A line the tail
  cuts is left out whole. When no line starts within the tail, the window is
  empty at `totalBytes`.
- **Its end.** A last line not yet ended by `\n` is held back, **whatever the
  task's status**: `endOffset` is the byte after the window's last `\n`. An
  ended task's file is not necessarily whole. A process stopped by
  `stop-task`, killed for memory or a timeout, or whose shell exited 0 after
  its child was killed, leaves its file where its last block-buffered flush
  landed, possibly mid-secret. The cost: a final line without `\n` is never
  shown, even once the task has ended.
- **Why lines.** A host redacts exact secret values (agents-daemon's
  `redactCredentials`), and it cannot recognise a value it does not see whole.
  - The client sets `tail` to the byte, so it could cut 1 byte into a secret,
    and the host would show the rest of it.
  - A command flushes stdout in 4–8 KiB blocks, so its file often ends
    mid-secret: while it runs, until the next flush; once it is killed,
    for good.
  - No credential holds a line break, so whole lines hold every secret whole
    or not at all. Matching edge fragments against known secrets would need a
    minimum fragment length, and anything shorter would still leak; line
    boundaries need no knowledge of the secret.
  - A secret value that does hold a line break (a PEM key) is redacted line by
    line as well as whole, so a window that starts or ends inside it shows
    none of it. `executionSecretRedactionValues(secret)` gives the values to
    redact, longest first: the whole value, then each line (split on
    `\r?\n`) of at least 8 characters (`EXECUTION_SECRET_LINE_MIN_LENGTH`),
    leaving out blank lines and PEM armour (`-----BEGIN …-----`,
    `-----END …-----`), which are no secret and would redact text that is not.
  - What exact-value redaction cannot catch, this included: a secret split
    mid-line by an interleaved write, such as unbuffered stderr landing inside
    a buffered stdout block. No line then holds the value whole.
- **No character is cut.** No UTF-8 sequence holds 0x0A, so a line boundary
  is always a character boundary.

The window is decoded as UTF-8. Each invalid sequence becomes U+FFFD (the
WHATWG decoder with replacement), and a byte order mark is kept as a
character. Then the host redacts it as it redacts every other text it sends,
such as tool results.

**The answer** (`decodeExecutionTaskOutputResponse`,
`encodeExecutionTaskOutputResponse`):

```json
{
  "sessionId": "session-1",
  "taskId": "b7x2k9q1",
  "status": "running",
  "text": "✓ packages/protocol (212 tests)\n",
  "startOffset": 139264,
  "endOffset": 204800,
  "totalBytes": 204800,
  "truncated": true,
  "readAt": "2026-10-14T05:30:00.000Z"
}
```

- **The window and its offsets.**
  - The window is the file's bytes from `startOffset` to `endOffset`.
  - `totalBytes` is the file's size when the host read it.
  - `startOffset` is at most 65,536 bytes before `totalBytes`, and at most the
    `tail` asked for.
  - `endOffset` is `totalBytes` unless the file's unfinished last line is
    held back, whatever the task's status.
  - `truncated` is true exactly when `startOffset` is past 0.
  - An empty window has empty `text`.
  - All three offsets are byte positions in the file, not positions in `text`.
- **`text` is host-redacted text, not the file's bytes.** It is at most 65,536
  UTF-16 code units (`EXECUTION_TASK_OUTPUT_TEXT_MAX_LENGTH`), with no lone
  surrogate. A window of 65,536 bytes never decodes to more. If redaction
  makes the text longer than the cap, the host makes the window again from
  the same bytes with half the tail, and halves again until it fits.
- **`status` and `readAt`.** `status` is the task's status in the host's
  record when the host read the file. It does not change the window. It uses the `SessionTask` values:
  `running`, `completed`, `failed`, `stopped` or `unknown`. `readAt` is an
  RFC 3339 timestamp with every field in range: no `2026-02-30`, no `T24:00`,
  no leap second, no `+05:60`.

The decoder ignores fields it does not know. It checks every field it knows,
including the window's bound, the order of the offsets and the consistency
of `truncated`, so it refuses an answer past the cap
rather than reading it. The encoders throw on anything the decoders would
refuse.

**Refusals** are a status and a body `{ error, code }`
(`decodeExecutionTaskOutputRefusal`). A host sends each code only with its
status (`EXECUTION_TASK_OUTPUT_REFUSAL_STATUSES`), and codes every 404 it
sends from this route:

| Status | `code`            | Meaning                                                                                                                                                   |
| ------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 404    | `session-unknown` | The host has no session by that id.                                                                                                                       |
| 404    | `task-unknown`    | The session's record knows no task by that id.                                                                                                            |
| 404    | `no-output`       | The task has no output file. It never had one, as a subagent does not, or the file is gone.                                                               |
| 403    | `read-refused`    | The host's policy will not read it: the file is not directly inside the session's own task directory, is not a regular file, or is linked more than once. |
| 400    | `rejected`        | The request is out of bounds: a `tail`, an id, or a query parameter it does not take.                                                                     |

**The client.**
`taskOutput(sessionId, taskId, { tail?, signal?, timeoutMs? })` resolves the
answer above:

- **Before sending.** An id the route cannot name, or an option the method
  does not take (`path`, `file`, …), is a `TypeError`. A `tail` out of bounds
  is a `RangeError`. In either case nothing is sent.
- **No `/health` read.** A GET has nothing to protect, and a panel refreshing
  a running task would pay for the probe on every read. To decide whether to
  offer the read at all, check `hostReadsTaskOutput(await host.health())`
  once.
- **Refusals.**
  - Every refusal is an `ExecutionTaskOutputError` with a `code`. The error's
    `reason` is the client's own sentence, never the host's.
  - The client takes the host's code only when it comes with the status in
    the table above.
  - Only a 404 with no code at all is `unsupported`: no such route, either
    from a host that does not advertise `tasks.output.v1` or from a proxy in
    front of one. A 404 with a code this build does not know is a newer
    host's, and is `rejected`, so a caller never hides the read for good.
  - Any other refusal is `rejected`, including a 401 and a 403 that carries
    no `read-refused`. `status` says which.
  - A 2xx that does not decode, is about another session or task, or starts
    its window further back than the `tail` asked for is `malformed`.
- **Bounded reads.** The client reads at most 512 KiB of an answer's body and
  64 KiB of a refusal's, however much more the host sends.
- **No `cache` option on the request.** The client relies on the host's
  `no-store`. React Native's `fetch` (whatwg-fetch) turns a GET's
  `cache: "no-store"` into an extra `_=<time>` query parameter, which the
  strict target reader refuses.
- **Transport failures.** A host that cannot be reached, or does not answer
  within the health timeout, is an `ExecutionHostError`. A caller's abort is
  rethrown as it came.

Not part of `tasks.output.v1`: a stream of output as it grows, a read from
anywhere but the end, raw bytes, or a subagent's transcript.

## The client

Three clients spoke this protocol, each with what the others lacked (MAR-3638):
Emergence's, Convergence's, and accent.'s gateway. This is the one that replaces
them. It is built to plain JavaScript with explicit extensions — ESM and
CommonJS, like the root — so it loads where TypeScript is never compiled: Node
running `.ts` by type stripping, Bun, Electron, browsers, and React Native with
a `fetch` passed in.

```ts
import { createExecutionHostClient } from "@mrck-labs/execution-host-protocol/client";

const host = createExecutionHostClient({ baseUrl, token });

await host.handshake(); // { status: "connected" | "unauthorized" | "incompatible" | "unreachable", health, detail }
await host.start(startRequest); // { status: "started" | "exists", sessionId, commandId, workspace }
await host.command(
  sessionId,
  { kind: "send-message", text: "Ship it" },
  {
    actor: {
      kind: "person",
      id: "usr_piotr",
      displayName: "Piotr",
      via: "app",
    },
  },
); // { status: "accepted" | "no-session", commandId }
await host.patchSession(sessionId, {
  model: "claude-opus-5-5",
  effort: "high",
}); // { status: "patched" | "no-session", sessionId, model, effort }

const follow = host.followSession(sessionId, {
  afterSeq: savedCursor, // what was persisted with the last envelope applied
  deltas: "append",
  onEnvelope: async (envelope, { cursor, signal }) => {
    // One write: the envelope and the cursor to resume after it.
    await applyAndSaveCursor(envelope, cursor, { signal });
  },
  onGap: async (_gap, { signal }) => {
    const snapshot = await host.snapshot(sessionId, { signal });
    if (snapshot) await resetFromSnapshot(snapshot); // saves snapshot.lastSeq
    return snapshot?.lastSeq; // carry on after it
  },
});
// …
await follow.stop();
```

`health()` reads the public `/health` (capabilities included) without the
token; `handshake()` adds the token probe and never throws. `projects()`,
`providers()` (the catalogue: each provider, its models and the efforts each
takes), `snapshot()` (null for a session the host does not have),
`patchSession()` (a session's title, the model and effort its next turn runs
on, or its permission mode, whose refusals are an `ExecutionSessionPatchError`
with a `code`), `deleteSession()` (teardown), `oneShot()` (one tool-less answer, above),
`taskOutput()` (the end of a task's output, above) and
`events()` — one connection, decoded but
not sequenced — cover the rest. A refusal is an
`ExecutionHostError` with a `kind` to branch on (`network`, `timeout`, `auth`,
`not-found`, `http`, `malformed`), the status, and the host's own words. The
exceptions each have their own error, and none is an `ExecutionHostError`:

- a start whose `requires` the host cannot be trusted with:
  `ExecutionStartRequirementsError` (see
  [start requirements](#host-identity-devices-and-start-requirements));
- inline attachments the client will not send:
  `ExecutionInlineAttachmentsError` (see
  [files beside images](#files-beside-images));
- an answer naming choices to a host without `interactions.structured`:
  `ExecutionInteractionResponseError` (see
  [questions with choices](#questions-with-choices));
- a session patch refused with a code, or a mode for a host without
  `sessions.permissionModes.v1`: `ExecutionSessionPatchError` (see
  [permission modes](#permission-modes-and-changing-a-running-sessions));
- a one-shot or a task's output: `ExecutionOneShotError` and
  `ExecutionTaskOutputError`, above.

**The token** goes in the `Authorization` header and nowhere else. One no
header could carry — a line break, a control character, anything outside ASCII
— is refused when the client is made, without being repeated; surrounding
whitespace is dropped, as `fetch` drops it. Every message built from a failure,
and a host's refusal, has the token replaced by `[token]`, and the `cause` an
error carries is a scrubbed copy, never the original.

**Attachment downloads (MAR-3928).**
`downloadAttachment(sessionId, attachmentId, { signal?, timeoutMs?, kind?, maxBytes? })`
uses the same authenticated transport, including injected tailnet routing, for
`GET /v0/execution/sessions/:id/attachments/:attachmentId`. Both IDs are encoded;
empty IDs and dot segments are refused. It returns
`{ bytes: Uint8Array, sizeBytes: number }` after consuming the whole body.
`sizeBytes` is measured. The ceiling follows `kind` (MAR-3973): `"tool"`, the
default, is an image on a tool result, at most
`EXECUTION_TOOL_ATTACHMENT_MAX_BYTES` (8,388,608 bytes); `"inline"` is an image
or file sent with a message, at most `EXECUTION_INLINE_ATTACHMENT_MAX_BYTES`
(10,485,760 bytes, what a host takes). `kind` is the caller's word, not
checked: a host serves both kinds from the one route. Pass `"inline"` only for
an attachment on a message, never for a tool-result item's `attachments`
(`items.toolAttachments.v1`); a tool image over 8 MiB is refused only when the
caller labels it a tool. `maxBytes` defaults to the kind's ceiling, and a
caller may choose a positive whole number up to it; one past it, or any other
`kind`, is refused before anything is sent. No download is unbounded.
Content-Length can refuse an oversized body early, but every actual chunk is
counted even when the header is absent or false. A body without a readable
stream is refused rather than buffered without a bound. The request timeout
(60 s by default) covers headers and the full read; it is not reset by chunks.
Cancellation ends even a stalled read, starts cancellation without waiting on
it, and releases the reader. No raw response or stream escapes the deadline.
Redirects are refused, and errors retain their `ExecutionHostError` kind and
status with fixed client reasons and no diagnostic cause. A caller abort keeps
the caller's reason. MIME claims are not image validation: this operation does
not sniff or decode images, retry, persist, or enforce turn/session quotas.

**Requests** refuse redirects (`redirect: "error"`): a redirect would carry the
token to wherever it points, and a 302 turns a POST into a GET. Timeouts must
be positive, and one past what a timer holds (about 24.8 days) waits that long
rather than firing at once. A command id is checked before anything is sent.
Listeners — `onWarnings`, `onStatus` — never break what they listen to: a throw
or a rejected promise from one is swallowed.

**What `followSession` promises.**

- **It keeps following.** A finished turn is an envelope like any other: a
  shared session goes quiet between turns, and the next one may be anybody's.
  `done` resolves with why it ended and never rejects:
  - `stopped` — `stop()`, or the caller's `signal`.
  - `no-session` — the stream answered 404: the host does not have the session,
    or a proxy answered for it. Final for this follow; check the snapshot, and
    follow again if the session is back.
  - `unauthorized` — the stream answered 401 or 403, the host's or a proxy's or
    WAF's. The same token will not do better.
  - `gave-up` — `maxAttempts` was set and ran out.
  - `crashed` — the follow's own machinery threw (a bug, or a callback it does
    not guard, such as `retryDelayMs`).
- **It reconnects.** A stream that ends or breaks is reopened with
  `Last-Event-ID: <last kept seq>`, after 1 s doubling to 30 s, for as long as
  it takes unless `maxAttempts` says otherwise. A healthy connection — one that
  kept a frame, or stayed open `healthyAfterMs` (30 s) — starts the count over;
  a host that answers `caught-up` and hangs up is not healthy. A connection
  that goes 90 s without a byte, headers included (hosts send a keep-alive
  every 25 s), is replaced; time a handler takes does not count.
- **Each envelope once, in order.** `onEnvelope` is awaited before the next
  frame is read. If it throws, the envelope was not kept: the follow reconnects
  after the last one that was, and delivers it again — so does `onSkip` or
  `onGap` throwing. Replayed duplicates are dropped.
- **Persist `info.cursor` in the same write as the envelope.** `follow.lastSeq`
  moves only once a handler has returned, so inside one it still names the
  envelope before; `info.cursor` is the `afterSeq` to resume from.
- **`stop()` ends it at once.** It closes the stream, cancels a pending
  reconnect, and abandons a handler still running — that envelope does not
  count as kept, and its `info.signal` aborts so it can give up too. It is safe
  to call, and to await, from inside a handler.
- **It tells a gap from a prune.** A host deletes superseded streaming patches
  from its log, so its replay has holes nothing can fill. A hole under the
  first frame of a connection, or inside a replay the host named, is that
  history. A hole on a live stream is loss: the frame above it is not
  delivered, `onGap` hears `{ reason: "hole" }`, and the follow resumes so the
  host replays what was lost. Return a refetched snapshot's `lastSeq` from
  `onGap` to resume after it instead.
- **It steps over what it cannot apply.** A kind it does not know goes to
  `onSkip` and the cursor moves on (MAR-3633). A frame it cannot read goes to
  `onSkip` and `onGap` (`{ reason: "unreadable" }`): reading it again would fail
  the same way, so the snapshot is how to be sure. An envelope about another
  session has no place in this one's stream and never moves the cursor.

**The replay boundary.** A host may name its replay (agents-daemon `414f740`):
each replayed envelope frame carries `event: replay`; the envelopes that
arrived while the replay was read follow it unnamed; and one frame with no
envelope, `event: caught-up` with `data: {"throughSeq": N}`, ends it — even an
empty one. Below `N`, holes are pruned history and the cursor may stand at `N`;
after it, the next number is the only number, whatever a frame is named. A host
that names neither is read as before, with the first frame of each connection
carrying the rule alone. Frames under any other name are not read at all, as
EventSource ignores the names nobody listens for, and a frame longer than
`maxFrameLength` (16 MiB) fails the connection rather than grow without end.

**The catalogue** is `GET /v0/providers`, read by `providers()` into
`ExecutionProvider[]` (`decodeExecutionProviderListResponse` in the root reads
the body). It is what a session's `model` and `effort` are checked against, so a
picker can offer only what the host will take. A provider has an `id`, a
`label`, `available` and `authenticated` (absent when the host does not say,
which is not `false`), the `effortLevels` it takes as a whole, and its
`models`: each a `slug` (what `config.model` and a patch's `model` name), a
`label`, a `defaultEffort` and its `efforts` — the model's own `effortOptions`,
or else its provider's `effortLevels`, which is also what a provider's default
model takes. A provider or model with no `id` or `slug`, or an effort without an
`id`, makes the catalogue `malformed` rather than a picker offering a guess.
A provider's `attachmentKinds` are the kinds it takes (`features.attachmentKinds`,
in the host's own words: `image`, `pdf`); absent when the host does not say, or
says it in a shape this build cannot read, which is unknown, not none
(MAR-3783).
A provider's `account` is who it is signed in as, **as the host says it**:
nothing checks it, so it is a label to show an owner, never an authorisation,
and it is personal data (an email) for owners' eyes only. It holds a `label`
(an email, or what the host's operator wrote), a `plan` when the host knows
one, its `source` (`sign-in` when the provider's own sign-in said so, `label`
when an operator wrote it beside the token), and `expiresOn`, the calendar day
an operator wrote that the token ends (`2027-09-30`). It sits on
`GET /v0/providers`, behind the token, never on `/health`, and needs no
capability id: it is one optional field on an existing answer, which a reader
that does not know it ignores. It never costs the catalogue. An `account` that
is not an object, has a `source` this build does not know, or has no label
left once cleaned is left out, which is unknown, not signed out. A `label` or
`plan` is cleaned of control and bidirectional-formatting characters, trimmed,
and cut at 256 UTF-16 units (a real email is at most 254, so it is never cut);
a `plan` or `expiresOn` that cannot be read (`2027-02-30` is not a day) is
left out on its own (MAR-3821).
A provider's `usage` is how much of its account's limits are used, **as the
host last heard it**, on a host advertising `providers.usage.v1` (MAR-4198).
It holds `observedAt` (when the host heard it), its `source` (`turn` when a
session reported it during a turn, as Claude's limits are; `read` when the host
asked the provider, as it can Codex), the provider's own `status` when it gives
one (`ok`, `warning`, or `limited`, which refuses turns now), and its
`windows`: each an `id` (the provider's name for it: `five_hour`,
`seven_day_opus`, `codex`), a `span` (`session`, `week` or `other`), a `label`
for people, `usedPercent` (0–100), `resetsAt` when the provider says when it
starts again, and the `modelFamily` it limits (`opus`, or a Codex model slug),
absent when it limits every model. It never costs the catalogue, and what
cannot be read is unknown, never "0%" and never "limited": a `usage` that is
not an object, has an `observedAt` that is not an ISO 8601 timestamp, a
`source` this build does not know, or `windows` that are not a list is left
out; a window with no `id`, no `span` string or no number for `usedPercent` is
left out on its own, and so is a later window repeating an id. A `span` this
build does not know reads as `other`, so the window still counts. Text is
cleaned as an account's is and cut at 128 UTF-16 units, a missing `label` is
the `id`, `usedPercent` is clamped to 0–100, and a `status`, `resetsAt` or
`modelFamily` that cannot be read is left out alone.
Usage may also carry optional `credits` (MAR-4249), under the same
`providers.usage.v1` capability. It holds required booleans `hasCredits` and
`unlimited`, an optional `balance` as the provider's decimal string, and an
optional ISO 8601 `observedAt` if credits were heard at a different time from
the usage. A missing or unreadable credits timestamp falls back to the usage's
timestamp. For example:

```json
{
  "hasCredits": true,
  "unlimited": false,
  "balance": "12.3000"
}
```

Balance text is cleaned of control and bidirectional-formatting characters
and trimmed as window text is. It must be a plain decimal (digits, optionally
a leading minus sign and a fractional part), never parsed to a float: keep
its precision and trailing zeros. It is bounded at 128 UTF-16 units after
cleaning (`EXECUTION_PROVIDER_USAGE_CREDITS_BALANCE_MAX_LENGTH`); an overlong
amount is rejected rather than cut. A malformed credits object, missing or
non-boolean flag, or invalid balance drops only `credits`, preserving the
usage and its windows. Unknown fields are ignored. Absent credits are unknown;
`hasCredits: false` explicitly reports none, and `unlimited: true` needs no
balance. Older hosts can omit credits and older clients ignore them. Credits
are for display in the usage card's details only, never its rings or summary;
they do not change whether a used-up window refuses a turn or authorize spending.

A window may carry its own `observedAt` (MAR-4943), when the host heard its
windows at different times, so a reader can keep each one's history; absent or
unreadable, the usage's `observedAt` applies.

`executionProviderUsageWindowLimits(window, model, at)` says whether a window
still limits a model: only while its `resetsAt` is ahead of `at` (one without
a `resetsAt` still limits), and only when it has no `modelFamily` or the model
is of it — its `slug` or `label` is the family, ignoring case, or names a
one-word family (`opus`) as a whole word (`claude-opus-5-5`, `Opus 5.5`). How
much of a window that limits is used is the caller's to judge.
A provider's `sessionCap` is the host's cap on its live sessions and how many
are live now (see [a provider's session cap](#a-providers-session-cap)): absent,
and named in `warnings` by `decodeExecutionProviderListResponse`, when it cannot
be read. A provider's `permissions` are what its sessions can ask for in
`permissionConfig` (`features.permissions`): the `presets`, and its own part —
`codex` with its `approvalPolicies` and `sandboxModes`, and the
`approvalsReviewers` and `collaborationModes` a host offers a choice of
(absent when it offers none), `claudeCode` with its `permissionModes`, or
`antigravity` with its `modes`. Codex's `effectiveSandboxModes` maps each sandbox a session may ask for to the
one that really runs on this host (`{ "workspace-write": "danger-full-access",
"read-only": null }`), where null is one the host does not offer. A sandbox
left out, or a map absent, is one the host does not speak for: unknown, not
"as asked". An entry this build cannot read is dropped on its own (MAR-4054). Its
`interactions` say how it asks a person something (`features.interactions`):
the request kinds it asks with (`inputRequests`, on a host advertising
`interactions.structured`) and the ones it never does (`unavailable`), from
`EXECUTION_INTERACTION_REQUEST_KINDS`. Which of its modes ask depends on the
session: a full-access one may never stop to. Neither ever costs the
catalogue: each is absent when the host does not say, or says it in a shape
this build cannot read (unknown, not none); a provider's part or an optional
list that cannot be read is left out on its own; and a value this build does
not know is dropped from its list, since no session could ask for it
(MAR-4052).

**Teardown** is `deleteSession(sessionId)`, `DELETE /v0/execution/sessions/:id`:
the host stops the provider, drops the workspace and the log, and ends the
streams following the session, so a follower that reconnects hears 404 and
`done` says `no-session`. It answers `deleted`, or `no-session` for a session the
host does not have — torn down already, or never there — so retrying after a
lost answer is safe. Anything else is an `ExecutionHostError`.

**Command ids are always sent.** `start()` and `command()` mint one when the
caller gives none, and the answer names it. The protocol calls sending one
always safe — a host that predates them ignores it — so there is no
`commandId: null` to ask for none: a caller that wanted a request without an id
would be guarding against a host the contract says does not exist, and the
answer's `commandId` would have to become `string | null` for everyone. `null`
is refused, as any id the host would refuse is. A caller that keeps its own ids
passes them, and reuses one to retry.

**Aborting `events()` ends it quietly.** When the caller's `signal` aborts, the
iteration finishes; it does not throw. That is the intended contract, and it
matches `followSession`, whose `done` says `stopped` for the same abort. Check
`signal.aborted` after the loop to tell an abort from the host closing the
stream — a stream the host closes, breaks or leaves idle past `idleTimeoutMs`
ends as it always did, and is not an abort. (Requests such as `snapshot()` are
different: they are one answer awaited, and a caller's abort rejects them with
the abort, as `fetch` does.)

## What each turn cost

On a host advertising `turns.usage.v1` (MAR-4943), every turn says what it
cost once it ends: `ExecutionTurnUsage`, on the turn in a snapshot
(`turn.usage`) and to followers on a `turn.patch`, either the one that ends the
turn or one of its own after it. A later one replaces it whole. The host keeps
every record in a history, read with `listTurnUsage`. Nothing changes for a
reader that does not know it: an older one ignores the field, and a turn
without one is unknown, never free.

```json
{
  "kind": "turn.patch",
  "turnId": "turn-7",
  "patch": {
    "endedAt": "2026-10-30T21:00:00.000Z",
    "status": "completed",
    "usage": {
      "providerId": "claude",
      "model": "claude-opus-5-5",
      "accountId": null,
      "tokens": {
        "input": 14,
        "cacheWrite5m": 5621,
        "cacheWrite1h": 0,
        "cacheRead": 15268,
        "output": 912
      },
      "costUsdReported": 0.1342,
      "costBasis": "list",
      "models": [
        {
          "model": "claude-opus-5-5",
          "tokens": {
            "input": 2,
            "cacheWrite5m": 5621,
            "cacheWrite1h": 0,
            "cacheRead": 15268,
            "output": 870
          },
          "costUsdReported": 0.1331
        },
        {
          "model": "claude-haiku-4-5-20251001",
          "tokens": {
            "input": 12,
            "cacheWrite5m": 0,
            "cacheWrite1h": 0,
            "cacheRead": 0,
            "output": 42
          },
          "costUsdReported": 0.0011
        }
      ]
    }
  }
}
```

**Counted once.** Each kind of token is apart from the others, so each is
priced once at its own rate:

| Field          | Is                                                                                  |
| -------------- | ----------------------------------------------------------------------------------- |
| `input`        | input at the full rate: never a cache read or write                                 |
| `cacheWrite5m` | input written to the cache for five minutes (all of Claude's writes when unsplit)   |
| `cacheWrite1h` | input written to the cache for an hour                                              |
| `cacheRead`    | input read from the cache                                                           |
| `output`       | output, reasoning included                                                          |
| `reasoning`    | of `output`, what was reasoning (Codex): already in `output`, never added; optional |

A kind the provider has none of is 0 (Codex writes no cache); a count it does
not report is absent (`reasoning`, from Claude). Two providers report
otherwise, and the host turns their words into these:

- **Codex** counts its cached tokens inside its input (`input_tokens`
  includes `cached_input_tokens`): the host sends `input` without them and
  `cacheRead` as them. Its `last` usage is the turn's; `total` is the
  thread's.
- **Claude**'s `total_cost_usd` is the total of its process so far, and a
  resident session's process outlives many turns: the host sends the
  difference from the turn before. Its `usage` leaves subagents and helper
  models out; `modelUsage` has every model once, and is what `models` and the
  turn's `tokens` come from.

**Models.** `model` is the one the turn ran on. `models` splits a turn that
ran on several (a subagent, a Haiku helper), each model once, and the turn's
`tokens` are their sum, kind by kind — `reasoning` too, where the turn says
it, every model saying its part. A reader pricing by model prices `models` and
not `tokens`, and without `models` prices the whole turn as `model`.

**Cost.** `costUsdReported` is what the provider said, in US dollars, and
`costBasis` what that is: `list`, its list price for the tokens — what they
would cost through its API, never what the account was billed. Claude reports
one, for the turn and for each model; Codex none, and a reader prices its
tokens with its own dated prices.

**Account.** `accountId` is which of the provider's accounts the turn ran on:
the host's opaque id, never an email. Null is the provider's own account on the
host, the one `GET /v0/providers` describes, which is all a host has today.

**Reading it.** `decodeExecutionTurnUsage` reads one. A provider, a model and
an account that are each an id or null, and every count (a whole number from 0
to 2^53) are required, and an account id with an `@` in it is refused, never
shown. A cost without a basis this build knows is dropped, every cost with it,
and a `models` split that cannot be read whole (empty, past 32 models, a model
twice, an entry without its tokens), or whose tokens do not add up to the
turn's, is dropped too, the totals kept, so a split never counts a token
twice; each is named in `warnings`. Costs are not summed: they are amounts in
floating point. On a turn or a `turn.patch`, a usage that cannot be read
at all is dropped and named, and never costs the turn: its end and status
still arrive.

### The usage history

`listTurnUsage({ since?, cursor?, limit? })` (`GET /v0/usage/turns`) reads the
history a host keeps of its turns' usage, one page at a time, for backfill and
catch-up. It is on `ExecutionHostApi`, so it reads the same over HTTP and over
a port.

```ts
let cursor = saved.cursor; // undefined the first time
for (;;) {
  const page = await host.listTurnUsage(
    cursor === undefined ? { since: "2026-07-01T00:00:00Z" } : { cursor },
  );
  await store.upsert(page.records); // by turnId
  if (page.nextCursor !== null) cursor = page.nextCursor;
  if (!page.hasMore) break;
}
saved.cursor = cursor; // next time, what was recorded since
```

```json
{
  "protocolVersion": 1,
  "records": [
    {
      "turnId": "turn-7",
      "sessionId": "accent_8f2c",
      "endedAt": "2026-10-30T21:00:00.000Z",
      "source": "live",
      "providerId": "claude",
      "model": "claude-opus-5-5",
      "accountId": null,
      "tokens": {
        "input": 14,
        "cacheWrite5m": 5621,
        "cacheWrite1h": 0,
        "cacheRead": 15268,
        "output": 912
      },
      "costUsdReported": 0.1342,
      "costBasis": "list"
    }
  ],
  "nextCursor": "opaque",
  "hasMore": false
}
```

- **A record** is an `ExecutionTurnUsage` with the turn it was: `turnId`,
  `sessionId`, `endedAt` and `source`. `live` was recorded as the turn
  ended; `backfill` was read afterwards from what the host keeps on disk (a
  provider's transcripts, its own traces), for what ran before it recorded
  usage. A backfilled turn's `turnId` is one the host makes from what it read,
  the same on every read, and its `sessionId` is null when no session of the
  host's owns it.
- **Idempotent.** `turnId` is unique on the host. A record may come again —
  the host re-read its history, or revised a turn — and replaces the one
  before: store by `turnId`.
- **Ordered as recorded.** Oldest first, in the order the host recorded them,
  so a turn backfilled today comes after yesterday's live ones whatever its
  `endedAt`, and a reader that keeps its cursor misses neither.
- **Paged.** `limit` is 1 to 500, the host's default when absent. `since`
  starts a read with the turns that ended at or after it; `cursor` carries one
  on, with its `since`, so a query names one or the other. `nextCursor` is
  where a page ends: pass it back for the rest at once while `hasMore`, or
  later for what the host has recorded since. It is null only on an empty page
  with nothing more (an empty history, or nothing new since the cursor given):
  keep the cursor you had. A page with records, or with `hasMore`, always has
  one.
- **Checked first.** A query naming both `since` and `cursor`, a `since` that
  is not a timestamp, or a `limit` out of bounds is a `TypeError` or
  `RangeError` before anything is sent; `encodeExecutionTurnUsageQuery` is the
  check, for a host in the same process too.
- **Read tolerantly.** `decodeExecutionTurnUsagePage` requires the frame —
  `protocolVersion`, `records`, `hasMore` and a `nextCursor` that is one or
  null — and refuses a page a reader could not resume after (`hasMore`, or
  records, with no `nextCursor`) as unreadable, `malformed` from the client,
  rather than have it ask for the same page for ever. It drops a record it
  cannot read, naming it in `warnings`.
- **Gated.** `listTurnUsage` does not read `/health` first: gate on
  `hostRecordsTurnUsage(health)`. A host without `turns.usage.v1` answers 404,
  an `ExecutionHostError` of kind `not-found`, and every carrier refuses it
  so.

## One API, any carrier

`ExecutionHostApi` (`/client`, MAR-4862) is what a host does, whatever carries
it: `providers`, `projects`, `start`, `command`, `listSessions`, `snapshot`,
`patchSession`, `followSession`, `taskOutput`, `sessionChanges`,
`downloadAttachment`, `listTurnUsage` ([the usage
history](#the-usage-history)) and the six [MCP
connection](#mcp-connections-signing-in-to-a-hosts-mcp-servers) calls. The HTTP client is one, and adds what only a host on the
network has: health, the handshake, its profile, teardown, one-shots and the
raw event stream. A caller written against `ExecutionHostApi` runs unchanged on
the HTTP client, on a port, or on a runtime in the same process.

Every carrier keeps the same rules. A refusal is the same error: an
`ExecutionHostError` with its `kind`, or the operation's own typed error, and a
request the protocol would refuse is a `TypeError` or `RangeError`. "No such
session" is an answer where the HTTP client gives one (`snapshot` null,
`no-session` from `command`, `patchSession` and `sessionChanges`) and a
`not-found` error elsewhere. A caller's abort rejects with the signal's
reason. A follow hands each envelope on once and in order, resumes after
`afterSeq` with nothing missing and nothing twice, and ends only when it is
stopped, the host says the session is gone, or the caller's `maxAttempts`
run out — the same end, after the same `waiting` statuses, whatever carries
it.

**Listing sessions** is `listSessions(query?)`, `GET /v0/execution/sessions`:
one page, newest first, of the sessions the token owns (all of them for the
operator's). The query is agents-daemon's — `cursor`, `limit` (1 to 100),
`status`, `providerId`, `q`, `roomId`, `includeDeleted` — checked before
anything is sent. Each `ExecutionSessionSummary` is a snapshot without its
conversation, turns or continuation token, with `name`, `title`,
`conversationItemCount` and timestamps besides; pass `nextCursor` back for the
next page. A session without its id, provider or `lastSeq` is dropped, and a
field that cannot be read falls back to its empty value; both are named in
`warnings`.

**A session's changes** is `sessionChanges(sessionId)`,
`GET .../changes?scope=combined`: what the session changed across all its
turns, each file once. `no-session` is a 404; `unavailable` is a session that
kept no baseline (`not-recorded`, 409) or whose workspace is gone (`pruned`,
410). A host without the route answers 404 too, so gate on
`turns.fileChanges.combined` in its capabilities.

### Over a `MessagePort`

```ts
// In the utility process, or the worker: the side that runs the host.
import { servePort } from "@mrck-labs/execution-host-protocol/port";
process.parentPort.once("message", ({ ports: [port] }) => {
  servePort(port, runtime); // runtime: an ExecutionHostApi
});

// In the main process: the side that drives it.
import { createPortClient } from "@mrck-labs/execution-host-protocol/port";
const { port1, port2 } = new MessageChannelMain();
child.postMessage(null, [port2]);
const host = createPortClient(port1); // an ExecutionHostApi
```

A port is anything with `postMessage` and either `addEventListener` (Node's
`MessagePort`, a browser's) or `on` (Electron's `MessagePortMain`); `start()`
is called when there is one. Messages are plain data, structured-cloned, and
carry a channel tag, so a port shared with other traffic is read for these
alone.

- **Calls** are one message each way. An error crosses with its class and
  fields — `ExecutionHostError` keeps its `kind`, `status` and `reason`, and
  each typed error its `code` — and anything else the host throws arrives as
  an `ExecutionHostError` of kind `http`, as an HTTP host's 500 would. A
  caller's abort rejects at once and cancels the call on the host, whose
  method sees its own signal abort; `timeoutMs` travels for the host's method
  to honour.
- **Follows** are the HTTP client's `followSession` over streams the host
  feeds from its own `followSession`, so resuming, dropping duplicates,
  redelivering after a handler throws, and the ends are the same code. One
  port stream is one connection of the host's: when that connection ends,
  the stream ends with its error, and the caller's own `retryDelayMs`,
  `maxAttempts` and `healthyAfterMs` decide the wait and whether to give up.
  So a follow over a port ends exactly as a direct one would — `gave-up` at
  once on a 503 with `maxAttempts: 0` — and reports the same `waiting`
  statuses. `idleTimeoutMs` and `maxFrameLength` travel for the host's own
  connection. Frames travel in chunks of at most `PORT_FRAMES_PER_CHUNK`
  (256), with at most `PORT_CHUNKS_IN_FLIGHT` (4) unread: a long replay is a
  handful of messages, and a slow reader holds the host's follow back rather
  than queueing the whole log.
- **Closing.** `close()` on either side stops it and closes the port. When
  the other side closes, calls waiting reject as `network` failures and
  follows end `gave-up` with a `network` error: a closed port does not reopen.
  A port without a `close` event cannot say so.

### The conformance suite

`/testing` registers the cases every `ExecutionHostApi` passes with a test
runner's own `describe` and `it`, so the package depends on none:

```ts
import { describe, it } from "vitest";
import { describeExecutionHostConformance } from "@mrck-labs/execution-host-protocol/testing";

describeExecutionHostConformance(
  { describe, it },
  "runtime over a port",
  async () => {
    const runtime = await createTestRuntime();
    const { port1, port2 } = new MessageChannel();
    const server = servePort(port2, runtime.api);
    const api = createPortClient(port1);
    return {
      api,
      providerId: "claude",
      capabilities: runtime.capabilities,
      emit: (sessionId, events) => runtime.log(sessionId, events),
      attach: (sessionId, bytes) => runtime.attach(sessionId, bytes),
      remove: (sessionId) => runtime.remove(sessionId),
      close: () => {
        api.close();
        server.close();
      },
    };
  },
);
```

Each case sets up a fresh host. `capabilities` is what the host advertises,
as its `/health` says it: the suite holds the host to the hooks they need.
`emit`, `attach` and `remove` are what a case
needs the host to do that no caller can make it do: log events, hold an
attachment, lose a session. `endTurnWithUsage(sessionId, usage)` runs a turn
that ends having cost `usage` and says its id, for the turn-usage cases: its
`turn.patch` and snapshot carry the usage, and `listTurnUsage` lists it,
`live`, in order, paged, and from its last cursor. A host that records no
usage leaves it out, and is held instead to refusing `listTurnUsage` as
`not-found`. `backfillTurnUsage(usage, endedAt)` records a `backfill` turn
that ended long ago, now: a record listed out of the order turns ended is
what shows a cursor that lost its `since`, so a host that backfills gives the
suite this; one that does not leaves it out, and the `since` cases use live
turns alone. `mcp` is for a host that manages MCP connections: a
`provider`, a `server` it lists as `needs-sign-in`, `completeSignIn()`, which
does what the owner's browser coming back does, and optionally
`callbackUrl(signIn)`, the URL that browser lands on, and `expireSignIn()`,
which runs the pending sign-in out of time now. The suite signs in, asks
again, cancels, finishes, lets a sign-in expire and starts a fresh one, and
signs out. A callback that is not the sign-in's must be refused `rejected`,
without quoting it, and leave the sign-in pending for the real one. A host that manages none leaves it out, and is held to refusing
every MCP call `unavailable-on-host` (or `unsupported`). Every host carries
`mcp.needs-sign-in` to a follower as it was sent, and refuses a bad MCP call
as a `TypeError`. `checkouts` is for a host that places starts in a person's
checkout (`start.worksIn.v1`, MAR-5673): a checkout's `workingDirectory`
nobody works in, and `holdTurns()`, which keeps the turns of the sessions it
starts running until the release it gives back. The suite starts in the free
checkout and in a worktree, and reads their echoes; is refused the checkout
beside a session at work (`checkout-taken`, naming it) while `auto` gets a
worktree; and settles a session at work twice, reads `settled` in its
snapshot and the list, is refused a checkout start beside it all the same
(`checkout-taken`), takes the settle back twice, and once the session's work
is done starts in the checkout. A
host that advertises `start.worksIn.v1` must give it, and fails those cases
without it; only a host that places none leaves it out, and skips them.
`pullRequests` is for a host that reports a session's pull requests
(`sessions.pullRequests.v1`, MAR-5696): `record(sessionId, facts)` has the
session's agent act on them as the host's detector hears it, each fact as
given (`state` included only for a host advertising
`sessions.pullRequests.state.v1`). The suite records a push, a mention of
the same number in another repository, the push again and a review of the
same pull request spelt in other case, and reads one fact per pull request
and role, newest first, on a follower's `session.patch`, in the snapshot and
in the list. A host that advertises it must give it; one that reports none
leaves it out, and is held to leaving `pullRequests` out.
`executionHostConformanceCases` are the same cases
for a runner of another shape. This package runs the suite against a fake host
in process, over a `MessageChannel`, over Electron-shaped ports, and behind
the HTTP client with a fake `fetch`; and a shared host and an older one over a
port and over HTTP.

## The work address and environments

A host owns **Environments**: named templates, each a declared set of variable
**names** whose values live on the box and never travel (ADR-0011). A session
says where it works and the host echoes what it actually prepared.

- **Asking.** `ExecutionStartRequest.environment` names one. A residency — a
  session in a standing Project — that names none gets the Project's default;
  an errand that names none runs naked, on the host's base set alone. The host
  never infers it.
- **Echoing.** `ExecutionSessionWorkspace` is a discriminated union filled in
  both modes. `mode: "repository"` describes an errand's clone; `mode:
"project"` describes a residency and carries `origin`, `originKey`, and the
  checkout's **actual** HEAD at start, plus `requestedBranchName` when the
  dispatcher asked for a different one. Nothing is derived: the branch is
  whatever was there, and a mismatch is reported rather than reconciled.
- **Reading the catalog.** `ExecutionEnvironment` lists a template's key names,
  its `includes`, and whether the host has every value (`provisioned`,
  `missing`). `missing` names keys; it never names their contents.
- **Matching a checkout to a Project.** Compare `originKey`, not URLs.
  `normalizeOriginKey` collapses every spelling of a remote — ssh, scp-like,
  https, credentialed, ported, trailing-slashed, `.git`-suffixed, any case —
  onto one `host/owner/repo` key, and returns null for anything that names no
  remote.

**No value ever crosses this wire.** Every environment-shaped decoder rejects a
payload carrying a `values` field, whatever it holds and however empty —
presence is the offence. A value-writing door needs its own decision, made
after a host has real secret storage and an audit trail; until then, a client
shows a name and a copy-ready instruction, and a human places the value on the
host.

Legacy readers stay compatible: a pre-ADR-0011 `workspace` echo with no `mode`
decodes as a repository address, and a host predating `projects.v2` decodes to
`origin: null`, `originKey: null`, `environments: []` — unknown, never guessed.

## Development

```bash
npm install
npm run format
npm run typecheck
npm test
npm run build
npm run test:exports
```

## Consuming

Once published, consumers install from npm with a normal semver range:

```bash
npm install @mrck-labs/execution-host-protocol
```

Before the first npm release the package was consumed via immutable GitHub tags
(`github:marckraw/execution-host-protocol#vX.Y.Z`, under the old `@marckraw`
scope); npm under `@mrck-labs` is now the canonical channel.

The package ships both ESM (`import`) and CommonJS (`require`) builds, so it
loads from Electron main processes and Node/Bun runtimes alike. The client is a
subpath export, `@mrck-labs/execution-host-protocol/client`, resolved through
`exports`: Node 20+, and TypeScript with `moduleResolution` `node16`,
`nodenext` or `bundler`.

## Releasing

Releases use [Changesets](https://github.com/changesets/changesets). The flow:

1. Branch from `main`, make your change.
2. Add a changeset describing it: `npm run changeset` (commit the generated
   `.changeset/*.md`). PRs that change published behavior must include one.
3. Open a PR and merge it into `main`.
4. The **Release** workflow (`.github/workflows/release.yml`) runs on `main`.
   Changesets opens/updates a **"Version Packages"** PR that bumps the version
   and rewrites the changelog.
5. Merge the Version PR. With `NPM_TOKEN` present, the workflow publishes the
   new version to npm with provenance and tags `vX.Y.Z`. Without the token it
   only manages the Version PR (no publish), so the pipeline is safe to run
   before npm is enabled.

Package semver tracks library releases; `EXECUTION_PROTOCOL_VERSION` tracks wire
compatibility — the two are deliberately independent.

### One-time human setup (repository administrator)

Agents never request, create, print, or store the npm credential.

- **npm scope** — ensure the `@mrck-labs` org/scope exists and your npm account
  can publish to it (this is a scoped public package).
- **GitHub Actions permissions** — Settings → Actions → General → Workflow
  permissions → enable _Read and write permissions_ and _Allow GitHub Actions to
  create and approve pull requests_ (required for Changesets to open the Version
  PR).
- **`NPM_TOKEN` secret** — create an npm Granular Access Token with publish
  rights to `@mrck-labs/*` and add it as the Actions secret `NPM_TOKEN`.
