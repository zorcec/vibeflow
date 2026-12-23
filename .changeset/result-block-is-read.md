---
"@vibeflow-tools/cli": minor
---

The result block is read now, not just taught.

A worker submitting a ticket has always been asked to end its comment with a fenced `{done, changed[], blocked, verify}` block. Nothing parsed it, so "required" was a sentence in a skill and the review step had nothing to check a claim against.

- **`tasks --edit --set-status review` parses the block** in `--comment` and, when there is none, prints a warning naming exactly what is missing (or which field is broken) plus the required shape. It **does not block**: a human typing a comment is not submitting machine work and must not be stopped by a format.
- **`--require-result-block`** is the opt-in gate for callers that do want it (CI, a hook, an agent harness): the same code — `RESULT_BLOCK_MISSING` / `RESULT_BLOCK_MALFORMED` — becomes a refusal, and nothing is written.
- **Research tasks are exempt** from the strict flag: the `.md` report is the artifact and the review gate already requires it.
- The last usable block wins (a report may quote the shape before writing its own), an unparseable block naming a block key is MALFORMED rather than MISSING (the worker did write one), and `blocked: ""` is malformed — it says "blocked" and then tells the reader nothing.
