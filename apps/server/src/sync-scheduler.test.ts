import { describe, expect, test } from "bun:test";
import {
  connectHeats,
  createBoardSchedule,
  LEGACY_POLICY,
  SYNC_POLICY,
  createBackoff,
  createOpenIssueSchedule,
  createSyncTelemetry,
} from "./sync-scheduler";

describe("createBackoff", () => {
  test("steps up on quiet cycles, resets on change or heat, and uses idle delay when inactive", () => {
    const backoff = createBackoff(LEGACY_POLICY.boardBackoffMs, LEGACY_POLICY.boardIdleMs);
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

describe("createBoardSchedule", () => {
  test("each board backs off on its own changes; a remote change sends it to the second step, heat to the first", () => {
    let now = 0;
    const schedule = createBoardSchedule(SYNC_POLICY, () => now);
    expect(schedule.due([1, 2])).toEqual([1, 2]);
    schedule.record([[1, false], [2, false]], true);
    expect(schedule.msUntilNext([1, 2])).toBe(10_000);
    now = 10_000;
    schedule.record([[1, true], [2, false]], true);
    now = 20_000;
    // Board 1 changed: back to 10s. Board 2 steps on to 20s.
    expect(schedule.due([1, 2])).toEqual([1]);
    expect(schedule.msUntilNext([2])).toBe(10_000);
    schedule.heat(true);
    expect(schedule.due([1, 2])).toEqual([1, 2]);
    schedule.record([[1, false], [2, false]], false);
    expect(schedule.msUntilNext([1, 2])).toBe(SYNC_POLICY.boardIdleMs);
  });

  test("the legacy policy syncs every board together on one backoff", () => {
    let now = 0;
    const schedule = createBoardSchedule(LEGACY_POLICY, () => now);
    schedule.record([[1, false], [2, true]], true);
    expect(schedule.msUntilNext([1, 2])).toBe(5_000);
    now = 5_000;
    expect(schedule.due([1, 2])).toEqual([1, 2]);
  });
});

test("a visible tab heats the boards when it returns, not when it switches its issue panel", () => {
  expect(connectHeats(SYNC_POLICY, { hadActive: false, lastActiveGoneAt: 0, now: 60_000 })).toBe(true);
  expect(connectHeats(SYNC_POLICY, { hadActive: true, lastActiveGoneAt: 0, now: 60_000 })).toBe(false);
  expect(connectHeats(SYNC_POLICY, { hadActive: false, lastActiveGoneAt: 55_000, now: 60_000 })).toBe(false);
  expect(connectHeats(LEGACY_POLICY, { hadActive: true, lastActiveGoneAt: 0, now: 60_000 })).toBe(true);
});

describe("createOpenIssueSchedule", () => {
  test("backs off quiet open issues, throttles remote-link reads to 60s, and heats on inbox wake", () => {
    let now = 1_000;
    const schedule = createOpenIssueSchedule(() => now, LEGACY_POLICY.openIssueBackoffMs, LEGACY_POLICY.remoteLinkCadenceMs);
    const open = new Set(["VB-1"]);

    expect(schedule.due(open)).toEqual([]);
    expect(schedule.msUntilNext(open)).toBe(5_000);

    now += 5_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false, readDue: true }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(10_000);

    now += 10_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false, readDue: false }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(20_000);

    now += 20_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false, readDue: false }]);
    schedule.record("VB-1", false, false);
    expect(schedule.msUntilNext(open)).toBe(45_000);

    // After 60s total from open, remote links become due on the next check.
    now += 45_000;
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: true, readDue: true }]);
    schedule.record("VB-1", false, true);

    // Immediate heat (e.g. InboxPulse wake) makes the open issue due right now.
    schedule.heat(undefined, true);
    expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false, readDue: false }]);
    schedule.record("VB-1", true, false);
    expect(schedule.msUntilNext(open)).toBe(5_000);

    // Closing the issue clears its schedule.
    expect(schedule.due(new Set())).toEqual([]);
  });
});

test("an open issue checked only locally (a board reads it) still has its own read due within the slowest step", () => {
  let now = 0;
  const schedule = createOpenIssueSchedule(() => now, SYNC_POLICY.openIssueBackoffMs, SYNC_POLICY.remoteLinkCadenceMs);
  const open = new Set(["VB-1"]);
  schedule.syncOpen(open);
  now = 5_000;
  expect(schedule.due(open)).toEqual([{ key: "VB-1", checkRemoteLinks: false, readDue: true }]);
  schedule.record("VB-1", false, false);
  const reads: number[] = [];
  while (now < 200_000) {
    now += schedule.msUntilNext(open);
    for (const { key, readDue } of schedule.due(open)) {
      if (readDue) reads.push(now);
      schedule.record(key, false, false, readDue);
    }
  }
  expect(reads.slice(1).map((at, i) => at - reads[i]!)).toEqual([45_000, 45_000, 45_000, 45_000]);
  expect(reads[0]).toBe(50_000);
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
