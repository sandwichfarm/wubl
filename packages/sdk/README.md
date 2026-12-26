# @wubl/sdk

This package serves the historical Napplet binding. Use it for existing modules that rely on NAP-FLOW, NAP-THEME, NAP-RESOURCE or wubl shell detection.

For a new standalone FLOW module, use [one HTML document](https://flow.wubl.one/guide/author.html#complete-gain-document) with `window.flow` or the [Wasm guest SDK](https://flow.wubl.one/api/rust.html). Studio chooses the protocol before launch. A guest cannot switch bindings.

## Napplet Web devices

Existing modules can use `runDevice` from `@wubl/device`. A module implementing its own protocol can call `connectToWubl({ module, onFlow })`. The host supplies `window.napplet.flow` in the NIP-5D Web projection. The SDK includes structural types for [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web binary payloads](https://github.com/napplet/naps/pull/166). The transfer proposal closed without merging.

The historical binding uses format `wubl.device`, 48,000 ticks per second and capacity 256. Send `hello` with `transport: 'flow'` as a signal. Register signal, pull, cancellation and close handlers synchronously. A render pull carries the full render message. Check the interval with `isRenderPull(pull)`, then answer once with `flow.reply(pull.id, block)` or `flow.fail(pull.id, reason)`. The host supplies the clock. All other messages use signals.

`legacyDeviceApi(flow)` is for hosts running previously built devices. It adapts the historical inbound channel interface to the same FLOW handle, preserving the original module bytes. New modules should bind directly.

### Updating custom source

`runDevice` now connects directly. Hand-written devices can still supply
`connectToWubl({ module, onChannel })` or subscribe with
`incOnChannelOpened`. Both accept only host-opened device flows. Existing
published HTML can stay as it is.

An older block identifies only its start and length. The adapter can accept
answers for different intervals in any order. If an interval repeats before
the first answer arrives, the adapter holds the repeat and subsequent inputs
in order. This also applies after cancellation. A valid late block then drains
the cancelled request without reaching the mixer. Synchronous devices can
answer the same interval on every call.

Each delivered render must produce exactly one valid answer. If the original
device never answers, a repeat can wait until the caller cancels it, the host
deadline expires or the device closes. A reset rejects any renders still
waiting for delivery. If too many unanswered clocks or inputs accumulate,
the adapter closes the flow. A fresh device instance starts with no pending
work. Direct FLOW devices can immediately reuse the clock with a new ID.

When rebuilding, use `onFlow`, handle controls with `onSignal` and reply to
each `onPull` with its exact ID. A reply received after cancellation cannot
complete another pull. The old peer and topic operations `incOpenChannel`,
`incEmit` and `incOn` have no equivalent in an isolated processor. The new
minor release removes them. Keep projects that need the generic messaging
API on their existing SDK version until those operations are ported.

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
