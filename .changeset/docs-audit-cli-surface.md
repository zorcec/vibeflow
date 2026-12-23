---
"@vibeflow-tools/cli": patch
---

The shipped `vibeflow-worker` skill now says what actually happens when a result block carries `blocked: ""` — the submit lands and the block is what is refused — and `vibeflow tasks --aggregate` counts that child as having no block.

The `vibeflow agents` documentation also covers the newer commands (`run`, `chat`, `brief`, `status`, `--board`, `--worktree`, the local one-orchestrator-plus-one-worker cap) and the `vibeflow notifications --filter-*` flags.
