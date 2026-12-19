---
"@vibeflow-tools/cli": minor
---

Task reads and writes against a linked remote board now say which backend answered.

The remote success print used to be byte-identical to the local one, so a remote `--add` or `--edit` looked like a local write that had left a task file somewhere. Every remote task read/write now carries one shared backend signal, and nothing changes for local projects:

- `tasks --json` envelopes for `--add`, `--edit`, `--get` and the listing carry `mode: "online"`, `board: { id, apiUrl }` and `localFile: false`.
- The success line for a remote `--add` / `--edit` ends with `[online · board o9qu6m9… · no local file]`, `--get` prints the same tag, and the remote listing footer prints it as a one-line banner.
- Local output — text and JSON — is unchanged, byte for byte. Write semantics are untouched: this is a signal only.
