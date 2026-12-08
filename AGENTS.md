# What we are building

We are building a fast, Linear-inspired local UI on a Jira Cloud backend: match Linear's speed, keyboard ergonomics, and polish unless the user asks for something different.

- Focused on Kanban boards on Jira Cloud: no sprints, story points, components, or time logging.
- Goal: anyone who uses Jira Cloud can connect their own Jira account and use this app every day instead, with local-first speed.
- Jira names on the UI: Space = Linear Team, Epic = Linear Project, fix version = Linear Milestone.
- Out of scope: bulk actions, sprints/cycles, shared views, triage, templates, recurring issues, real-time collaboration, and anything Jira can't store or run.
- Notifications and activity must carry everything the production Jira web app shows, drawn cleanly in Linear's style.

# Reference UI & Verification (Mandatory)

This app is a Linear clone on Jira Cloud. Never guess Linear's layout, styling, focus, or keyboard behavior from code alone:

1. **Check live Linear first (mandatory before UI, keyboard, focus, or interaction edits):** Use Browse MCP against the user's personal Linear workspace (`raj-chrome`, `https://linear.app/sairajchouhan`) to observe exact interactive behavior, focus chain, Escape rules, and transitions, and check `.raj/linear-bundle/` (when present locally) for exact CSS tokens, timings, and wording.
2. **Drive `:4747` visually before finishing (mandatory after UI, keyboard, focus, or interaction edits):** Rebuild and restart `:4747`, then open it via Browse MCP (read-only on default Contentstack, or writable on `/p/personal` per `verify-better-jira`), run through the changed flow end-to-end, and verify both visual output and DOM/focus invariants. Always close any tab you opened when done.
3. **Test one step past every transition & assert negative invariants:** Never stop an E2E test right at the state transition you changed (e.g. `Escape` restoring focus). Exercise the *next* user action (`j` → `Enter`) and assert uniqueness invariants (e.g. `toHaveCount(1)` on `[data-selected='true']` and `[data-focus-visible='true']`, `0px` layout shift).

## Rule enforcement table

| Rule | Enforced by |
| --- | --- |
| No undefined `bg-bg` surface token (use `bg-app`/`bg-panel`/`bg-col`/`bg-card`) | `better-jira/no-undefined-bg-token` in `lint/better-jira-rules.mjs` (`bun run lint`, CI) |
| Single focus chain on Board & List (`j`/`k`/arrows, `Enter`, `Escape` never leave two focus rings) | `e2e/keyboard-journeys.e2e.ts` (CI Playwright suite) |
| `⌘K` opens with 0px layout shift across Chromium & WebKit | `e2e/search-dialog-parity.e2e.ts` (CI Playwright suite) |
| Sync & inbox protocol invariants (outbox, uploads, read/unread marks, offline recovery) | `bun run verify:models --prove-bugs` (TLA+/TLC in CI) |
| Check live Linear (`raj-chrome`) before UI/keyboard/focus edits & verify visually on `:4747` before finishing | Mandatory workflow rule above (`AGENTS.md`, injected every turn) |

# Sites and servers

- One app root holds the real data: settings, `user.db` and `workspaces` under `profiles/<id>/` in `~/Library/Application Support/LocalBoard`, and `cache.db` in `~/Library/Caches/LocalBoard` (XDG dirs on Linux). Jira tokens live in each profile's private `secrets/jira-credential.bin` (0700 dir, 0600 file); older Keychain items (service `LocalBoard`) and `credentials.env` files are read only by an explicit setup import. `LOCALBOARD_HOME` is the only path override.
- One server only: **127.0.0.1:4747**, started as `bun start "$HOME/Library/Application Support/LocalBoard"`. Its default workspace is "Contentstack", the read-only work Jira: open and read it, but never edit, drag, create, or delete anything there. Other workspaces (such as `personal`, the sandbox Jira, safe to write) live in the same server at `/p/<id>`, added from the workspace menu; never start another port for them.
- `instances/<name>/` is the old dev layout, kept only as a backup and import source. `bun run import [--dry-run] [--from <dir>] [--name <label>]` copies it into the app root and never deletes the source.
- Dev servers run in Rex, never as background shells. Only the main session stops or restarts `:4747` (e.g. via `.raj/restart-server.sh` when present). Never use port 6000.
- After making code updates in the main session, automatically rebuild and restart `:4747` in Rex without asking the user to restart it.
- Never write to a work/production Jira site through any app instance, script, or tool. All write tests use a personal sandbox Jira or the disposable Playwright fixture (`scripts/fixture-server.ts`).

# Safety

- Never read, print, or commit `.env`, `.env.*`, `credentials.env`, `instances/`, the app root folders above, or Keychain values.
- Work Jira is strictly read-only for agents: never invoke any write or destructive Jira MCP tool against a work site.
- Never commit real company or personal data. Fixtures copy only the shape, with made-up keys, names, and text.
- Browser automation: use your own named session and close it when done; never touch the user's tabs.
- No `pkill` by pattern; stop only PIDs you started.

# Skills

- Use only pstack (vendored in `.agents/skills/`) and this project's own skills in `.agents/skills/` (`deslop`, `verify-better-jira`, `verify-sync-and-inbox`, `verify-lazy-recovery`, symlinked into `.claude/skills/` for Claude Code).
- `.claude/settings.json` enforces this allowlist in Claude Code with `disableBundledSkills` and `skillOverrides`.
- Start every subagent with T3 Code's `delegate_task`, never a harness's built-in subagent/Agent tool, even when a pstack skill says `Task` or `Agent`. Map each role from the pstack model rule below to `target`.

## pstack model configuration

Read `.agents/rules/pstack-models.md` (symlinked at `.claude/rules/pstack-models.md`) for role models:

@[pstack-models](.agents/rules/pstack-models.md)

# Local scratch directory (`.raj`, gitignored)

- Write a temporary doc only when needed; keep scratch notes/reports in `.raj/tmp/` and delete them once merged.
- Do not commit status-tracking files; report findings directly in replies or issues.
