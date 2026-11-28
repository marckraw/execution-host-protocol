import { describe, expect, it } from "vitest";
import {
  decodeExecutionSessionList,
  decodeExecutionSessionSnapshot,
  hostSaysStartedBy,
} from "../../src/client/index.js";
import {
  decodeExecutionSessionStarter,
  EXECUTION_PROTOCOL_CAPABILITY_IDS,
} from "../../src/index.js";

/**
 * MAR-5848: who started a session, where another session on the same host
 * did, as the host says it on a snapshot and in the list. Read tolerantly:
 * one this build can't read is left out and named, never costing the session.
 */

const snapshot = {
  protocolVersion: 1,
  sessionId: "session-1",
  providerId: "codex",
  lastSeq: 3,
  conversation: [],
};
const STARTER = { kind: "session", sessionId: "coordinator" };

describe("startedBy (MAR-5848)", () => {
  it("reads a starter, and nothing else as one", () => {
    expect(decodeExecutionSessionStarter(STARTER)).toEqual({
      ok: true,
      value: STARTER,
    });
    for (const bad of [
      null,
      "coordinator",
      { kind: "person", sessionId: "coordinator" },
      { kind: "session" },
      { kind: "session", sessionId: "" },
      { kind: "session", sessionId: "x".repeat(257) },
    ]) {
      expect(decodeExecutionSessionStarter(bad)).toEqual({ ok: false });
    }
    // Only what the type names is kept.
    expect(
      decodeExecutionSessionStarter({ ...STARTER, displayName: "Someone" }),
    ).toEqual({ ok: true, value: STARTER });
  });

  it("is read on a snapshot: kept when it reads, absent when absent or null, named when it doesn't", () => {
    const read = (raw: object) => {
      const decoded = decodeExecutionSessionSnapshot(raw);
      if (!decoded.ok) throw new Error(decoded.reason);
      return {
        startedBy: decoded.value.startedBy,
        warnings: (decoded.warnings ?? []).map((warning) => warning.path),
      };
    };
    expect(read({ ...snapshot, startedBy: STARTER })).toEqual({
      startedBy: STARTER,
      warnings: [],
    });
    expect(read(snapshot)).toEqual({ startedBy: undefined, warnings: [] });
    expect(read({ ...snapshot, startedBy: null })).toEqual({
      startedBy: undefined,
      warnings: [],
    });
    expect(
      read({ ...snapshot, startedBy: { kind: "robot", sessionId: "x" } }),
    ).toEqual({ startedBy: undefined, warnings: ["startedBy"] });
  });

  it("is read in the list, one session at a time", () => {
    const list = decodeExecutionSessionList({
      protocolVersion: 1,
      nextCursor: null,
      sessions: [
        { ...snapshot, startedBy: STARTER },
        { ...snapshot, sessionId: "session-2" },
        { ...snapshot, sessionId: "session-3", startedBy: "coordinator" },
      ],
    });
    if (!list.ok) throw new Error(list.reason);
    expect(list.value.sessions.map((one) => one.startedBy)).toEqual([
      STARTER,
      undefined,
      undefined,
    ]);
    expect(list.value.sessions).toHaveLength(3);
    expect(list.value.warnings.map((warning) => warning.path)).toEqual([
      "sessions.2.startedBy",
    ]);
  });

  it("is told by the capability", () => {
    expect(EXECUTION_PROTOCOL_CAPABILITY_IDS).toContain(
      "sessions.startedBy.v1",
    );
    expect(hostSaysStartedBy({ capabilities: ["sessions.startedBy.v1"] })).toBe(
      true,
    );
    expect(hostSaysStartedBy({ capabilities: ["sessions.settled.v1"] })).toBe(
      false,
    );
  });
});
