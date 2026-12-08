# Open in LocalBoard (Chrome Extension)

Automatically opens Jira Cloud issue links (`/browse/<KEY>`, `?selectedIssue=<KEY>`, `/jira/.../issues/<KEY>`) directly inside **LocalBoard.app** instead of Jira Web.

## Install (3 steps)

1. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select this folder (`extensions/open-in-localboard`).
3. Click any Jira ticket link — when Chrome prompts *"Open LocalBoard?"*, check **Always allow ... to open links of this type in the associated app** and click **Open LocalBoard**.

## Features

- **Zero-loop escape hatch:** Links opened from LocalBoard to Jira carry `?localboard_web=1` and stay in Jira Web for that tab's session.
- **Smart tab close:** Fresh handoff tabs close automatically only after macOS hands focus to `LocalBoard.app` (never before you can click Chrome's first-run confirmation dialog).
- **Toolbar controls:** Pause/resume with 1 click (shows an `OFF` badge when paused), toggle auto-close, or restrict to specific `*.atlassian.net` hosts.
