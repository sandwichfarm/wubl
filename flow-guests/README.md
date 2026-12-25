# Wubl FLOW processors

This Rust workspace builds two standalone WebAssembly guests for
`wubl.audio/1`. Acid is a monophonic instrument. Saturate is a stereo effect
with fourfold oversampling and 21 frames of reported latency. Each instance
owns 4 MiB of fixed memory and has no imports. Both run without a document,
an editor or an audio output device.

## Build and check

Start at the Wubl repository root with its workspace dependencies installed,
the pinned FLOW checkout at `vendor/flow` and Rust 1.95 or newer.

```sh
rustup target add wasm32-unknown-unknown
node flow-guests/build.mjs
cargo test --locked --workspace --manifest-path flow-guests/Cargo.toml
node --test --test-concurrency=1 flow-guests/tests/*.test.mjs
```

The build writes `flow-guests/dist/acid.wasm` and
`flow-guests/dist/fx-saturate.wasm`. To regenerate Studio's bundled artifacts
and their exact byte digests, run `node scripts/build-flow-guests.mjs`.
The guest build creates a link inside Cargo's target directory so the SDK
has a stable path during code generation. The portability test compares
two clean checkouts using the same toolchain and flags.

Run `pnpm coverage:guests` to check native and Wasm coverage separately.
It needs `cargo-llvm-cov` and the nightly toolchain pinned in
`scripts/coverage/rust-tools.mjs`, with `llvm-tools-preview` and the
`wasm32-unknown-unknown` target installed for that nightly.

## Session behavior

The shared `device` crate implements the Wubl profile on top of the FLOW
guest SDK. A single Wubl Hello in `Ready.description` declares each
processor's controls, pages and capabilities. Send `configure` and await
`ready` before rendering. Reconfiguration creates fresh DSP history at the
requested rate and reapplies the current patch. A `state.get` snapshot
contains parameters and a null `device` field. A patch stores no oscillator
phase, active notes or filter history.

One tick is one stereo frame of interleaved little-endian Float32 PCM.
Events use absolute frame positions in `[start, start + count)`. Equal times
preserve the supplied order, so per-note slide and accent can precede the
attack. Saturate accepts offline groups of two through eight complete
512-frame input blocks when no events, sidechain or recording are present.

Acid's optional 320 × 120 surface draws on the host's UI clock. Drag
horizontally for cutoff and vertically for resonance, or use the arrow keys
and hold Shift for fine adjustments. A gesture requests changes from the
host. The patch and audio change when the host schedules those events.

## Parity checks

The Node tests instantiate the compiled modules and compare their output
sample by sample with the TypeScript processors in `devices/acid` and
`devices/fx-saturate`. They replay the Acid score and seeded stream from
Wubl #177 across six rates and exercise Saturate's stereo response, ramps,
curve changes and dry delay. The shared 375-block preflight also checks
SHA-256 digests of the dry and processed PCM against the #196 reference.
The native tests independently check selected Float32 bit patterns,
gesture scheduling, state restoration and invalid input handling.
