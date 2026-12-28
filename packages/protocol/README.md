# @wubl/protocol

This package defines Wubl’s device messages, `checkHello`, encoding negotiation, PCM codecs and parameter mapping in pure TypeScript.

## Standalone FLOW

The [single-file effect](https://flow.wubl.one/guide/author.html#complete-gain-document) uses `window.flow.define` and the [wubl.audio/1 profile](https://docs.wubl.one/dev/protocol/standalone). `AUDIO_PROFILE` names the profile. Both HTML and Wasm guests use one sample clock, stable event ordering and stereo little-endian Float32 PCM.

| Binding | Sender | Processor | Response |
| --- | --- | --- | --- |
| Native, explicitly negotiated | `encodeNativeAudioWork` | `decodeNativeAudioWork` provides a fresh writable destination | `decodeNativeAudioResult` validates and returns a view |
| Packed compatibility | `encodeAudioWork` | `decodeAudioWork` and `writeAudioResult` | `decodeAudioResult` |

For native work, supply the validated device description. Set the third argument, `exclusive`, to true only for the final reader of the entire main allocation. A grant covers any references outside the render payload, including custom properties on typed arrays. Keep borrowed inputs unchanged until the synchronous post or queue snapshot completes. Keep `bypass` private to the matching reservation through retirement. A main peak outside ±4 costs one immutable main-plane copy so the host can validate unchanged samples at their original positions.

The fourth argument, `scalarTempo`, defaults to false. Only approved application builds, including HTML with a verified native archive permit, can use a numeric tempo for a playing 512-frame interval with no events, sidechain, flags or extensions. Authored documents keep the complete metadata map. Validate paired reports with `decodeAudioReport` and commit them only with accepted audio. See the [render contract](https://docs.wubl.one/dev/protocol/standalone#render-an-interval) for ownership, limits and projection layouts.

For a private post to a separate host worker, import `isolateRenderForHost` from `@wubl/protocol/host`. Post its `payload` and `transfer` together immediately. It isolates pooled subranges and nested event bytes before structured cloning. The receiving host validates PCM and retains peak evidence once. This subpath keeps the worker's metadata codec out of the guest entry.

## State and sample credit

Use `encodeShellControl` and `ShellSignalReceiver` for ordered controls. A bundled surface can save a string of up to 131,072 UTF-16 code units with `SurfaceStateSender`. When a wide string and its header would exceed 256 KiB, the sender transmits a 128-unit prefix. `SurfaceStateReceiver` checks the announced length and serial. The guest waits for `state.ack` before sending the remaining units with `state.end`. Only a complete current save can update the project. This receipt is independent of `sample.ack` for a sample upload. See [surface saves and restores](https://docs.wubl.one/dev/protocol/standalone#surface-saves-and-restores) for the formats.

## Historical Napplet binding

`WUBL_FLOW` preserves the `wubl.device` callback contract with 48,000 ticks per second and nominal capacity 256. The interface comes from [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web transfer draft #166](https://github.com/napplet/naps/pull/166). Both proposals closed without merging.

Studio's [guest adapter](https://docs.wubl.one/dev/protocol/#historical-nap-flow) accepts one historical Work request at a time. It correlates the `block` with its pull, converts any required `i16b64` inside the frame and sends a native Float32 Result. The device protocol remains at 0.6.0. The host records `transport: 'legacy'` only for the historical inbound INC callbacks. The diagnostic grants no permissions and cannot select a carrier.

## Install

```sh
npm install @wubl.one/protocol        # npm
deno add jsr:@wubl/protocol           # Deno / JSR
npx jsr add @wubl/protocol            # JSR from Node
```

On JSR, import `@wubl/protocol`. On npm, import `@wubl.one/protocol` or keep the JSR import with the alias `"@wubl/protocol": "npm:@wubl.one/protocol"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/protocol/ · every package: https://docs.wubl.one/dev/tooling/packages
