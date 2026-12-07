# How LocalBoard runs

LocalBoard has one Bun server. Browser and Desktop use the same HTTP API, profiles and SQLite data. The CLI starts or discovers that server. Tauri supplies a native window and notifications around the compiled Bun sidecar. There is no second Desktop backend.

```mermaid
flowchart LR
  CLI[CLI launcher] --> Server[Bun server]
  Browser[Browser] --> Server
  Desktop[Tauri Desktop] --> Server
  Server --> Profiles[Profile runtimes]
  Profiles --> Durable[user.db: views, preferences, write journal, receipts]
  Profiles --> Cache[cache.db: Jira mirror and derived caches]
  Profiles <--> Jira[Jira / Atlassian]
```

## Opening a board

Source development, the installed CLI and Desktop use the same `startOrDiscover` function. A SQLite startup transaction serializes discovery and binding, so concurrent launches attach to one owner instead of starting another journal executor. The preferred address is `http://127.0.0.1:4747`; the launcher remembers its selected port if that port is occupied. Use the printed address rather than inventing another profile server. The default profile uses `/`; another profile uses `/p/<id>`. Its APIs use `/api/p/<id>/…`.

Each profile owns its Jira client, mirror and write journal. The server reads boards from SQLite and pushes mirror changes over SSE. Property polling remains the reconnect fallback. A slow read cannot overwrite a newer write answer. Jira/Confluence notifications use their existing per-profile feed; Desktop adds native delivery. Inbox read/unread marks retain their separate, verified Atlassian feed protocol.

## Changing an issue

1. The browser changes the display immediately and records its own undo step. Its small in-memory submission list merges bursts and holds comment deletion during the undo window.
2. The server validates the request and commits its operations to `user.db`. Upload requests commit the bytes and their digest there too. Only then does it acknowledge the request.
3. The server runs the request through the Jira writer. Its durable ledger records create/upload intent before contacting Jira. An uncertain answer is reconciled before retrying. Other issues can progress while one issue waits.
4. The browser follows a receipt to obtain Jira's result. Creates and comments receive their Jira IDs. The journal keeps those aliases for later dependent requests. The client settles its optimistic state without overwriting a newer local edit.

Development uses Bun `--watch` to restart the backend process on source changes, so old in-memory poll loops do not survive a reload.

The durability boundary is server acceptance, not an optimistic paint. If the local server is unavailable, no new write is accepted. Retained text/files remain drafts; they do not become an independently owned offline Jira queue. The unload warning covers unsubmitted drafts and held deletes. An accepted job continues after every browser closes.

There is one execution path. An HTTP caller that does not request an asynchronous receipt waits on the same journal. This also lets a browser already open during an upgrade finish its work without understanding the new receipt response.

## Quitting, restarting and recovery

A server restart reopens pending journal rows and their upload bytes. It uses the durable Jira ledger to distinguish an unsent create from one whose answer was lost. Retry and deduplication no longer depend on a browser tab claiming another tab's work.

A returning browser reopens its server receipts. Older saved browser edits and any unsubmitted drafts are read without deletion and compared with Jira before submission. Existing create/comment identities remain intact. New browser data uses the same account/profile namespaces as before. Opening another browser does not transfer IndexedDB drafts or undo history; accepted server work is shared.

Undo remains per client. A held comment delete can be cancelled locally. Once a request is accepted, restoring a draft cannot unsend it; wait for its result and use Undo to reverse the change. A definitive Jira refusal returns comment text to its composer and retains a conflicting description beside Jira's version.

## What is stored where

| Data | Owner and lifetime |
| --- | --- |
| Credentials | macOS Keychain, or owner-only credential file on other platforms. Unchanged. |
| Settings and profile selection | The existing app root. One server discovers all profiles. |
| Saved views and shared preferences | Profile `user.db`, durable. |
| Accepted writes, upload bytes and create receipts | Profile `user.db`, scoped to Jira site/account. Bytes are released only after completion. Receipts are not expired automatically. Completed records grow with usage; future compaction must retain deduplication identities. |
| Board mirror and derived reads | Profile `cache.db`, rebuildable after the first upgraded startup imports old receipts. |
| Drafts, local-only documents, undo, retained files | Existing browser/WebView storage and account/profile namespace. Preserved. |
| Browser receipt references | Request IDs only. Operations and accepted upload bytes live on the server. |

On macOS, the durable root is `~/Library/Application Support/LocalBoard` and the cache root is `~/Library/Caches/LocalBoard`. Named profiles live below their existing `profiles/<id>` directories. Linux uses the existing XDG roots. `LOCALBOARD_HOME` remains the single home override. This change adds no directories, ports, services, dependencies or credential store.

Old cache receipts are copied in a transaction before writes start. Existing durable rows win, and the original cache remains intact. Do not clear an old cache before the first upgraded startup imports it.

## Finding a write problem

All requests below use the selected profile's API prefix.

- `GET /api/writes` lists pending requests, their operations and retry counts.
- `GET /api/writes/<id>` returns `202` while pending, then Jira's result or refusal.
- `GET /api/writes/<id>/request` returns that request's immutable input.
- A receipt-aware submit sends `X-Localboard-Write-Id`. Reusing an ID for different operations returns `409`.

The server refuses cross-origin access to these APIs. Durable account scopes prevent another account using the same request ID from claiming the work. A disabled-write profile retains jobs without executing them.

## Proving changes

Run `bun test`, `bun run typecheck`, `bun run lint`, and `bun run verify:models --prove-bugs`. Browser journeys run with `bun --bun node_modules/@playwright/test/cli.js test`; use `--project=webkit` for the Desktop renderer subset. The explicit Bun invocation also works on machines whose default Node is too old for Playwright.

`write-recovery.test.ts` kills actual Bun child processes with `SIGKILL` before execution and after synthetic Jira has applied a field change, create, comment or upload. It checks that reopening and resending produces one mutation. `server-writes.e2e.ts` drives browser close/reload, concurrent submission and uploads through the production journal with synthetic Jira behavior. Other fixture tests retain explicit transport-failure simulations. None uses work Jira.

The formal journal model checks commit-before-ACK, retained upload bytes and lost-answer deduplication. Deliberately broken variants must fail. It models process crashes, not hardware power loss or every behavior of Jira's remote API.

Desktop builds without a configured signing identity use an explicit ad-hoc macOS signature and verify the resulting bundle. This supports local use; it does not provide notarization for teammate distribution.

## Keyboard & focus interaction contract

LocalBoard follows a **single-owner focus and selection architecture** verified against live Linear (`linear.app`):

- **Durable open route (`store.selected` + `store.panel`):** Owns only the open issue in the URL/history (`/issue/KEY`, `?issue=KEY`). Browsing focus never mutates `store.selected` or calls `navigate()`.
- **Ephemeral browsing focus (`src/client/lib/focus-store.ts`):** Pure reactive store owning the single `active` item across Board, List, Saved Views, Epics, Inbox, and Sub-issues, plus zero-rerender pointer `hovered` state, input `modality`, non-modal `peek`, `panelReturn` memory, foreground modal `layers`, and pure `resolveIssueKey()` / `resolveEscapeAction()` resolvers.
- **Single DOM bridge (`src/client/components/focus-dom.ts`):** Ref-based `registerFocusable` element registry, deterministic `flushPendingFocus`, `useFocusSurface`, `useFocusLayer`, and one root `installFocusObserver()` mounted in `App.tsx` (`Shell`). Enforced structurally by the `better-jira/no-focus-sync-patch` lint rule (forbidding ad-hoc `focusin`/`pointerdown` sync patches in route views).

| Context | Keyboard owner | Focus / selection / hover rules | Escape & transition behavior |
| --- | --- | --- | --- |
| **Board / List / Saved Views** (`!panel`, `!overlay`) | `focus-store.ts` + `focus-dom.ts` + `shortcuts.tsx` | Single chain: `focusStore.active` (`data-selected`) and DOM focus (`[role="row"][data-key]`) stay 1:1 on `j`/`k`/arrows, `Tab`, `Mod+B`, and cross-column moves via `registerFocusable`. Tabbing onto a non-row control (`…`, `+`, toolbar, sidebar) or clicking empty space clears `active` so two elements never show competing focus rings. Pointer hover (`movedPointer`) targets shortcuts only when `modality === "pointer"`. | First `Escape` closes Peek if open, next `Escape` clears `active` and blurs the row; `useFocusSurface` prunes stale items immediately when filtered out or deleted. |
| **Issue Peek** (`Space`) | `focus-store.ts` (`peek` slice, non-modal) | DOM focus stays on the board/list card; `peek` follows `active` and intentional pointer hover automatically. | `Escape` (or `Space`, or hold > 250ms release) closes Peek first while keeping card selection and focus intact. |
| **Full Issue / Side Panel** (`panel`) | `issue-view.tsx` + `shortcuts.tsx` | `resolveIssueKey()` always resolves to `store.selected` (or an active/hovered sub-issue inside the panel), never a background board card. `Mod+[` / `Mod+]` step history back/forward. | `Escape` exits an active editor first; the next `Escape` closes the panel (`selected: null`) and `syncFocusFromRoute` restores DOM focus to `panelReturn`. |
| **Epics** (`G` then `E`) | `focus-store.ts` (`surface: "epics"`) | `j`/`k` steps `getSurfaceOrder("epics")` and focuses `EpicLink`; Tab off, empty click, `Escape`, or filtering out clears `active`. | `Escape` from an opened epic returns focus to that epic's link. |
| **Inbox** (`G` then `I`) | `inbox.tsx` + `focus-store.ts` (`surface: "inbox"`, `clearOnOutsideFocus: false`) | `j`/`k` steps notifications, scrolls registered row, and opens the right pane; board card hover never interferes. | `Escape` closes the notification pane back to the inbox root with nothing selected. |
| **Command Palette / Search / Pickers / Menus / Nested Dialogs** | Foreground `useFocusLayer` (`Dialog` / `MenuSurface` / `Popover` / `ActionMenu`) | Topmost `FocusLayer` owns all keys; `hasOpenLayer()` pauses background shortcuts; nested menu-to-dialog handoff preserves the original opener. | `Escape` closes only the topmost layer; `popFocusLayer` restores logical `returnTarget` (surviving cross-column remounts) or `returnElement` without polling. |
| **Editors** (title, description, comments) | ProseMirror / `rich-editor.tsx` | Typing, selection, IME composition, and `Mod+Enter` submit stay inside the editor; single-key app shortcuts are ignored (`ignoreInputs`). | `Escape` dismisses any open caret menu first, else blurs the editor back to the issue. |

### Adding new routes, overlays, or shortcuts

1. **Shortcuts:** Register in `src/client/features/navigation/shortcuts.tsx` with accurate `when` guards and `ignoreInputs` semantics; never bind ad-hoc global `keydown` listeners that bypass `overlay` / `toolbar` / `actionMenuOpen()`.
2. **Overlays / Dialogs / Menus:** Use `Dialog` (`src/client/components/dialog.tsx`) or `ActionMenu` (`src/client/components/action-menu.tsx`) so `useReturnFocus` and foreground focus trapping apply automatically.
3. **Verification:** Run `bun run test:keyboard` (Chromium + WebKit, also enforced in CI via `playwright.keyboard-parity.config.ts`) and `bun run test:keyboard:explore` for broader seeded state-machine runs (`KEYBOARD_EXPLORE_SEED`, `KEYBOARD_EXPLORE_STEPS`).
