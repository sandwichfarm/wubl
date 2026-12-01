Two questions from implementing NAP-INC (merged, `377bf93`) for sustained binary streams: audio PCM between sandboxed napplets and a shell-side mixer, over channels.

### 1. What may a payload be?

The Schemas give `payload` as `any`. On the NIP-5D web projection, kehto delivers it by structured clone, so a `Float32Array` arrives as a `Float32Array`, bit-exact. That is the cheapest encoding we measured: about 0.013 ms per 512-frame block, against JSON or base64 at several times that. But this is runtime behaviour, not contract. A runtime that JSON-serialises payloads, or estimates their size with `JSON.stringify`, silently turns typed arrays into objects (`{"0":…}`), or makes them expensive.

Should NAP-INC (or the web projection) say:
- that a payload is a **structured-cloneable value**, and runtimes SHOULD preserve typed arrays and `ArrayBuffer`s; and
- whether an optional **transfer hint** (transferable buffers) is in scope, or explicitly out of scope?

Without one of these, a napplet has to negotiate encoding out of band and assume the worst.

### 2. Does rate-limiting established channels conform?

*Channel management* says the shell "MUST forward `inc.channel.emit`…" and "MUST NOT perform per-message validation on channel messages after open". Is a per-message **rate budget** that drops emits a form of per-message validation, and so non-conformant? Or is it allowed, provided overflow closes the channel and notifies both endpoints, as the buffer-overflow rule requires? A runtime currently charges channel emits against a shared budget and drops them silently (kehto/web#547), and the spec could settle which reading is intended.

These are questions, not proposals. We have not changed any wire behaviour.
