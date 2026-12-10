import { expect, test } from "bun:test";
import { activityLine } from "./notification-activity";

test("an activity line names the actor once", () => {
  expect(activityLine({ actor: "Sairaj Chouhan", message: "Sairaj Chouhan commented on a task" })).toBe(
    "Sairaj Chouhan commented on a task",
  );
  expect(activityLine({ actor: "Sam", message: "edited the page" })).toBe("Sam edited the page");
  expect(activityLine({ actor: "Sam", message: "Samantha commented on a task" })).toBe("Sam Samantha commented on a task");
  expect(activityLine({ actor: "", message: "You have 1 overdue item" })).toBe("You have 1 overdue item");
});
