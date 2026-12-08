---
"@vibeflow-tools/cli": minor
---

Stream a running pi session from the board, with no second process.

The package now ships a pi extension (`dist/extensions/vibeflow-pi.js`, declared
by a `pi.extensions` manifest). When pi starts inside a project with a
`.vibeflow/`, the session registers on the board's Watching list and a chat
binds to the session you already have — board input goes in through the running
session instead of a fresh one, which is what makes this different from
`vibeflow agents chat`.

- Nothing starts until `session_start`, nothing is created in the factory, and
  no code path throws into pi: an unreachable board, a missing credential or a
  refused input is reported, never raised.
- Closing a chat stops the stream and leaves the session alone.
- Typing from the board is opt-in (`stream.input: "on"`); the default is
  view-only. `stream: false` (or `VIBEFLOW_PI_EXTENSION=off`) disables attach
  for a project or a single run.
- Non-interactive modes (`--mode json`, `--mode print`) never attach.

Registration is one line in `~/.pi/agent/settings.json`; the README documents the
npm and absolute-path forms. Verified against pi 1.5.0.
