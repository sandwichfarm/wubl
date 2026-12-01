## Problem

INC topic actions are gated on relay capabilities: `inc.emit` needs sender `relay:write` and recipient `relay:read`, and `inc.subscribe` and `inc.channel.open` need `relay:read` (`packages/acl/src/resolve.ts:145-173`).

NAP-INC has `Depends: none`, and its use cases include napplets that never touch a relay (nostr-agnostic audio devices, for example). A napplet that only discovers a peer over an INC topic must still be granted `relay` access, which a user reads as "network access". Observed under a kernl host: `inc.subscribe.result` came back `denied: relay:read` until `relay` was granted.

## Proposal

Give INC its own capabilities (for example `inc:emit`, `inc:subscribe`, `inc:channel`) rather than borrowing `relay:*`, so hosts can grant inter-napplet messaging without implying relay access. Keep a compatibility mapping for existing ACL stores if needed.

Related: #219.
