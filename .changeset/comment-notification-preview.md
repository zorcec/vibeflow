---
"@vibeflow-tools/cli": patch
---

`task.comment` notifications now say WHAT was written: `to.text` carries a preview of the comment body, hard-capped at 500 characters with an `…` marker when it was cut.

The existing fields are untouched — `to.commentId` locally, `to.comment: "added"` on the hosted ring — so filters, digests and the activity log keep working unchanged. The preview is additive and honest: an emit site that did not know the body sends none, and such an event carries `commentId` alone, exactly as before. The local board and the hosted ring cap at the same number with the same marker.
