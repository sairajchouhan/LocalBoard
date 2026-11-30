# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit Agent `model` and spawn `general-purpose`). Alias entries in a panel list still count toward its fan-out.
# `<provider> <model> <effort>` as a value maps to a delegate_task target {provider, model, effort}, e.g. `codex gpt-6.1-sol high`.
# defaults: 3
# budget: medium (high)
feature, refactoring: inherit-parent
bug-fix: inherit-parent
perf-issue: codex gpt-6.1-sol high
hillclimb: codex gpt-6.1-sol high
judgment and prose: inherit-parent
arena runners: codex gpt-6.1-sol high, antigravity gemini-4-neon high, inherit-parent
arena cross-judge pool: codex gpt-6.1-sol high, antigravity gemini-4-neon high, inherit-parent
swarm workers: inherit-parent
interrogate reviewers: codex gpt-6.1-sol high, antigravity gemini-4-neon high, inherit-parent
