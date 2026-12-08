---
name: verify-sync-and-inbox
description: Formally verify changes to better-jira's sync protocol (stale full-record reads, durable server writes, lost-answer uploads, draft-upload cleaner) and inbox read/unread marks (offline/NoAnswer retry, reload recovery, delete undo) using TLA+ and TLC. Use whenever editing outbox, local-edits, local-data, jira-sync, server-data, draft-uploads, jira-media, jira-writes uploads, inbox-store, or inbox.ts.
---

# Verify sync protocol and inbox marks

This skill checks three TLA+ models in `specs/` with TLC (`tla2tools.jar` v1.7.4) so concurrent interleavings, retries, reloads, and undo races cannot regress past fixes.

## Covered files and functions

The server-owned-write migration removes browser tab claiming. Check the journal model and the remaining sync actions against the current code before changing their guards.

- `specs/sync_protocol.tla` + `specs/sync_protocol.cfg` + `specs/sync_protocol.view.mjs`
  - `apps/web/src/state/server-data.ts`: `fetchFull`, `preloadFull` (`writesAnswered(key) !== since` stale-read retry guard; commit `a0a7477c`)
  - `apps/web/src/state/local-edits.ts`: `answeredWrites`, `writesAnswered`, `adoptJira` (including fast-return `answeredWrites` bump; commit `bf0c71c8`), `mergeFull`, `retainPendingOps` (split-create rekey ownership; commit `dd3719a0`)
  - `apps/web/src/state/jira-sync.ts`: server-receipt recovery, `rekey` (`retainPendingOps`)
  - `apps/web/src/state/jira-media.ts` and `apps/web/src/state/outbox.ts`: `postAttachment`, `prepareOps`, `NoAnswer` retry handling (commit `83c69811`), split-create `settleAfterUpload`
  - `apps/server/src/jira-writes.ts`: `fastReturn` (commit `bf0c71c8`), `uploadAttachment` + `writeLedger` idempotent replay and `found` flag
  - `apps/web/src/features/issue/draft-uploads.ts`: `trackDraftUpload`, `cleanDraftUploads` (skip held and `found` files; commits `88f44ba6`, `9bb41d31`)
- `specs/write_journal.tla` + `specs/write_journal.cfg` + `specs/write_journal.view.mjs`
  - `apps/server/src/write-journal.ts`: commit before ACK, retain pending upload bytes, retry through the durable ledger after process death.
  - `apps/server/src/user-state.ts`: account-scoped receipt migration into durable storage.
- `specs/inbox_marks.tla` + `specs/inbox_marks.cfg` + `specs/inbox_marks.view.mjs`
  - `apps/web/src/state/inbox-store.ts`: `markRead`, `applyConfirmedRead` (commit `bc38eacb`), `reach`, `restoreLocal`, `tidyLocal`, `resumeWrites`, `editPending` (commits `8a43e557`, `fbe2c7ea`, `6e330b6b`)
  - `apps/web/src/features/inbox/inbox.ts`: `send`, `leaving` on `pagehide`
  - `apps/server/src/notifications.ts`: `mark`, `NoAnswer`, `firstPage`, `writing`, `kept` warm first-page cache (commits `67867ac4`, `a6856cc8`)

## Properties verified

- `AcceptedStillDurable`: an acknowledged job has a committed server record.
- `NoDuplicateMutation`: a crash after Jira applies a create is reconciled through the durable intent.
- `PendingUploadHasBytes`: an unfinished acknowledged upload retains its bytes.

- `NoStaleReadRegression`: A slow `fetchFull` started before any write (full or fast-return) answered never overwrites the shown issue with Jira's older copy (harm: user's saved image or edit vanishes on load).
- `LostAnswerNeverRefusedOrDuplicated`: A file upload Jira accepted before the answer was lost is never rolled back as refused and never creates two Jira attachments on retry (harm: duplicate files or lost image).
- `CleanerNeverDeletesHeldFile`: `cleanDraftUploads` never deletes a file still referenced by a draft, document, unsent change, or matched by `found` (harm: user's live image deleted from Jira).
- `SplitCreateKeepsPendingFiles`: After a split create rekeys from its app key to Jira's key while composer files are still uploading, a poll or reload never wipes or drops the pending attachments (harm: composer files vanish or are permanently lost mid-upload).
- `NoStrandedReadMark`: Once no inbox write is in flight or pending, no local read override remains (harm: unread badge and row state stay permanently wrong).
- `PendingMarkMatchesLocal`: While an inbox mark is pending across offline or reload, the shown local state matches the pending target (harm: mark flickers back to unread).
- `NoAnswerNeverDropsMark`: A `503 NoAnswer` from Jira's notification gateway never drops or rolls back an unconfirmed mark (harm: offline read/unread action silently lost).
- `ConfirmedMarkNeverSnapsBack`: Once Jira accepts a read/unread mark, cached feed state matches Jira even if the follow-up feed refetch fails (harm: row snaps back to stale unread/read state).
- `KeptPageNeverPredatesWrite`: A slow server `firstPage()` started before `writing()` settles never stores a pre-write unread page into the warm `kept` cache (harm: a newly opened tab renders stale unread rows after a mark already landed).

## Scope and bounds

- Single issue, single upload client id, single inbox notification group, versions bounded to `0..2`, one active browser; the journal model contains one request and up to two Jira mutations.
- Proves ordering and interleaving properties inside the modeled transitions, not prose parsing, UI layout, or multi-issue cross-links.

## How to run

1. Check whether your change touches any file in **Covered files and functions**:
   Use `jj diff --summary` in a colocated checkout, or `git diff --name-only HEAD` in a Git worktree.
2. Run all models and verify every historical bug replay still fails TLC:
   `bun run verify:models --prove-bugs`
3. Read every result (and inspect any counterexample path or state graph) with the `/statechart` skill, passing the matching `specs/*.tla`, `specs/*.cfg`, and `specs/*.view.mjs`.

## Telling a real bug from a model drift

- If an invariant fails, replay the `/statechart` shortest counterexample step by step against the real TypeScript code (or a Playwright e2e test).
- If the real code exhibits the failure, fix the code and never weaken the invariant.
- If you intentionally changed the protocol, update the matching `.tla` action and `.view.mjs` label, confirm the invariants still hold and every `BUG_*` variant still fails `--prove-bugs`, and only then update the sync commit above.
