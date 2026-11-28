import { isBoundedString, isRecord } from "./guards.js";

/**
 * Who started a session, where it was another session (MAR-5848, epic
 * MAR-5847): on a person's own Mac, a session the host runs starts, reads,
 * messages and stops sessions in the person's other projects, through tools
 * the host gives it. The host records the starter on the session it started,
 * from its own record of the session that asked, and says it on the
 * session's snapshot and in the session list (`startedBy`), on a host
 * advertising `sessions.startedBy.v1`. No start request sets it: a host
 * reads none off the wire.
 *
 * `kind` leaves room for another kind of starter; a reader drops one whose
 * kind it doesn't know, and names it in its warnings.
 */
export interface ExecutionSessionStarter {
  kind: "session";
  /** The starting session's id on the same host. */
  sessionId: string;
}

const SESSION_ID_MAX_LENGTH = 256;

/** Reads a `startedBy`; one this build can't read is no starter it knows. */
export function decodeExecutionSessionStarter(
  value: unknown,
): { ok: true; value: ExecutionSessionStarter } | { ok: false } {
  if (
    !isRecord(value) ||
    value.kind !== "session" ||
    !isBoundedString(value.sessionId, SESSION_ID_MAX_LENGTH)
  ) {
    return { ok: false };
  }
  return { ok: true, value: { kind: "session", sessionId: value.sessionId } };
}
