---
"@vibeflow-tools/cli": patch
---

Playwright coverage for three board flows a regression would ship silently: task deep links (`/kanban/<task-id>` and its `/activity` + `/files` tab slugs) opening the right panel tab and normalising malformed links, the Files pane upload → preview → confirm-delete cycle checked against the files API and across a reload, and the Settings → Theme tab's staged preview — Apply persists the choice across reload, Cancel rewinds it to the opening preference.
