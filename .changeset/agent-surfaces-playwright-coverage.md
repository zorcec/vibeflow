---
"@vibeflow-tools/cli": patch
---

Playwright coverage for all five agent-visibility mocks against a real served local board: the popover status line (#2), the chat drawer round trip and its no-live-agent refusal (#3), the card activity line's fresh/idle/absent states (#5a), the send-to-agent roster picker posting one addressed comment (#5b), and the follower's config-file filter preview with the server's own counts (#5c). Every spec registers its follower through the real route and unregisters it on the way out (ticket x2ljcgn4envn6tu74jaux56o).
