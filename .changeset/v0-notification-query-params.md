---
"@vibeflow-tools/api-core": patch
"@vibeflow-tools/cli": patch
---

The published API spec now documents the notification feed's query parameters.

`GET /api/v0/notifications` accepted `since`, `limit`, `wait` (long-poll) and the subscription filters, but the emitted OpenAPI operation declared `"parameters": []` — a client generated from the spec could not poll incrementally, could not long-poll, and could not filter.

The generated spec now declares them all: `since` (string, date-time), `limit` and `wait` (integer, with the documented default, clamp and long-poll semantics), and the seven subscription dimensions (`taskId`, `type`, `status`, `agent`, `actor`, `taskType`, `mention`) as repeatable string sets — repeats are OR within a dimension, AND across them, and a `!` prefix excludes.
