/** Jira's time tracking fields reach a changelog by their id, not by the name Jira's own UI gives them: the Activity and the
 *  inbox would otherwise say "set timeoriginalestimate to 3h". Every other field arrives named. */
const NAMES: Record<string, string> = {
  timeoriginalestimate: "original estimate",
  timeestimate: "remaining estimate",
  timespent: "time spent",
};

/** A changelog field's name as a reader knows it: Jira's own, or the real name behind a time tracking id. */
export const jiraFieldName = (field: string) => NAMES[field] ?? field;

/** How a field reads inside a sentence: a time tracking field takes an article ("set the original estimate to 3h"), as the
 *  app's own due date entry does; any other field reads by its name ("set story points to 5"). */
export const jiraFieldLabel = (name: string) => (Object.values(NAMES).includes(name) ? `the ${name}` : name);
