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
