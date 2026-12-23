# @wubl/sdk

A wubl module uses NAP-FLOW for the device protocol. The SDK also exposes NAP-THEME, NAP-RESOURCE and wubl shell detection.

Most modules use `runDevice` from `@wubl/device`. A module implementing its own protocol can call `connectToWubl({ module, onFlow })`. The host supplies `window.napplet.flow` in the NIP-5D Web projection. The SDK includes structural types for [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web binary payloads](https://github.com/napplet/naps/pull/166).

A wubl flow uses format `wubl.device`, 48,000 ticks per second and capacity 256. Send `hello` with `transport: 'flow'` as a signal. Register signal, pull, cancellation and close handlers synchronously. A render pull carries the full render message. Check the interval with `isRenderPull(pull)`, then answer once with `flow.reply(pull.id, block)` or `flow.fail(pull.id, reason)`. The host supplies the clock. All other messages use signals.

`legacyDeviceApi(flow)` is for hosts running previously built devices. It adapts the historical inbound channel interface to the same FLOW handle, preserving the original module bytes. New modules should bind directly.

### Updating custom source

`runDevice` now connects directly. Hand-written devices can still supply
`connectToWubl({ module, onChannel })` or subscribe with
`incOnChannelOpened`. Both accept only host-opened device flows. Existing
published HTML can stay as it is.

The adapter accepts deferred replies until the host deadline. An older
block only identifies its start and length. When two deferred requests have
the same interval, replies are matched in request order. If a cancelled
request never replies, the first deferred answer for that interval can be
discarded to avoid replaying stale audio. A synchronous answer always belongs
to its current render call. Direct FLOW devices identify each request by ID.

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

The package is `@wubl/sdk` on JSR and `@wubl.one/sdk` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/sdk`; with npm either import `@wubl.one/sdk`, or alias it once in `package.json`: `"@wubl/sdk": "npm:@wubl.one/sdk@^0.1.0"`.

Docs: https://docs.wubl.one/dev/tooling/#wubl-sdk-and-wubl-shim · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
