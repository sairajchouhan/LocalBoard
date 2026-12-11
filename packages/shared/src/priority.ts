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

/** Jira's default scheme calls its top priority "Highest"; Linear calls it "Urgent" (the inbox names it that already).
 *  Every other name is Jira's: a custom scheme keeps its own words. */
export const priorityLabel = (name: string) => (/^highest$/i.test(name) ? "Urgent" : name);
