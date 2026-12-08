# Application workspaces

Two entries: `apps/server/src/index.ts` (the Bun server) and `apps/web/src/index.html` → `apps/web/src/main.tsx` (the app).

| Folder | Holds |
|---|---|
| `apps/server/src/` | Bun only: the HTTP entry, the Jira client and writes, the SQLite mirror, proxies, link previews, config. Never imported by the client. |
| `packages/shared/src/` | Modules both entries import at runtime: the ADF document model, view model, saved-view model, Jira ops, issue properties and resources, attachment media, people, inbox model. Owns shared domain types and comment threading. Production modules here cannot import from `apps/web/src/`, `apps/server/src/`, or `apps/server/src/cli/`. |
| `apps/web/src/` | `main.tsx` (mounts the app), `App.tsx` (picks the screen), `index.html`, `index.css` (theme tokens and global styles). |
| `apps/web/src/routes/` | One top-level screen per route: board, issue, document, inbox, view editor. |
| `apps/web/src/features/` | One folder per feature: `editor` (rich editor, ProseMirror plugins, slash/emoji/mention menus, code blocks, tables), `issue` (detail controls, sub-issues, properties, activity, attachments), `media`, `comments`, `views` (saved views, view toolbar, views sidebar and directory), `filters`, `navigation` (routing state, sidebar, palette, shortcuts, favorites, recents), `reminders`. |
| `apps/web/src/components/` | Shared UI primitives, each with its CSS: button, dialog, field, select, switch, tabs, toast, tooltip, keycap, menu, icons, empty state, … They don't use the store at runtime. |
| `apps/web/src/state/` | The store, xstate machines, local storage and IndexedDB data, outbox, sync, undo, issue actions, app notifications. |
| `apps/web/src/lib/` | Small pure helpers with no React and no store (fuzzy score, due dates). |

## Where a new file goes

1. Does the server import it? Only the server → `apps/server/src/`. Server and client → `packages/shared/src/`.
2. A new screen → `apps/web/src/routes/`.
3. A UI primitive with no store or feature knowledge → `apps/web/src/components/`.
4. App-wide state, persistence or sync → `apps/web/src/state/`.
5. A pure helper used by more than one feature → `apps/web/src/lib/`.
6. Everything else belongs to a feature: `apps/web/src/features/<feature>/`. Start a new feature folder only when it has at least two files.

## Rules

- Tests sit next to the file they test (`x.ts` + `x.test.ts`); CSS sits next to its component.
- Use relative imports within a workspace and declared package exports for cross-workspace imports. No barrel `index.ts` files.
- No folders deeper than `apps/web/src/features/<feature>/`.
