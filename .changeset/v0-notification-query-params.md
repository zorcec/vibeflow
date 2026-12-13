---
"@vibeflow-tools/api-core": patch
"@vibeflow-tools/cli": patch
---

The v0 spec declares the notification feed's query parameters.

`GET /api/v0/notifications` accepted `since`, `limit`, `wait` (long-poll) and the subscription dimensions, but the emitted OpenAPI operation declared `"parameters": []` — a client generated from the spec could not poll incrementally, could not long-poll, and could not filter. The gap was in the source, not the output: the contract row declared no parameters, and the generator only rendered the hardcoded `list-tasks` set.

Contract rows can now declare query parameters in an optional `query` array (`name`, `description`, `schema`, plus the serialization keys `required` / `style` / `explode`), and the generator renders them as `in: query`. `list-notifications` declares all of them: `since` (string, date-time), `limit` and `wait` (integer, with the documented default/clamp and long-poll semantics), and the seven subscription dimensions (`taskId`, `type`, `status`, `agent`, `actor`, `taskType`, `mention`) as repeatable `array`/`string` sets with `style: form`, `explode: true` — repeats are OR within a dimension, AND across them, a `!` prefix excludes.

The generator's lint now fails on a declaration that never reaches the emitted operation, on a duplicate name, and on a schema-less entry. Pinned by `packages/cli/tests/unit/api-v0/notifications-query-params.test.ts`: the emitted params and their types, doc ⇄ code parity against `NOTIFICATION_FILTER_DIMENSIONS`, the served embed, and the freshness of `openapi.json` against the contract.
