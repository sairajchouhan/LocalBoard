---- MODULE mirror_freshness ----
\* Formal model of a tab's view following the server's mirror:
\*   1. A board-list refresh never moves the tab's revision cursor past an issue the tab did not get
\*      (apps/web/src/state/server-data.ts applyMirrorUpdate + readBoards, packages/shared/src/board-membership.ts
\*      rejoinBoards; qa-board-1).
\*   2. The app's own sprint write applies its own result to the board catalog instead of waiting for the
\*      server's "boards" push (apps/web/src/state/browser-outbox.ts answered, server-data.ts readBoards;
\*      qa-planning-4).
\*   3. A board-list refresh never moves the cursor past a change to a row it kept its own copy of. The shared
\*      event stream (web event-stream.ts) relays the leader's frames to every tab, and a hidden tab drops them
\*      (server-data.ts `delta`); a leader handoff wakes it with a hello, which re-reads the board list at the
\*      server's revision. Keeping that read's rows is what the cursor must account for (v-sync-R1).

EXTENDS Integers

CONSTANTS
  BUG_CURSOR_PASSES_ISSUE,    \* TRUE replays qa-board-1: the boards refresh moves the cursor to the list's revision
  BUG_CURSOR_PASSES_STALE_ROW,\* TRUE replays v-sync-R1: it does so over a row the tab still draws its own copy of
  BUG_OWN_WRITE_NOT_APPLIED   \* TRUE replays qa-planning-4: only the server's "boards" push may update the catalog

VARIABLES
  serverRev,      \* the server mirror's revision
  issueRev,       \* the revision that last changed the issue in the mirror (0: Jira has none)
  cursor,         \* the tab's mirrorRevision, sent as ?after=
  shownIssue,     \* the issue is in the tab's store
  shownRev,       \* the issue revision the tab draws (0: the tab has no copy of the issue)
  visible,        \* the tab is visible, so a relayed frame is applied rather than dropped
  listRead,       \* the tab has read the whole mirror for its board list
  sprintServer,   \* the server's sprint catalog: "active" | "closed"
  sprintClient,   \* the catalog the Sprints page draws
  notice,         \* "none" | "sent" | "lost": the server's "boards" push
  writeState      \* "idle" | "asked" | "answered": the app's own Complete sprint

vars == <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead,
          sprintServer, sprintClient, notice, writeState>>

Init ==
  /\ serverRev = 0
  /\ issueRev = 0
  /\ cursor = 0
  /\ shownIssue = FALSE
  /\ shownRev = 0
  /\ visible = TRUE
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
  /\ UNCHANGED <<cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* Any other mirror change: the board list can now be newer than the issue the tab lacks.
ServerChangesSomethingElse ==
  /\ serverRev < 2
  /\ serverRev' = serverRev + 1
  /\ UNCHANGED <<issueRev, cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* Another person renames the issue, or changes a field the tab draws.
ServerRenamesIssue ==
  /\ serverRev < 2
  /\ serverRev' = serverRev + 1
  /\ issueRev' = serverRev + 1
  /\ UNCHANGED <<cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* The leader relays the delta to every tab; only a visible tab applies it (server-data.ts `delta`).
FollowerAppliesFrame ==
  /\ visible
  /\ issueRev > shownRev
  /\ shownIssue' = TRUE
  /\ shownRev' = issueRev
  /\ UNCHANGED <<serverRev, issueRev, cursor, visible, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* A hidden tab keeps its own copy while the mirror moves on: the frame it got is dropped.
TabGoesHidden ==
  /\ visible
  /\ visible' = FALSE
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, listRead,
                 sprintServer, sprintClient, notice, writeState>>

TabShowsAgain ==
  /\ ~visible
  /\ visible' = TRUE
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* readBoards() read the whole mirror at `serverRev`: a "boards" push reaches even a hidden tab, and a hello after a
\* leader handoff re-reads the list. rejoinBoards adds only what a board the tab lacks holds, so an issue on a board
\* the tab already knows stays out, and one it already shows keeps the tab's own fields. The cursor must not pass
\* either revision.
ReadBoardList ==
  /\ ~listRead
  /\ listRead' = TRUE
  /\ cursor' = IF (shownIssue /\ BUG_CURSOR_PASSES_STALE_ROW) \/ (~shownIssue /\ BUG_CURSOR_PASSES_ISSUE)
              THEN serverRev ELSE cursor
  /\ UNCHANGED <<serverRev, issueRev, shownIssue, shownRev, visible,
                 sprintServer, sprintClient, notice, writeState>>

\* The property poll sends every change after the cursor.
PropertyPoll ==
  /\ shownIssue' = (shownIssue \/ (issueRev > 0 /\ issueRev > cursor))
  /\ shownRev' = IF issueRev > cursor THEN issueRev ELSE shownRev
  /\ cursor' = serverRev
  /\ UNCHANGED <<serverRev, issueRev, visible, listRead,
                 sprintServer, sprintClient, notice, writeState>>

\* --- 2. The app's own sprint write and the board catalog (qa-planning-4) ---

CompleteSprint ==
  /\ writeState = "idle"
  /\ sprintServer = "active"
  /\ writeState' = "asked"
  /\ sprintServer' = "closed"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead, sprintClient, notice>>

ServerPushesBoards ==
  /\ writeState = "asked"
  /\ notice = "none"
  /\ notice' = "sent"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, sprintClient, writeState>>

\* The push never reaches the tab: a hidden tab, a starved event stream, a catalog read Jira had not caught up with.
ServerPushLost ==
  /\ writeState = "asked"
  /\ notice = "none"
  /\ notice' = "lost"
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, sprintClient, writeState>>

ClientTakesPush ==
  /\ notice = "sent"
  /\ sprintClient' = sprintServer
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead,
                 sprintServer, notice, writeState>>

\* The app's own write answers: its result is applied here, so the catalog never waits for a push.
OwnWriteAnswered ==
  /\ writeState = "asked"
  /\ writeState' = "answered"
  /\ IF BUG_OWN_WRITE_NOT_APPLIED
     THEN UNCHANGED sprintClient
     ELSE (sprintClient' = sprintServer)
  /\ UNCHANGED <<serverRev, issueRev, cursor, shownIssue, shownRev, visible, listRead, sprintServer, notice>>

Done ==
  /\ listRead
  /\ shownIssue \/ issueRev = 0
  /\ shownRev = issueRev
  /\ cursor = serverRev
  /\ writeState \in {"idle", "answered"}
  /\ UNCHANGED vars

Next ==
  \/ ServerAddsIssue
  \/ ServerChangesSomethingElse
  \/ ServerRenamesIssue
  \/ FollowerAppliesFrame
  \/ TabGoesHidden
  \/ TabShowsAgain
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

\* Guards v-sync-R1: once the tab's cursor has passed a change to the issue, the tab draws that change. A title the
\* mirror has is never left out of an open page or board until a reload.
NeverPassesUnshownRow ==
  (issueRev > 0 /\ cursor >= issueRev) => shownRev = issueRev

\* Guards qa-planning-4: the app's own sprint write reaches the catalog it drew, with or without the server's push.
OwnWriteReachesCatalog ==
  (writeState = "answered") => sprintClient = sprintServer

====
