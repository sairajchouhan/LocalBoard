# What we are building

We are building a fast, Linear-inspired local UI on a Jira Cloud backend: match Linear's speed, keyboard ergonomics, and polish unless the user asks for something different.

- Focused on Kanban boards on Jira Cloud: no sprints, story points, components, or time logging.
- Goal: anyone who uses Jira Cloud can connect their own Jira account and use this app every day instead, with local-first speed.
- Jira names on the UI: Space = Linear Team, Epic = Linear Project, fix version = Linear Milestone.
- Out of scope: bulk actions, sprints/cycles, shared views, triage, templates, recurring issues, real-time collaboration, and anything Jira can't store or run.
- Notifications and activity must carry everything the production Jira web app shows, drawn cleanly in Linear's style.

# Reference UI

- **Local reference bundle (optional, gitignored):** `.raj/linear-bundle/` (when present locally, exact tokens, timings, and wording can be checked there).
- **Live reference workspace (optional):** use your personal Linear workspace in a dedicated browser profile when checking interactive behavior.

# Sites and servers

- One app root holds the real data: settings, `user.db` and `workspaces` under `profiles/<id>/` in `~/Library/Application Support/LocalBoard`, and `cache.db` in `~/Library/Caches/LocalBoard` (XDG dirs on Linux). Jira tokens live in the macOS Keychain (service `LocalBoard`), otherwise in a 0600 `credentials.env`. `LOCALBOARD_HOME` is the only path override.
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
