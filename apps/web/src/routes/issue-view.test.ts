import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The user's decision (2026-12-11) on the Jira-only Issue type row: keep it, below the Labels and Epic rows (Linear has no issue
// type at all, so its 4th properties row is the cycle). The rail's wide layout orders rows by document order and its narrow
// (<820px) wrapped layout orders the same pills with CSS `order`, so both are asserted here. The surfaces are markup and CSS,
// which no unit harness renders; like apps/desktop's menu test, this reads them as text.
const view = readFileSync(join(import.meta.dir, "issue-view.tsx"), "utf8");
const composer = readFileSync(join(import.meta.dir, "../features/issue/personal-controls.tsx"), "utf8");
const css = readFileSync(join(import.meta.dir, "../index.css"), "utf8");

const rail = view.slice(view.indexOf("function Properties({ issue }"), view.indexOf("const descriptionPorts"));
const row = (needle: string) => {
  const index = rail.indexOf(needle);
  expect([needle, index > -1]).toEqual([needle, true]);
  return index;
};

test("the detail rail keeps the Issue type row and draws it below the Labels and Epic rows", () => {
  const type = row('id="prop-type"');
  expect(row('id="prop-status"')).toBeLessThan(type);
  expect(row('id="prop-assignee"')).toBeLessThan(type);
  expect(row('name="Labels"')).toBeLessThan(type);
  expect(row('id="prop-labels"')).toBeLessThan(type);
  expect(row('name="Epic"')).toBeLessThan(type);
});

test("the narrow (800px) wrapped properties layout puts the Issue type pill below the Labels and Epic pills", () => {
  const start = css.indexOf("@container issue-detail (width < 820px)");
  const narrow = css.slice(css.indexOf("{", start) + 1, css.indexOf("/* RAJ-65 composer", start));
  const orderOf = (id: string) => {
    for (const rule of narrow.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (rule[1]!.includes(`#${id}`)) {
        const order = /order:\s*(\d+)/.exec(rule[2]!);
        if (order) return Number(order[1]);
      }
    return undefined;
  };
  const type = orderOf("prop-type");
  expect(type).toBeNumber();
  for (const earlier of ["prop-assignee", "prop-due", "prop-milestone", "prop-labels", "prop-estimate", "prop-sprint"]) {
    const order = orderOf(earlier);
    expect([earlier, order]).toEqual([earlier, expect.any(Number)]);
    expect(order).toBeLessThan(type!);
  }
});

test("the composer's Issue type chip also sits after its Epic and Labels chips", () => {
  const start = composer.indexOf("data-create-properties");
  const chips = composer.slice(start, composer.indexOf("<ComposerMore", start));
  const chip = (label: string) => chips.indexOf(`label="${label}"`);
  const type = chip("Issue type");
  expect(chip("Epic")).toBeGreaterThan(-1);
  expect(chip("Labels")).toBeGreaterThan(-1);
  expect(chip("Epic")).toBeLessThan(type);
  expect(chip("Labels")).toBeLessThan(type);
});
