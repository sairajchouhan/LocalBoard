<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/logo-light.svg" />
  <img alt="LocalBoard logo" src="docs/screenshots/logo-light.svg" width="52" height="52" />
</picture>

<h1>LocalBoard</h1>

<p>
  <strong>A fast, Linear-inspired local UI for Jira Cloud Kanban boards.</strong><br />
  Runs on <code>127.0.0.1</code> with a local SQLite mirror for instant navigation, keyboard-first triage, and reliable two-way Jira sync.
</p>

<p>
  <a href="https://github.com/sairajchouhan/LocalBoard/actions/workflows/ci.yml"><img src="https://github.com/sairajchouhan/LocalBoard/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/sairajchouhan/LocalBoard/releases/latest"><img src="https://img.shields.io/github/v/release/sairajchouhan/LocalBoard?color=5B60E0&label=release" alt="Latest Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/sairajchouhan/LocalBoard?color=6e7681" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-6e7681" alt="macOS and Linux" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#keyboard-shortcuts">Shortcuts</a> &nbsp;·&nbsp;
  <a href="#local-first--private">Security & Storage</a> &nbsp;·&nbsp;
  <a href="#development">Development</a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/board-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/board-light.png" />
  <img alt="localboard Kanban board view" src="docs/screenshots/board-dark.png" width="100%" />
</picture>

<sub>Adapts automatically to dark and light mode. Active board issues load first while older history streams in the background.</sub>

</div>

<br />

## Why LocalBoard?

- **Local-first speed** — Mirrors your Jira Cloud boards into a local SQLite database (`cache.db`), so switching spaces, opening issues, filtering, and searching thousands of tickets happens in milliseconds instead of waiting on Jira page loads.
- **Keyboard-first ergonomics** — Command palette (<kbd>⌘K</kbd>), single-key triage (<kbd>S</kbd>, <kbd>A</kbd>, <kbd>P</kbd>, <kbd>L</kbd>), instant peek (<kbd>Space</kbd>), and saved views designed around Linear's workflow.
- **Reliable two-way sync (or read-only mode)** — Edits display optimistically, then a durable local server journal syncs them to Jira with restart recovery and conflict detection, and [TLA+-verified](./specs) sync and inbox invariants. Prefer browsing without writes? Toggle **Send edits to Jira** off anytime.
- **100% local, zero cloud proxy** — Ships as a single standalone binary that binds strictly to `127.0.0.1`. Your Jira API token never leaves your machine except directly to your own Atlassian Cloud site.

---

## Quick Start

Install the standalone binary on **macOS** (`arm64` / `x64`) or **Linux** (`x64` / `arm64`) — no Bun, Node, or Git required:

```sh
curl -fsSL https://raw.githubusercontent.com/sairajchouhan/LocalBoard/main/install.sh | sh
localboard
```

On first launch, `localboard` opens a local setup wizard at `http://127.0.0.1:4747`:

1. Enter your **Jira Cloud site** (`https://your-team.atlassian.net`), **Atlassian email**, and a **Jira API token** (linked directly from the form).
2. Search and select the **Jira spaces** (Kanban boards) you want in your sidebar, and choose whether edits write back to Jira or stay local-only.
3. Click **Launch LocalBoard** — active issues load first so you can start working right away.

<p align="center">
  <img src="docs/screenshots/setup-wizard.png" alt="localboard two-step setup wizard" width="82%" />
</p>

The installer also sets up a background service (a macOS LaunchAgent) that starts the server at login and restarts it if it crashes, so LocalBoard is always at `http://127.0.0.1:4747`. You never start or stop it yourself. When a new release is out, LocalBoard offers it inside the app; accepting downloads it, verifies its checksum, and restarts the service on the new version. Open tabs reconnect on their own.

### Desktop app

The desktop app opens the same server in its own window, so the browser and the app always show the same data. Download `LocalBoard-<version>-arm64.dmg` from the [latest release](https://github.com/sairajchouhan/LocalBoard/releases/latest) (Apple silicon) and drag LocalBoard into Applications. The app is self-signed, not notarized: the first time you open it, macOS blocks it; open **System Settings → Privacy & Security** and click **Open Anyway**. Later versions install themselves from inside the app.

To build it from a checkout instead: `bun install && bun run dist:desktop` (writes LocalBoard.app and a DMG to `apps/desktop/release/`).

On first launch it sets up the same background service and adds a `localboard` command unless you already have one. Closing the window leaves the server running for your browser tabs.

### CLI commands

```sh
localboard                    # open LocalBoard in your browser (repairs the service if needed)
localboard uninstall          # remove the service, runtime and command; keeps your boards and settings
localboard --version
```

The desktop app's **Uninstall LocalBoard…** menu item does the same, with an option to also delete your data. If you delete the app and the command, the service removes itself the next time it starts, and your data stays.

`install.sh` unpacks each release into `<app home>/runtime/versions/<version>` and the service runs `runtime/current`. Set `LOCALBOARD_VERSION`, `LOCALBOARD_INSTALL_DIR` or `LOCALBOARD_RELEASE_BASE_URL` (a mirror) to change what it installs and where.

---

## Features

### Rich issue peek, ADF editor & linked GitHub PRs

Inspect and edit issues right alongside your board or in full-screen view. Full Atlassian Document Format (ADF) descriptions, syntax-highlighted code blocks, inline property chips, epics (projects), fix versions (milestones), sub-issues, attachments, threaded comments, and live GitHub PR statuses stay in sync with Jira.

<p align="center">
  <img src="docs/screenshots/issue-detail.png" alt="Issue peek drawer with linked GitHub PRs, inline properties, and rich ADF editor" width="100%" />
</p>

### Command menu & multi-space sidebar

Press <kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd> from anywhere to jump between spaces, filter boards, create issues, or search your entire local mirror instantly. Click **+** next to **Your spaces** (or run **Add space** in the command menu) to browse all Jira boards visible to your account and add or remove them in one click.

<p align="center">
  <img src="docs/screenshots/command-menu.png" alt="Command menu open over the Kanban board" width="100%" />
</p>

### Split-pane Jira & Confluence Inbox

Triage Jira mentions, comments, status milestones, reactions, and Confluence page edits in a unified split-pane inbox. Confluence edits show section-grouped diffs and inline Q&A threads right inside the notification, with unread badges and reliable read/unread syncing back to Atlassian.

<p align="center">
  <img src="docs/screenshots/inbox.png" alt="Split-pane Jira notifications inbox with live issue preview" width="100%" />
</p>

### Full-page Settings & zero-restart API token rotation

Press <kbd>G</kbd> then <kbd>S</kbd> (or click your workspace menu → **Settings**) to configure default home view, comment submit shortcuts, theme, and workflow automations — synced across browser tabs via `user.db`. Under **Jira connection**, rotate expiring Atlassian API tokens in place with live verification and zero server restart.

### What syncs to Jira

When **Send edits to Jira** is enabled (footer shows **Edits write to Jira**):

- **Fields:** title, rich ADF description, status, priority, assignee, labels, issue type, due date, epic, fix versions (milestones), estimate
- **Actions:** creating and deleting issues, comments (add, edit, reply, delete), issue links and web links, file/image attachments, drag-and-drop card ordering
- **Collaboration:** subscribing/watching an issue, marking inbox notifications read or unread
- **GitHub PRs (optional):** displays PRs linked in Jira plus GitHub PRs mentioning the issue key using your local `gh auth token` or `GITHUB_TOKEN` (read-only; set `GITHUB_PR_SOURCES=off` to disable)

> **Intentionally out of scope:** Sprints/cycles, story points, components, time tracking, bulk actions, templates, recurring issues, and real-time collaboration. LocalBoard is built specifically for fast Kanban workflows on Jira Cloud.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| <kbd>⌘</kbd> <kbd>K</kbd> / <kbd>Ctrl</kbd> <kbd>K</kbd> | Open command menu |
| <kbd>⌘</kbd> <kbd>/</kbd> / <kbd>Ctrl</kbd> <kbd>/</kbd> | View all keyboard shortcuts |
| <kbd>C</kbd> | Create new issue |
| <kbd>/</kbd> | Instant search across cached issues |
| <kbd>Space</kbd> / <kbd>Enter</kbd> | Peek issue / open full issue view |
| <kbd>S</kbd> · <kbd>A</kbd> · <kbd>P</kbd> · <kbd>L</kbd> | Change Status · Assignee · Priority · Labels |
| <kbd>F</kbd> | Add filter |
| <kbd>G</kbd> then <kbd>M</kbd> | Go to **My issues** |

---

## Local-First & Private

LocalBoard keeps one app-owned data root, with rebuildable cache beside it:

| Path | Contents | Notes |
| :--- | :--- | :--- |
| `~/Library/Application Support/LocalBoard/secrets/jira-credential.bin` (each profile has its own `secrets/`) | `JIRA_EMAIL` and `JIRA_TOKEN` | Private record: `0700` folder, `0600` file, plain text protected by file permissions. Never in SQLite, responses, exports or browser storage |
| `~/Library/Application Support/LocalBoard/settings.json` | Jira site URL, selected board IDs, write toggle | Plain JSON, no secrets |
| `~/Library/Application Support/LocalBoard/user.db` | Views, preferences and recovery copies | Durable local data |
| `~/Library/Application Support/LocalBoard/profiles/<id>/` | Additional Jira workspaces | Same layout as the default workspace |
| `~/Library/Caches/LocalBoard/cache.db` | Local SQLite mirror of your boards | Rebuildable after the first upgraded startup imports old write receipts |
| `~/Library/Caches/LocalBoard/trips.jsonl` | Local log of links opened in Jira | Local diagnostics only |

On Linux the durable root is `$XDG_DATA_HOME/localboard` (`~/.local/share/localboard`) and the cache root is `$XDG_CACHE_HOME/localboard` (`~/.cache/localboard`); the token uses the same private `secrets/` record. `LOCALBOARD_HOME` overrides both roots for dev copies and tests.

- Binds strictly to `127.0.0.1` — never listens on LAN/public interfaces.
- Release archives include SHA-256 checksums (`SHA256SUMS`, also published as `checksums.txt` for older installers) verified by `install.sh` and the in-app updater.
- See [SECURITY.md](./SECURITY.md) for the full threat model and vulnerability reporting instructions.

---

See [How LocalBoard runs](./ARCHITECTURE.md) for startup, storage and write recovery.

## Development

Requires [Bun](https://bun.sh):

```sh
git clone https://github.com/sairajchouhan/LocalBoard.git
cd LocalBoard
bun install

# Try the full UI immediately with synthetic fixture data (no Jira account needed):
bun scripts/fixture-server.ts

# Or build the standalone binary locally:
bun run build:binary
./dist/bin/localboard
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for running unit tests, linting, Playwright E2E suites, and TLA+ sync model verification.

---

## License

[MIT](./LICENSE)
