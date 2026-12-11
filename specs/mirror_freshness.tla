---- MODULE mirror_freshness ----
\* Formal model of a tab's view following the server's mirror:
\*   1. A board-list refresh never moves the tab's revision cursor past an issue the tab did not get
\*      (apps/web/src/state/server-data.ts applyMirrorUpdate + readBoards, packages/shared/src/board-membership.ts
\*      rejoinBoards; qa-board-1).
\*   2. The app's own sprint write applies its own result to the board catalog instead of waiting for the
\*      server's "boards" push (apps/web/src/state/browser-outbox.ts answered, server-data.ts readBoards;
\*      qa-planning-4).

EXTENDS Integers

CONSTANTS
  BUG_CURSOR_PASSES_ISSUE,   \* TRUE replays qa-board-1: the boards refresh moves the cursor to the list's revision
  BUG_OWN_WRITE_NOT_APPLIED  \* TRUE replays qa-planning-4: only the server's "boards" push may update the catalog

VARIABLES
  serverRev,      \* the server mirror's revision
  issueRev,       \* the revision that put the issue in the mirror
  cursor,         \* the tab's mirrorRevision, sent as ?after=
  shownIssue,     \* the issue is in the tab's store
  listRead,       \* the tab has read the whole mirror for its board list
  sprintServer,   \* the server's sprint catalog: "active" | "closed"
  sprintClient,   \* the catalog the Sprints page draws
  notice,         \* "none" | "sent" | "lost": the server's "boards" push
  writeState      \* "idle" | "asked" | "answered": the app's own Complete sprint

vars == <<serverRev, issueRev, cursor, shownIssue, listRead,
          sprintServer, sprintClient, notice, writeState>>

Init ==
  /\ serverRev = 0
  /\ issueRev = 0
  /\ cursor = 0
  /\ shownIssue = FALSE
  /\ listRead = FALSE
  /\ sprintServer = "active"
  /\ sprintClient = "active"
  /\ notice = "none"
  /\ writeState = "idle"

\* --- 1. A board-list refresh vs an issue the tab has not got (qa-board-1) ---

ServerAddsIssue ==
  /\ serverRev < 2
  /\ serverRev' = serverRev + 1
  /\ issueRev' = serverRev + 1
  /\ UNCHANGED <<cursor, shownIssue, listRead, sprintServer, sprintClient, notice, writeState>>

\* Any other mirror change: the board list can now be newer than the issue the tab lacks.
ServerChangesSomethingElse ==
  /\ serverRev < 2
  /\ serverRev' = serverRev + 1
  /\ UNCHANGED <<issueRev, cursor, shownIssue, listRead, sprintServer, sprintClient, notice, writeState>>

\* readBoards() read the whole mirror at `serverRev`; rejoinBoards adds only what a board the tab lacks holds, so an
\* issue on a board the tab already knows stays out of the tab. The cursor must not pass its revision.
ReadBoardList ==
  /\ ~listRead
  /\ listRead' = TRUE
  /\ cursor' = IF BUG_CURSOR_PASSES_ISSUE THEN serverRev ELSE cursor
  /\ UNCHANGED <<serverRev, issueRev, shownIssue, sprintServer, sprintClient, notice, writeState>>

\* The property poll sends every change after the cursor.
PropertyPoll ==
  /\ shownIssue' = (shownIssue \/ (issueRev > cursor))
  /\ cursor' = serverRev
  /\ UNCHANGED <<serverRev, issueRev, listRead, sprintServer, sprintClient, notice, writeState>>

\* --- 2. The app's own sprint write and the board catalog (qa-planning-4) ---

CompleteSprint ==
  /\ writeState = "idle"
  /\ sprintServer = "active"
  /\ writeState' = "asked"
  /\ sprintServer' = "closed"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, listRead, sprintClient, notice>>

ServerPushesBoards ==
  /\ writeState = "asked"
  /\ notice = "none"
  /\ notice' = "sent"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, listRead, sprintServer, sprintClient, writeState>>

\* The push never reaches the tab: a hidden tab, a starved event stream, a catalog read Jira had not caught up with.
ServerPushLost ==
  /\ writeState = "asked"
  /\ notice = "none"
  /\ notice' = "lost"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, listRead, sprintServer, sprintClient, writeState>>

ClientTakesPush ==
  /\ notice = "sent"
  /\ sprintClient' = sprintServer
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, listRead, sprintServer, notice, writeState>>

\* The app's own write answers: its result is applied here, so the catalog never waits for a push.
OwnWriteAnswered ==
  /\ writeState = "asked"
  /\ writeState' = "answered"
  /\ IF BUG_OWN_WRITE_NOT_APPLIED
     THEN UNCHANGED sprintClient
     ELSE (sprintClient' = sprintServer)
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, listRead, sprintServer, notice>>

Done ==
  /\ listRead
  /\ shownIssue \/ issueRev = 0
  /\ cursor = serverRev
  /\ writeState \in {"idle", "answered"}
  /\ UNCHANGED vars

Next ==
  \/ ServerAddsIssue
  \/ ServerChangesSomethingElse
  \/ ReadBoardList
  \/ PropertyPoll
  \/ CompleteSprint
  \/ ServerPushesBoards
  \/ ServerPushLost
  \/ ClientTakesPush
  \/ OwnWriteAnswered
  \/ Done

\* --- Invariants (promises to users) ---

\* Guards qa-board-1: once the tab's cursor has passed the issue's revision, the tab shows the issue.
NeverPassesUnshownIssue ==
  (issueRev > 0 /\ cursor >= issueRev) => shownIssue

\* Guards qa-planning-4: the app's own sprint write reaches the catalog it drew, with or without the server's push.
OwnWriteReachesCatalog ==
  (writeState = "answered") => sprintClient = sprintServer

====
