## Problem

A shell that owns a resource napplets stream to (an audio clock and mixer, say) cannot be a NAP-INC channel peer itself. INC endpoints exist only for napplet sessions: `createIncEndpoints` binds ids to a `SessionEntry` (`packages/runtime/src/inc-endpoints.ts:59-110`), and delivery always goes through `originRegistry.postToNapplet` over a port (`packages/shell/src/hooks-adapter.ts:63-67`).

The workaround used in a prototype today is a **loopback session**: register an inert `about:blank` frame's `contentWindow` in `originRegistry` and feed the bridge a synthetic `napplet.hello` with a `MessageChannel` port (the same thing the injected prelude does, `napplet-namespace.ts:175-178`). The host then calls `inc.channel.open { target: runtime.getIncEndpointId(windowId) }` (`inc-handler.ts:139-150`, `runtime.ts:128-140`). It works, routes through the real runtime, and measured 0 underruns streaming 24 PCM channels. But it needs a fake Window, costs a second structured clone per message, and inherits napplet caps such as `MAX_CHANNELS_PER_WINDOW = 32` (`inc-handler.ts:35`). The 33rd channel fails with `channel limit reached`.

## Proposal

A first-class host endpoint, for example:

```ts
const ep = runtime.registerHostEndpoint({ deliver(envelope) { /* shell-side handler */ } });
ep.id; // an endpoint identifier, distinct and never reused (NAP-INC Schemas)
ep.send({ type: 'inc.channel.open', id, target });
ep.dispose(); // closes its channels with inc.channel.closed to peers
```

- It gets the same routing and ordering guarantees as napplet endpoints (opened before closed, channel handle before events).
- Its channel cap is configurable by the host, independently of the per-napplet cap.
- It does not need a frame, an origin registration or a synthetic hello.

Found while building a shell that streams audio between sandboxed napplets over NAP-INC channels (napplet/naps@377bf93).
