---
"@wubl/nostr": patch
---

GLOBAL in DISCOVER keeps reading your own relays when you reach more than `maxAuthors` people through your follows. Your relay list was looked up last and fell off the end, so your own items disappeared.
