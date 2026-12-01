## Problem

NAP-INC (merged, napplet/naps@377bf93, *Channel management*) says the shell **MUST** forward `inc.channel.emit` to the peer as `inc.channel.event`, and **MUST NOT** perform per-message validation on channel messages after open (auth-on-open).

kehto correctly skips ACL for established channel actions (`packages/acl/src/resolve.ts:160-173`). But when a permissions coordinator is configured, every `inc.*` envelope, `inc.channel.emit` included, is charged against the shared storage/INC/config temporal budget. On exhaustion the emit is **silently dropped** (`packages/runtime/src/runtime.ts:303-326`; the correlated denial is sent only for `subscribe` and `channel.open`).

So a channel used for what the spec says channels are for ("sustained data streams") loses messages silently once traffic outgrows a budget sized for UI control. Measured with a kernl host that has a coordinator: a 512-frame stereo PCM stream (~94 msg/s per napplet) is throttled within seconds.

## Proposal

One of the following, in order of preference:

1. Established-channel traffic (`channel.emit`, `channel.broadcast`) is **not charged** after open, matching NAP-INC's auth-on-open model.
2. Or: channel traffic gets **its own host-configurable budget**, separate from storage/config.
3. In either case, **never drop silently**. NAP-INC already defines a terminal path ("On overflow it MUST close the channel and notify both endpoints instead of silently dropping"), so budget exhaustion on a channel should close it with `inc.channel.closed { reason }`.

Related: #331, #381.
