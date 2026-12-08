import { describe, expect, test } from "bun:test";
import { LEGACY_POLICY, SYNC_POLICY, type SyncPolicy } from "./sync-scheduler";
import {
  compare,
  HOUR,
  IDLE_HIDDEN_TAB,
  IDLE_NO_TAB,
  LATENCY_MS,
  simulate,
  WORKING,
  type Scenario,
} from "./sync-simulator";

const MIN = 60_000;

describe("an hour of background Jira and GitHub calls", () => {
  for (const scenario of [IDLE_NO_TAB, IDLE_HIDDEN_TAB, WORKING]) {
    test(`${scenario.name}: at least half fewer than before`, () => {
      const { before, after } = compare(scenario);
      expect(after.total).toBeLessThanOrEqual(before.total / 2);
      // The user's own reads are the same under either policy.
      expect(after.user).toEqual(before.user);
    });
  }

  test("working: every change made in Jira reaches the screen within 60s", () => {
    const { freshness } = simulate(SYNC_POLICY, WORKING);
    // 24 board changes, 4 on the open issue, and 2 on the open issue no board holds.
    expect(freshness.length).toBe(30);
    expect(Math.max(...freshness.map((f) => f.latency))).toBeLessThanOrEqual(60_000);
  });
});

/** A visible tab with `open` in its panel and nothing else happening, so every backoff reaches its longest step; then one change
 *  at each 1s offset of a window longer than the probes' 5 minutes, so it meets the cycles that run them too. Each request takes
 *  `LATENCY_MS` (1.5s); a full board sync (every 6h, or after the probe finds an issue gone) is outside this bound. */
function worstLatency(policy: SyncPolicy, key: string, open?: string, tab: Scenario["tab"] = [{ at: 0, state: "visible" }]) {
  const quiet: Scenario = {
    ...WORKING,
    tab,
    panel: [{ at: 0, key: open }],
    changes: [],
    notifications: [],
    writes: [],
  };
  let worst = 0;
  for (let offset = 0; offset < 330_000; offset += 1_000) {
    const at = HOUR + 20 * MIN + offset;
    const [change] = simulate(policy, quiet, [{ at, key }]).freshness;
    expect(change?.at).toBe(at);
    worst = Math.max(worst, change!.latency);
  }
  return worst;
}

describe("worst-case freshness with a visible tab, at every 1s offset", () => {
  test("a board issue", () => {
    expect(worstLatency(SYNC_POLICY, "A-500", "B-1")).toBeLessThanOrEqual(60_000);
    // The old 60s step plus a cycle's requests ran past a minute.
    expect(worstLatency(LEGACY_POLICY, "A-500", "B-1")).toBeGreaterThan(60_000);
  });
  test("the open issue, on a board", () => {
    expect(worstLatency(SYNC_POLICY, "A-1", "A-1")).toBeLessThanOrEqual(60_000);
  });
  test("the open issue, on no board", () => {
    expect(worstLatency(SYNC_POLICY, "X-1", "X-1")).toBeLessThanOrEqual(60_000);
  });
  test("a board issue, with the tab hidden for 9s every 37s", () => {
    // A board sync ending while the tab is hidden waits the no-tab delay; the tab's return within the grace brings it back.
    const flicks = [
      { at: 0, state: "visible" as const },
      ...Array.from({ length: 97 }, (_, i) => [
        { at: i * 37_000 + 20_000, state: "hidden" as const },
        { at: i * 37_000 + 29_000, state: "visible" as const },
      ]).flat(),
    ];
    expect(worstLatency(SYNC_POLICY, "A-500", "B-1", flicks)).toBeLessThanOrEqual(60_000);
  });
});

test("a tab turning visible catches up with one round trip", () => {
  const returning: Scenario = {
    ...IDLE_HIDDEN_TAB,
    tab: [
      { at: 0, state: "hidden" },
      { at: 12 * MIN, state: "visible" },
    ],
    // Just before the tab returns, long after the last idle poll.
    changes: [{ at: 12 * MIN - 100, key: "A-1" }],
  };
  const [change] = simulate(SYNC_POLICY, returning).freshness;
  expect(change!.seenAt).toBe(HOUR + 12 * MIN + LATENCY_MS);
});

test("the open issue a board holds still reads itself every 45s, so a delete or a move off the board shows within a minute", () => {
  const quiet: Scenario = { ...WORKING, panel: [{ at: 0, key: "A-1" }], changes: [], notifications: [], writes: [] };
  const reads = simulate(SYNC_POLICY, quiet).times.openIssueUpdated;
  const gaps = reads.slice(1).map((at, i) => at - reads[i]!);
  expect(reads.length).toBeGreaterThan(60);
  expect(Math.max(...gaps) + LATENCY_MS).toBeLessThanOrEqual(60_000);
});
