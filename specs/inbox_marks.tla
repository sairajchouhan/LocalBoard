---- MODULE inbox_marks ----
\* Formal model of better-jira's inbox read/unread marks, offline and NoAnswer retry,
\* page reload recovery, and delete/snooze undo interaction.
\* Covers apps/web/src/state/inbox-store.ts (markRead, reach, restoreLocal, tidyLocal, resumeWrites)
\* and apps/web/src/features/inbox/inbox.ts (send, leaving on pagehide).
\* Guards commits 8a43e557, fbe2c7ea, and 6e330b6b.

EXTENDS Integers

CONSTANTS
  BUG_NO_ANSWER_ROLLS_BACK,   \* TRUE replays pre-8a43e557: 503 NoAnswer rejects and rolls back local mark
  BUG_UNDO_RESTORES_READ,     \* TRUE replays pre-6e330b6b: undo of delete restores stale read mark after write settled
  BUG_NO_CONFIRMED_PATCH,     \* TRUE replays pre-bc38eacb: failed refetch after confirmed write snaps cached feed back
  BUG_KEPT_STALE_AFTER_WRITE  \* TRUE replays notifications.ts without `writes` version check before `kept.set`

VARIABLES
  jiraRead,        \* BOOLEAN: Jira's stored read state for the group
  cachedFeedRead,  \* BOOLEAN: cached feed-all/queryClient read state for the group
  localRead,       \* "none" | "read" | "unread": optimistic override in localStorage["local"]
  pendingRead,     \* "none" | "read" | "unread": durable entry in localStorage["pending"]
  inFlight,        \* "none" | "read" | "unread": markRead write currently running
  deleted,         \* BOOLEAN: row deleted locally
  undoCaptured,    \* "none" | "read" | "unread": read override captured when Delete was pushed to undo stack
  undoAvailable,   \* BOOLEAN: delete undo entry is on the stack
  net,             \* "online" | "no_answer" | "offline"
  rolledBackOnNoAnswer, \* BOOLEAN: TRUE only if a 503 NoAnswer rolled back an unconfirmed mark
  serverWrites,    \* 0..1: notifications.ts `writes` generation bumped by writing()
  keptPage,        \* "empty" | "stale_unread" | "fresh_read": notifications.ts `kept` warm first page
  serverReadState, \* "idle" | "in_flight" | "done": concurrent notifications.ts firstPage()
  serverReadAt     \* 0..1: `writes` snapshot captured when firstPage() began

vars == <<
  jiraRead, cachedFeedRead, localRead, pendingRead, inFlight,
  deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer,
  serverWrites, keptPage, serverReadState, serverReadAt
>>

BoolToMark(b) == IF b THEN "read" ELSE "unread"

Init ==
  /\ jiraRead = FALSE
  /\ cachedFeedRead = FALSE
  /\ localRead = "none"
  /\ pendingRead = "none"
  /\ inFlight = "none"
  /\ deleted = FALSE
  /\ undoCaptured = "none"
  /\ undoAvailable = FALSE
  /\ net = "online"
  /\ rolledBackOnNoAnswer = FALSE
  /\ serverWrites = 0
  /\ keptPage = "empty"
  /\ serverReadState = "idle"
  /\ serverReadAt = 0

SetNetworkOffline ==
  /\ net # "offline"
  /\ net' = "offline"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, deleted, undoCaptured, undoAvailable, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

SetNetworkNoAnswer ==
  /\ net # "no_answer"
  /\ net' = "no_answer"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, deleted, undoCaptured, undoAvailable, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

SetNetworkOnline ==
  /\ net # "online"
  /\ net' = "online"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, deleted, undoCaptured, undoAvailable, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

UserMarksRead ==
  /\ ~deleted
  /\ inFlight = "none"
  /\ pendingRead = "none"
  /\ ~jiraRead
  /\ localRead' = "read"
  /\ pendingRead' = "read"
  /\ inFlight' = "read"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

UserDeletesRow ==
  /\ ~deleted
  /\ deleted' = TRUE
  /\ undoCaptured' = localRead
  /\ undoAvailable' = TRUE
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

\* Server notifications.ts firstPage() begins reading Jira's unread page before a write lands.
StartServerFirstPage ==
  /\ serverReadState = "idle"
  /\ ~jiraRead
  /\ serverReadState' = "in_flight"
  /\ serverReadAt' = serverWrites
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, keptPage>>

\* Server notifications.ts firstPage() finishes and writes to `kept` only if `writes` did not move.
FinishServerFirstPage ==
  /\ serverReadState = "in_flight"
  /\ serverReadState' = "done"
  /\ IF BUG_KEPT_STALE_AFTER_WRITE \/ serverReadAt = serverWrites
     THEN keptPage' = "stale_unread"
     ELSE UNCHANGED keptPage
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, inFlight, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, serverReadAt>>

\* Write lands in Jira when online and follow-up feed refetch succeeds; writing() bumps serverWrites and clears keptPage.
SendSucceeds ==
  /\ inFlight # "none"
  /\ net = "online"
  /\ jiraRead' = (inFlight = "read")
  /\ cachedFeedRead' = (inFlight = "read")
  /\ inFlight' = "none"
  /\ pendingRead' = "none"
  /\ localRead' = "none"
  /\ serverWrites' = 1
  /\ keptPage' = "fresh_read"
  /\ UNCHANGED <<deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverReadState, serverReadAt>>

\* Write lands in Jira when online, then follow-up invalidateQueries refetch fails (transient drop).
\* applyConfirmedRead (bc38eacb) patches cachedFeedRead before invalidation so the row never snaps back.
SendSucceedsRefetchFails ==
  /\ inFlight # "none"
  /\ net = "online"
  /\ jiraRead' = (inFlight = "read")
  /\ cachedFeedRead' = IF BUG_NO_CONFIRMED_PATCH THEN cachedFeedRead ELSE (inFlight = "read")
  /\ inFlight' = "none"
  /\ pendingRead' = "none"
  /\ localRead' = "none"
  /\ serverWrites' = 1
  /\ keptPage' = "empty"
  /\ UNCHANGED <<deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverReadState, serverReadAt>>

\* Server answers 503 NoAnswer (Jira gateway unreachable or timed out)
SendGetsNoAnswer ==
  /\ inFlight # "none"
  /\ net = "no_answer"
  /\ IF BUG_NO_ANSWER_ROLLS_BACK
     THEN \* Pre-8a43e557 bug: treated as refusal and cleared localRead + pendingRead
       /\ inFlight' = "none"
       /\ pendingRead' = "none"
       /\ localRead' = "none"
       /\ rolledBackOnNoAnswer' = TRUE
     ELSE \* reach() catches NoAnswer, waits for reconnect, keeps localRead + pendingRead
       /\ UNCHANGED <<inFlight, pendingRead, localRead, rolledBackOnNoAnswer>>
  /\ UNCHANGED <<jiraRead, cachedFeedRead, deleted, undoCaptured, undoAvailable, net, serverWrites, keptPage, serverReadState, serverReadAt>>

\* Jira explicitly refuses (502 / 4xx): rolled back cleanly
SendRefusedByJira ==
  /\ inFlight # "none"
  /\ net = "online"
  /\ inFlight' = "none"
  /\ pendingRead' = "none"
  /\ localRead' = "none"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

\* Browser reloads mid-write or while waiting offline: pagehide keeps pendingRead + localRead, next load calls resumeWrites
PageReload ==
  /\ inFlight # "none"
  /\ inFlight' = "none"
  /\ UNCHANGED <<jiraRead, cachedFeedRead, localRead, pendingRead, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

ResumeWritesOnBoot ==
  /\ inFlight = "none"
  /\ pendingRead # "none"
  /\ inFlight' = pendingRead
  /\ localRead' = pendingRead
  /\ UNCHANGED <<jiraRead, cachedFeedRead, pendingRead, deleted, undoCaptured, undoAvailable, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

\* User presses Z to undo delete; restoreLocal strips read/group so an old read mark never resurrects
UndoDelete ==
  /\ undoAvailable
  /\ deleted' = FALSE
  /\ undoAvailable' = FALSE
  /\ IF BUG_UNDO_RESTORES_READ
     THEN localRead' = undoCaptured
     ELSE localRead' = localRead
  /\ UNCHANGED <<jiraRead, cachedFeedRead, pendingRead, inFlight, undoCaptured, net, rolledBackOnNoAnswer, serverWrites, keptPage, serverReadState, serverReadAt>>

Done ==
  /\ inFlight = "none"
  /\ pendingRead = "none"
  /\ ~undoAvailable
  /\ serverReadState \in {"idle", "done"}
  /\ UNCHANGED vars

Next ==
  \/ SetNetworkOffline
  \/ SetNetworkNoAnswer
  \/ SetNetworkOnline
  \/ UserMarksRead
  \/ UserDeletesRow
  \/ StartServerFirstPage
  \/ FinishServerFirstPage
  \/ SendSucceeds
  \/ SendSucceedsRefetchFails
  \/ SendGetsNoAnswer
  \/ SendRefusedByJira
  \/ PageReload
  \/ ResumeWritesOnBoot
  \/ UndoDelete
  \/ Done

\* --- Invariants (promises to users) ---

\* Guards 6e330b6b: a local read override never outlives its write (otherwise unread counts stay wrong forever).
NoStrandedReadMark ==
  (inFlight = "none" /\ pendingRead = "none") => (localRead = "none")

\* Guards 8a43e557 & fbe2c7ea: while offline or on NoAnswer, a pending mark stays shown and pending until settled.
PendingMarkMatchesLocal ==
  (pendingRead # "none") => (localRead = pendingRead)

\* Guards 8a43e557: a 503 NoAnswer never rolls back an unconfirmed mark to Jira's stale unread state.
NoAnswerNeverDropsMark ==
  ~rolledBackOnNoAnswer

\* Guards bc38eacb: once a write settles, cached feed state matches Jira even when the follow-up refetch fails.
ConfirmedMarkNeverSnapsBack ==
  (inFlight = "none" /\ pendingRead = "none" /\ localRead = "none") => (cachedFeedRead = jiraRead)

\* Guards notifications.ts writing()/firstPage() (67867ac4, a6856cc8): a slow firstPage() started before a write never populates `kept` with stale unread data.
KeptPageNeverPredatesWrite ==
  jiraRead => (keptPage # "stale_unread")

====
