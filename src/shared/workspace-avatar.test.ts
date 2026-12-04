import { expect, test } from "bun:test";
import { linearInitials, siteWorkspaceName } from "./workspace-avatar";

test("a Jira site's workspace is named for the site, as Linear names one for its organization", () => {
  expect(siteWorkspaceName("https://contentstack.atlassian.net")).toBe("Contentstack");
  expect(siteWorkspaceName("acme.atlassian.net/jira")).toBe("Acme");
});

test("workspace initials follow Linear's rule", () => {
  expect(linearInitials("Contentstack")).toBe("CO");
  expect(linearInitials("Acme Labs")).toBe("AL");
  expect(linearInitials("Big Red Dog Co")).toBe("BDC");
});
