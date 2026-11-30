import { expect, test } from "bun:test";
import { sidebarOrder } from "./sidebar-order";

test("sidebar ordering skips stale and duplicate ids and appends new spaces and views", () => {
  const spaces = [{ id: 4 }, { id: 7 }, { id: 9 }];
  expect(sidebarOrder(spaces, ["7", "1", "7", "4"]).map(space => space.id)).toEqual([7, 4, 9]);
  const views = [{ id: "first" }, { id: "second" }];
  expect(sidebarOrder(views, ["second"]).map(view => view.id)).toEqual(["second", "first"]);
});
