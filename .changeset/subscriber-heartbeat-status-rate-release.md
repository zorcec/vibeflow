---
"@vibeflow-tools/cli": patch
---

Subscriber + chat route hardening (deep-review P2): `POST /api/notifications/subscribers` picks its branch by the `agent` KEY — the heartbeat carries identity, so a body with BOTH `agent` and `status` refreshes `lastSeenAt` AND applies the status, while the one-shot `{subscriberId, status}` update from `vibeflow agents status` still never touches liveness (branching on the `status` key alone would have let a future heartbeat expire a LIVE follower in one TTL). `POST /api/notifications/message` releases its rate-limit stamp when the comment write fails, so one failed send no longer consumes the sender's 5 s budget — the stamp taken before the await still fences the racing second send. Both host twins (local + hosted `web`) carry the same two rules.
