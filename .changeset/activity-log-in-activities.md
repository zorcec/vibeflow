---
"@vibeflow-tools/cli": patch
---

The per-task agent activity log now lives in the panel's **Activity** tab instead of Details, where its deliveries belong next to the discussion. The tab tells one story: the log on top, the comment composer and timeline below. To make the move deduplicating rather than additive, the feed stops rendering its own "Task created" / "Task edited" lifecycle rows whenever the log is mounted — the same fact never appears twice on the tab. In-session change rows ("status → done") stay, because they name a destination the persisted log cannot know.
