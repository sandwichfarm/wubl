# WASM modules in Studio

The experimental build adds **acid wasm** to the module browser alongside **acid**. Both instruments use the same notes, parameter locks and rendering clock. Each instance has its own sound and surface. The WASM guest paints its filter response and handles drags for cutoff and resonance.

## Try it

Use Node 26, pnpm 10.24.0 and Rust 1.88 or later. CI uses Rust 1.99.1. From the repository root, run

```sh
rustup target add wasm32-unknown-unknown
pnpm install --frozen-lockfile
pnpm dev:wasm
```

In Studio, select an empty track, add **acid wasm**, and open its surface. Drag right to raise cutoff and up to increase resonance. Move the surface between a panel and a floating window to see it redraw at the new size.

The song stores the built-in ID `acid-wasm` and its settings. Reopen it with a build that includes the module. The ordinary `pnpm dev` and `pnpm build` commands keep the original device list and need no Rust toolchain.

## Verify the production build

```sh
pnpm exec playwright install chromium
pnpm build:wasm
pnpm test:wasm
pnpm bench:wasm --quick
```

The last two commands reuse the production build. Rebuild after changing a module or running a command that regenerates the ordinary device registry. The parity tests compare buffers in memory. The Studio tests and [paired benchmark](bench-wasm.md) launch muted headless Chromium and require a silent Web Audio sink. Run `pnpm bench:wasm` for the full comparison.

## How Studio loads a module

1. [The registry builder](../scripts/build-devices.mjs) discovers a local device by its `wubl.json` with a browser title and a role of `instrument` or `effect`. Its directory name is the built-in ID. Set `"interactive": true` to reserve Studio's piano keys for the focused surface. The [Acid port](../devices/acid-wasm/) is a complete example.
2. [The WASM toolkit](https://github.com/napplet/wasm/tree/f68a2889b443cfde2e22e3e329beb1b1edd4f2ad) reads `napplet.json`, builds the Rust crate and writes `dist/app.wasm` and `dist/manifest.json`. Studio computes a SHA-256 pin over the exact bytes at build time and packages it alongside the bytes and manifest. Only the trusted build supplies this local pin. Address imports and song attachments keep their existing HTML verification path.
3. [The device host](../packages/host/src/index.ts) gives Kehto the pin, bytes, manifest and toolkit verifier. Kehto checks contract availability before starting the guest. Studio offers only `inc` to this projection. Acid requires `inc` and can use `theme` when available elsewhere. Missing requirements or an invalid artifact stop the mount.
4. The toolkit runs each instance in a dedicated worker and presents guest-drawn RGBA frames on a canvas. Studio controls the slot, input focus and export lock. The guest controls the pixels and interaction. A headless module can omit a surface.
5. Kehto assigns the module its own endpoint. Studio opens an [INC channel](https://github.com/napplet/naps/blob/005a70fd3e3f80f8221219c298c3a74170735b82/naps/NAP-INC.md) from an INC-only host peer. HTML and WASM modules share this routing path. The [wubl protocol](../packages/protocol/src/index.ts) stays inside channel payloads, including `hello`, configuration, sample timestamps, render requests and stereo blocks. A stopped or removed instance releases its channel, worker and surface. Studio closes each host peer when its final channel is released.

WASM support here is limited to modules bundled with Studio. The [WASM projection](https://github.com/napplet/naps/blob/c10e73c8ed0e81bc3e2421a3f336eed4defadb39/projections/wasm.md) also supports native hosts. It has no audio or wubl dependency. Another shell can mount the same artifact by satisfying its required contracts. To drive this particular instrument, a peer must also speak the wubl device protocol.

## Reproduce the dependencies

The [JavaScript toolkit](../package.json) and [Rust guest SDK](../devices/acid-wasm/Cargo.toml) pin the same [toolkit revision](https://github.com/napplet/wasm/tree/f68a2889b443cfde2e22e3e329beb1b1edd4f2ad). The draft Kehto packages still use their original release numbers. The [workspace overrides](../pnpm-workspace.yaml) pin matching shell, runtime and firewall archives from a single commit. The [snapshot instructions](https://github.com/dskvr/kehto-web/blob/3024579da2e92d16e6a09581d3bc122ba4f33927/README.md) identify the source revision, build tools, packing commands and checksums. Use the frozen lockfile for both ordinary and WASM builds.
