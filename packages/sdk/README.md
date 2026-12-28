# @wubl/sdk

This package serves the historical Napplet interface. It includes NAP-FLOW types, theme and resource helpers, and wubl shell detection. Studio's compatibility frame exposes only the inbound device callbacks.

For a new standalone FLOW module, use [one HTML document](https://flow.wubl.one/guide/author.html#complete-gain-document) with `window.flow` or the [Wasm guest SDK](https://flow.wubl.one/api/rust.html). Studio chooses the protocol before launch. A guest cannot switch bindings.

## Napplet Web devices

Existing modules can use `runDevice` from `@wubl/device`. A module implementing its own protocol can call `connectToWubl({ module, onFlow })`. The host supplies `window.napplet.flow` in the NIP-5D Web projection. The SDK includes structural types for [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web binary payloads](https://github.com/napplet/naps/pull/166). The transfer proposal closed without merging.

The historical handle reports format `wubl.device`, 48,000 ticks per second and capacity 256. Register signal, pull, cancellation and close handlers synchronously. Send `hello` with `transport: 'flow'` as a signal. Each pull carries a full render message. Check the interval with `isRenderPull(pull)` and answer once with `flow.reply(pull.id, block)`. Calling `flow.fail(pull.id, reason)` on the active pull faults Studio's binding.

`legacyDeviceApi(flow)` adapts the historical inbound channel interface to a device handle. Studio installs this adapter **inside** a supervised frame before parsing the original HTML. The adapter exposes no signer, relays, network, persistent storage, outbound channels or peer discovery. Only the trusted adapter owns the private standalone FLOW endpoint.

### Updating custom source

`runDevice` now connects directly. Hand-written devices can still supply
`connectToWubl({ module, onChannel })` or subscribe with
`incOnChannelOpened`. Both accept only host-opened device flows. Existing
published HTML can stay as it is.

An older block identifies only its start and length. In Studio, the
[guest adapter](https://docs.wubl.one/dev/protocol/#historical-nap-flow) accepts one Work request at
a time, regardless of the capacity reported to old scripts. It can wait
for a deferred reply. A cancellation suppresses publication and keeps the
slot reserved until the outstanding request retires. A second answer
cannot consume another credit. Closing the frame withdraws authority from
pending callbacks.

When used independently with a handle supporting multiple pulls,
`legacyDeviceApi` allows answers for distinct intervals in any
order. It holds a repeated interval and all subsequent inputs until the
earlier answer arrives, even after cancellation. A reset rejects queued
renders. The adapter closes an overfull queue.

When rebuilding, use `onFlow`, handle controls with `onSignal` and reply to
each `onPull` with its exact ID. A reply received after cancellation cannot
complete another pull. The old peer and topic operations `incOpenChannel`,
`incEmit` and `incOn` have no equivalent in an isolated processor. General messaging
requires a separate host that explicitly grants it.

## Install

```sh
npm install @wubl.one/sdk        # npm
deno add jsr:@wubl/sdk           # Deno / JSR
npx jsr add @wubl/sdk            # JSR from Node
```

On JSR, import `@wubl/sdk`. On npm, import `@wubl.one/sdk` or keep the JSR import with the alias `"@wubl/sdk": "npm:@wubl.one/sdk"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/tooling/#wubl-sdk-and-wubl-shim · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
