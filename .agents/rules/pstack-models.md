# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit Agent `model` and spawn `general-purpose`). Alias entries in a panel list still count toward its fan-out.
# `<provider> <model> <effort>` as a value maps to a delegate_task target {provider, model, effort}, e.g. `codex gpt-6.2-sol high`.
# When a role lists multiple models, distribute parallel workers across all available listed models (round-robin) rather than pinning every worker to one model.
# defaults: 3
# budget: medium (high)
feature, refactoring: codex gpt-6.2-sol high, claudeAgent claude-opus-5-5 high, claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high, codex gpt-6.2-astra high
bug-fix: codex gpt-6.2-sol high, claudeAgent claude-opus-5-5 high, antigravity gemini-4-neon high
perf-issue: codex gpt-6.2-sol high
hillclimb: codex gpt-6.2-sol high
judgment and prose: claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high
arena runners: codex gpt-6.2-sol high, claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high
arena cross-judge pool: codex gpt-6.2-sol high, claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high
swarm workers: codex gpt-6.2-sol high, claudeAgent claude-opus-5-5 high, claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high, codex gpt-6.2-astra high
interrogate reviewers: codex gpt-6.2-sol high, claudeAgent claude-fable-5-2 high, antigravity gemini-4-neon high
