---
"@vibeflow-tools/cli": minor
---

**`list_boards` — discover boards before you address one.** A new read-only
MCP tool lists every board the credential can see (`id`, `name`, `slug` and
your `role`) from the account-scoped board listing, so a client can learn a
`boardId` before passing it to a board-scoped call:

- **No board scope required.** This is the one listing that answers on a
  multi-board account, exactly where a scoped read answers `422 SCOPE_REQUIRED`.
- **Membership-scoped.** Only boards you are a member of come back, each with
  your role (owner/admin/member); an empty account is a success with an empty
  list, never an error.
- **Whole membership, one call.** The listing pages to exhaustion internally.
- **Fail-closed.** A project with no credential refuses with the login fix as
  its suggestion — never a global credential, never a guessed board.
- **MCP only.** `list_boards` takes no input; `vibeflow status` keeps printing
  the board this project is bound to.
