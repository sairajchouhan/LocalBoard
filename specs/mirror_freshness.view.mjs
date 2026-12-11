export const title = "better-jira mirror freshness (cursor, own write)";

export const state = (v) => ({
  Mirror:
    `${v.shownIssue ? `shows the issue at rev ${v.shownRev}` : "lacks the issue"} (mirror rev ${v.issueRev}, ` +
    `cursor ${v.cursor} of ${v.serverRev}, ${v.visible ? "visible" : "hidden"}` +
    `${v.listRead ? ", board list read" : ""})`,
  Catalog:
    `server ${v.sprintServer}, page ${v.sprintClient}` +
    (v.notice === "none" ? "" : `, push ${v.notice}`) +
    (v.writeState === "idle" ? "" : `, own write ${v.writeState}`),
});

export const step = (action) => {
  const labels = {
    ServerAddsIssue: "another person's new issue reaches the mirror",
    ServerChangesSomethingElse: "another mirror change lands",
    ServerRenamesIssue: "another person renames the issue in the mirror",
    FollowerAppliesFrame: "a visible tab applies the relayed delta",
    TabGoesHidden: "the tab goes hidden",
    TabShowsAgain: "the tab is visible again",
    ReadBoardList: "read the board list (and the whole mirror)",
    PropertyPoll: "property poll at the cursor",
    CompleteSprint: "user completes the sprint",
    ServerPushesBoards: "server pushes the board catalog",
    ServerPushLost: "the board push never arrives",
    ClientTakesPush: "tab reads the catalog on the push",
    OwnWriteAnswered: "the app's own write answers",
    Done: "settled",
  };
  return labels[action] ?? action;
};

export const group = (v) =>
  (v.issueRev > 0 && v.cursor >= v.issueRev && (!v.shownIssue || v.shownRev !== v.issueRev)) ||
  (v.writeState === "answered" && v.sprintClient !== v.sprintServer)
    ? "error"
    : "active";

export const colors = { active: "blue", done: "teal", error: "pink" };
