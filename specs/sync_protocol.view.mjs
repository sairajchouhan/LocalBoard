export const title = "better-jira sync protocol (stale reads, lost-answer uploads, description base)";

export const state = (v) => ({
  ReadWrite:
    v.tabLocalEdit
      ? "Local v2 pending"
      : v.readState === "in_flight"
        ? `Reading v${v.readSnapVer} (shown v${v.tabShown}, Jira v${v.jiraVer})`
        : `Shown v${v.tabShown}, Jira v${v.jiraVer}`,
  Upload:
    v.uploadState === "none"
      ? "No upload"
      : `${v.uploadState}${v.fileHeld ? " (held)" : " (free)"} [${v.jiraAttachments} in Jira]`,
  SplitCreate:
    v.splitState === "none"
      ? "None"
      : `${v.splitState}${v.splitFileLost ? " (LOST)" : v.splitFileOwned ? " (owned)" : ""}`,
  Description:
    `shown ${v.descShown}, Jira ${v.descJira}${v.descRewritten ? " (rewritten)" : ""}` +
    (v.descQueued ? `, edit from ${v.descBase} queued` : "") +
    (v.descConflict ? " (CONFLICT)" : ""),
});

export const step = (action) => {
  const labels = {
    StartFullRead: "start full issue read",
    WriteAnswersV1: "Jira answers write v1",
    FastWriteAnswersV1: "Jira fast-returns write v1",
    CompleteFullRead: "full issue read returns",
    LocalEditV2: "user edits locally to v2",
    PlaceAndStartUpload: "place file and start upload",
    UploadAnsweredOk: "Jira answers upload",
    UploadLostAnswer: "Jira takes file, answer lost",
    RetryLostUploadViaLedger: "retry matches file in ledger",
    UserRemovesFileFromDraft: "user removes file from draft",
    CleanerRuns: "draft-upload cleaner runs",
    StartSplitCreate: "start split create with file",
    RekeySplitCreate: "rekey split create while file uploads",
    PollOrReloadDuringSplitUpload: "poll or reload during split upload",
    FinishSplitUpload: "split file upload settles",
    EditDescription: "user edits the description",
    SendDescription: "Jira takes the description",
    RefuseDescription: "Jira refuses the base",
    Done: "settled",
  };
  return labels[action] ?? action;
};

export const group = (v) =>
  v.uploadState === "refused" || v.splitFileLost || v.descConflict ? "error" : "active";

export const colors = { active: "blue", done: "teal", error: "pink" };
