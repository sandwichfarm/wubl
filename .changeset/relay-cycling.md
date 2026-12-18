---
"@wubl/nostr": minor
---

Discovery reads everyone, not just the people the first 20 relays cover. `maxRelays` now limits open connections: relays are picked in groups with applesauce's `selectOptimalRelays`, and each freed connection goes to the best group for people not read yet. Dead and silent relays are replaced. Signed in, `global` also reads your own write relays. Adds the `lookupRelays` setting and the `coverage` and `cycleMs` options, and removes `refresh`: every read is a full read. `browse` asks for wubl manifests in a filter of their own.
