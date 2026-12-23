---
"@vibeflow-tools/cli": patch
---

The legacy global-token notice no longer leaks onto stdout.

A machine still holding the retired `~/.vibeflow/token` got one prose line — `Legacy global token is ignored — run \`vibeflow login\` in this project to link it.` — prefixed to **every** invocation, `--json` runs included. `--json` promises stdout is empty or exactly one JSON document, so every consumer had to hunt for the first `{` before parsing; the MCP stdio transport was worse, since its stdout carries JSON-RPC frames and a prose line is protocol corruption.

The notice is a diagnostic about this process's credential resolution, not part of the answer, so it goes to **stderr** in every mode. `vibeflow tasks --json 2>/dev/null | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))'` now succeeds, while `2>&1 >/dev/null` still shows the notice.
