# Acid in WebAssembly

This experimental module ports [Acid](../acid/src/device.ts) and its [filter surface](../acid/src/main.ts) to Rust. The oscillator, envelope, two filter slopes, drive, note stack, slide and accent all run in one WebAssembly guest. Both versions use the same eleven controls, page assignments and note effects. Drag the graph horizontally to change cutoff and vertically to change resonance. The shell schedules each edit on the sample clock.

## Build and check

From the repository root, with the workspace dependencies installed and Rust 1.88 or later available, run

```sh
rustup target add wasm32-unknown-unknown
pnpm devices:wasm
node devices/acid-wasm/test/parity.mjs
```

The [projection toolkit](https://github.com/napplet/wasm/tree/f68a2889b443cfde2e22e3e329beb1b1edd4f2ad) produces `dist/app.wasm` and an unsigned local `dist/manifest.json`. The built-in registry pins the hash of the exact module bytes. The local `wubl.json` supplies the browser title and category. Use `pnpm dev:wasm` to see **acid** and **acid wasm** together in Studio.

The parity suite uses the trusted in-process test harness only for this locally built guest. It compares actual PCM buffers against the TypeScript processor without opening an audio output. The seeded stress run compares 7,200 variable blocks at 32, 44.1, 48, 88.2, 96 and 192 kHz, allowing a maximum absolute error of 0.000001. The suite also runs the shared wubl conformance checks, varies block sizes and clock origins, and tests channel turnover, gestures, animation and theme changes. The Studio integration test exercises the worker and the shell's normal routing path.

## Contracts and surface

- [INC](https://github.com/napplet/naps/blob/005a70fd3e3f80f8221219c298c3a74170735b82/naps/NAP-INC.md) is required. The guest accepts one channel at a time and matches both the channel ID and its runtime-attested peer on delivery. The [wubl device protocol](../../packages/protocol/src/index.ts) lives entirely in the payload. It uses interleaved stereo Float32Array blocks with the original 16-bit base64 fallback. A shell that offers INC can load the guest. Playing it requires a peer that speaks the device protocol.
- [Theme](https://github.com/napplet/naps/blob/005a70fd3e3f80f8221219c298c3a74170735b82/naps/NAP-THEME.md) is optional. The guest uses Acid's original palette in Studio. Where exposed, the initial theme and subsequent updates recolor the graph using six-digit hex colors.
- The guest draws its own RGBA image at the supplied viewport size, capped at 1280 × 480 to bound frame traffic. It requests frames only after a visual change and during a 250 ms note flash. Pointer coordinates always use the physical viewport.
