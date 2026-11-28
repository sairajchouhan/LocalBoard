/** Orders Jira priority names from most urgent to least urgent. Unknown and absent names sort last. */
export const priorityRank = (p?: string) =>
  /highest|critical|showstopper|blocker|urgent/i.test(p ?? "")
    ? 0
    : /high|major/i.test(p ?? "")
      ? 1
      : /normal|medium/i.test(p ?? "")
        ? 2
        : /low|minor/i.test(p ?? "")
          ? 3
          : 4;
