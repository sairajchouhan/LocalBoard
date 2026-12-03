import { describe, expect, test } from "bun:test";
import {
  BOARD_BACKOFF_MS,
  BOARD_IDLE_MS,
  createBackoff,
  createOpenIssueSchedule,
  createSyncTelemetry,
} from "./sync-scheduler";

describe("createBackoff", () => {
  test("steps up on quiet cycles, resets on change or heat, and uses idle delay when inactive", () => {
    const backoff = createBackoff(BOARD_BACKOFF_MS, BOARD_IDLE_MS);
    expect(backoff.delay(true)).toBe(5_000);
    expect(backoff.delay(false)).toBe(120_000);

    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(10_000);
    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(20_000);
    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(45_000);
    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(60_000);
    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(60_000);

    backoff.onResult(true);
    expect(backoff.delay(true)).toBe(5_000);

    backoff.onResult(false);
    backoff.onResult(false);
    expect(backoff.delay(true)).toBe(20_000);
    backoff.heat();
    expect(backoff.delay(true)).toBe(5_000);
  });
});

describe("createOpenIssueSchedule", () => {
  test("backs off quiet open issues, throttles remote-link reads to 60s, and heats on inbox wake", () => {
    let now = 1_000;
    const schedule = createOpenIssueSchedule(() => now);
    const open = new Set(["VB-1"]);

    expect(schedule.due(open)).toEqual([]);
    expect(schedule.msUntilNext(open)).toBe(5_000);

    now += 5_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(10_000);

    now += 10_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(20_000);

    now += 20_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(45_000);

    // After 60s total from open, remote links become due on the next check.
    now += 45_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: true }]);
    schedule.record("VB-1", false, true);

    // Immediate heat (e.g. InboxPulse wake) makes the open issue due right now.
    schedule.heat(undefined, true);
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false }]);
    schedule.record("VB-1", true, false);
    expect(schedule.msUntilNext(open)).toBe(5_000);

    // Closing the issue clears its schedule.
    expect(schedule.due(new Set())).toEqual([]);
  });
});

describe("createSyncTelemetry", () => {
  test("counts rolling 60s Jira requests by kind and tracks Hop 1 push/cache stats", () => {
    let now = 10_000;
    const telemetry = createSyncTelemetry(() => now);
    telemetry.recordJira("board");
    telemetry.recordJira("board");
    telemetry.recordJira("openIssue");
    telemetry.recordSseDelta();
    telemetry.recordBootCache(false);
    telemetry.recordBootCache(true);

    expect(telemetry.snapshot({ boardDelayMs: 10_000, activeClients: 1, openIssues: 1 })).toMatchObject({
      jiraRequestsLastMinute: 3,
      jiraRequestsLastMinuteByKind: { board: 2, openIssue: 1, remoteLink: 0, probe: 0, prProbe: 0, inbox: 0 },
      hop1: { sseDeltaPushes: 1, sseFallbackPings: 0, httpPropertyPolls: 0, bootCacheHits: 1, bootCacheMisses: 1 },
      scheduler: { boardDelayMs: 10_000, activeClients: 1, openIssues: 1 },
    });

    // After 61s the old requests age out of the rolling 1-minute window while totals remain.
    now += 61_000;
    telemetry.recordJira("inbox");
    expect(telemetry.snapshot({ boardDelayMs: 60_000, activeClients: 1, openIssues: 0 })).toMatchObject({
      jiraRequestsLastMinute: 1,
      jiraRequestsLastMinuteByKind: { board: 0, openIssue: 0, inbox: 1 },
      jiraRequestsTotal: { board: 2, openIssue: 1, inbox: 1 },
    });
  });
});
