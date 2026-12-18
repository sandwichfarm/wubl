---
"@wubl/nostr": minor
---

Adds hashtree bundles (`@wubl/nostr/hashtree`, the `via hashtree` tag, `treeTag`, `readTreeRef`) and unlisted songs (`readUnlisted`, `NostrClient.unlisted`). Read limits in `resolveFiles` now count silence instead of total time, with the new options `stallMs` and `bigHedgeMs`; a custom byte provider must call its `progress` argument while bytes arrive.
