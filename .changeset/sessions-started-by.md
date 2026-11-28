---
"@mrck-labs/execution-host-protocol": minor
---

Who started a session, where another session on the same host did (MAR-5848): `startedBy` (`ExecutionSessionStarter`, `{ kind: "session", sessionId }`) on a session's snapshot and in the session list, behind the new capability `sessions.startedBy.v1`. The host writes it from its own record and reads none off a start request. `decodeExecutionSessionStarter` reads one. The snapshot and list decoders keep it when it reads, leave it out when it's absent or null, and leave out and name in `warnings` one they can't read. `hostSaysStartedBy(health)` says whether a host advertises it. Additive: nothing else changes.
