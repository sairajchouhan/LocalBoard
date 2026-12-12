import { afterEach, expect, test } from "bun:test";
import { finishKeyboardAction, hasPendingKeyboardAction, startKeyboardAction } from "./keyboard-timing";

afterEach(() => {
  for (const action of ["open-issue", "open-palette"] as const) {
    finishKeyboardAction(action);
    performance.clearMarks(`kb:${action}:start`);
    performance.clearMarks(`kb:${action}:end`);
    performance.clearMeasures(`kb:${action}`);
  }
  performance.clearMarks("unrelated");
  performance.clearMeasures("unrelated");
});

test("repeated starts and completions retain only the latest entries", () => {
  for (let iteration = 0; iteration < 40; iteration++) {
    const previous = performance.getEntriesByName("kb:open-issue", "measure");
    startKeyboardAction("open-issue", 0);
    startKeyboardAction("open-issue", 1);

    const starts = performance.getEntriesByName("kb:open-issue:start", "mark");
    expect(starts).toHaveLength(1);
    expect(starts[0]!.startTime).toBe(1);
    expect(performance.getEntriesByName("kb:open-issue", "measure")).toEqual(previous);
    expect(hasPendingKeyboardAction("open-issue")).toBe(true);

    const duration = finishKeyboardAction("open-issue");
    const ends = performance.getEntriesByName("kb:open-issue:end", "mark");
    const measures = performance.getEntriesByName("kb:open-issue", "measure");
    expect(ends).toHaveLength(1);
    expect(measures).toHaveLength(1);
    expect(measures[0]!.startTime).toBe(1);
    expect(duration).toBe(measures[0]!.duration);
    expect(ends[0]!.startTime).toBe(1 + duration!);
    expect(hasPendingKeyboardAction("open-issue")).toBe(false);
    expect(finishKeyboardAction("open-issue")).toBeUndefined();
    expect(performance.getEntriesByName("kb:open-issue", "measure")).toEqual(measures);
  }
});

test("replacing an action leaves other actions and unrelated entries intact", () => {
  performance.mark("unrelated");
  performance.measure("unrelated", { start: 0, end: 1 });
  startKeyboardAction("open-palette", 0);
  finishKeyboardAction("open-palette");
  const paletteEntries = [
    ...performance.getEntriesByName("kb:open-palette:start"),
    ...performance.getEntriesByName("kb:open-palette:end"),
    ...performance.getEntriesByName("kb:open-palette"),
  ];
  const unrelatedEntries = performance.getEntriesByName("unrelated");
  startKeyboardAction("open-palette", 1);

  for (let iteration = 0; iteration < 3; iteration++) {
    startKeyboardAction("open-issue", 0);
    finishKeyboardAction("open-issue");
  }

  expect(performance.getEntriesByName("kb:open-palette:start")).toHaveLength(1);
  expect(performance.getEntriesByName("kb:open-palette:end")).toEqual([paletteEntries[1]!]);
  expect(performance.getEntriesByName("kb:open-palette")).toEqual([paletteEntries[2]!]);
  expect(hasPendingKeyboardAction("open-palette")).toBe(true);
  expect(performance.getEntriesByName("unrelated")).toEqual(unrelatedEntries);
});
