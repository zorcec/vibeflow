---
"@vibeflow-tools/cli": minor
---

Edit an agent's notification filter from its Team panel row.

The row now shows the agent's stored filter (the board rung of the filter ladder) as a chip, and
opens a small inline editor that sets or clears one dimension at a time (`dim=value[,value]`,
`dim=` clears). After every write the editor shows the server's own read-back — the chip and the
`stored:` line are what the agent will get — and a one-line hint says that CLI flags and filter
files override the row.

The local PATCH now accepts the same `notificationFilter` wire field as the hosted route and
deep-merges it into `settings.notify.filter`, so writing a filter never replaces `settings.model`
or the notify toggle.
