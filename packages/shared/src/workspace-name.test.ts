import { expect, test } from "bun:test";
import { siteWorkspaceName } from "./workspace-name";

test("a Jira site's workspace is named for the site, as Linear names one for its organization", () => {
  expect(siteWorkspaceName("https://contentstack.atlassian.net")).toBe("Contentstack");
  expect(siteWorkspaceName("acme.atlassian.net/jira")).toBe("Acme");
});
