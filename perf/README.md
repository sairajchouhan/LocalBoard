# Desktop switching under load

Run these commands from the repo root with dependencies installed.

```sh
bun run perf:desktop 100000
bun run perf:desktop 100000 --explore
bun run perf:desktop 100000 --stress
bun run perf:desktop 120000 --many-boards
```

The first command runs the benchmark and prints JSON. The second opens the same seeded workspace for manual testing. Close the window to discard it. The default is 50,000 tickets across two boards. Pass a total of at least 100.

Stress mode runs 100 board switches and 900 issue switches in groups of 50 forward and 50 back. It uses 20 ms pauses instead of 300 ms, settles for five seconds, then measures renderer CPU over 15 idle seconds as a percentage of one core. Compare stress runs separately from the shorter benchmark.

Each run builds the minified web app and opens it in a fresh Electron profile. An in-memory API supplies deterministic issues, descriptions, labels, and assignees. The benchmark runs without a server or Jira credentials. It isolates renderer costs and excludes live sync, network delays, and the packaged app's main process.

Leave the window in front during an automated run. After the full issue count loads, the benchmark switches boards ten times, opens the first issue, steps forward six times with J, then back six times with K. It checks the target title and waits for the activity placeholder to disappear. Escape and J must then focus the next card with a single selection.

Each timing ends one animation frame after the destination appears. The summary gives median and maximum elapsed milliseconds and mean renderer CPU milliseconds per action. The memory figures sample the renderer working set in MiB. They exclude other processes and can miss short spikes. Compare several fresh runs at the same ticket count.

With `--many-boards`, tickets are split evenly across 12 boards. Two laps visit each board once per lap with a 250 ms pause after each switch. The report includes the renderer working set and DOM element count five seconds after the last switch. Combine with `--explore` for manual testing.

## Whole desktop startup

Run `bun run profile:startup --issues 100000 --seconds 35` in Rex for a fresh desktop shell, Bun backend and synthetic Jira. This exercises a cold sync on one board. The fixture supports issue paging and empty enrichment results. It does not simulate a real inbox, sprint history or pull requests.

The profile directory contains separate Electron and server process samples. Align them by `unixMs` and compare the same PID across samples. For one-core CPU percent, divide the change in cumulative CPU seconds by elapsed wall seconds and multiply by 100. Working sets share pages, so adding them overstates physical memory. The run includes profiler overhead, and syncing or enrichment may still be active at the last sample.

# Browser performance harness

Run with Bun from this checkout, with dependencies already installed:

```sh
bun perf/vitals.ts --url http://127.0.0.1:3061 --cpu 1 --runs 2 --out /absolute/report.json
```

Omit `--cpu` to run both 1x and 4x. Each iteration uses a fresh Chromium context for cold, then returns to the first board and reloads with local persistence retained for warm. Both have HTTP cache disabled by Playwright routing. The harness requires `/api/client` to report `writable: false`, blocks all page non-GET requests to `*.atlassian.net`, fails on other page non-read requests, and blocks service workers. It never sends Jira mutations. It polls mirror properties for zero pending enrichment and ten seconds of unchanged data before launching Chromium. Two boards and at least 21 distinct navigable issues are required. No app source instrumentation or mocking is used.

## Scenario

1440×900 viewport. CPU throttling via CDP. Focus the first issue; j 25 times, k 25 times; assert at least 21 distinct issue keys. Enter/Escape opens/closes detail. Switch to the second board, Meta+K open/type “Switch”/close, F filter open/close. Toggle board and list layouts locally with Meta+B; scroll every overflowing container in the visible layout to its end over 90 rAF frames each. Fail if no overflowing container exists. No edits, creates, deletes, comments or status changes.

## Metrics

- LCP/FCP before first input; TTFB from navigation timing. Initial board readiness is first issue DOM plus two animation frames. TBT sums long-task excess over 50ms from FCP to that readiness cutoff. CLS uses session windows over the scenario.
- Event Timing entries have durationThreshold 16ms; group by interactionId using maximum duration. INP-proxy p98 is censored synthetic data, not field INP.
- Every action records latency from automation start through a DOM/URL assertion and two animation frames, plus React commits and rendered-fiber estimate within that interval. A 60ms observer-delivery wait is excluded. Playwright overhead and frame alignment remain included.
- The injected DevTools hook counts commits and traverses the committed fiber tree. Rendered-fiber estimate counts PerformedWork flags on fibers not reused by identity from the previous tree. This React internal-flag estimate adds traversal overhead, is not CPU duration or an exact invocation count, and excludes aborted work.
- Scroll frame p95 uses actual scroll rAF deltas pooled across board/list within a session. Script `transferSize` comes from Resource Timing, with encoded size retained alongside it. HTTP caching is disabled in both cache groups by the required route guard.
- Raw observer entries, interactions, selected issue keys, errors, footer text, blocked requests, scroll positions, resource sizes, mirror progress and runtime versions are saved. Markdown gives nearest-rank median/p95 over run-level values. A p95 of p95s is not a pooled percentile.

## Company A/B driver

