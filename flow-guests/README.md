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

## Package boundary

Acid and Saturate depend on `wubl-flow-device`. That package owns the
FLOW SDK dependency, exported descriptor and callbacks, value conversion
and Wubl profile checks. A device implements [`Module`](device/src/lib.rs),
declares controls and a [`Panel`](device/src/panel.rs), and registers its
name and role with `register!(instrument Acid, "acid")` or
`register!(effect Saturate, "fx-saturate")`. A conflicting role is a
compile-time error. [Gesture and drawing types](device/src/surface.rs)
let a device update a surface without reading or writing protocol records.

The two compiled artifacts retain the existing `wubl.audio/1` mailbox ABI.
A rebuild changes their digests. Saved projects need their original
artifacts and independently authorized pins.

## Session behavior

A single Wubl Hello in `Ready.description` declares each processor's
controls, pages and capabilities. The offered frame rate must be in
8,000–768,000 Hz. Send `configure` at that same rate and await `ready`
before rendering. Reconfiguration at the negotiated rate creates fresh DSP
history and reapplies the current patch. Open a new binding to change the
sample rate. A mismatched configuration ends the binding. A `state.get`
snapshot contains parameters and a null `device` field. A patch stores no
oscillator phase, active notes or filter history.

One tick is one stereo frame of interleaved little-endian Float32 PCM.
Events use absolute frame positions in `[start, start + count)`. Equal times
preserve the supplied order, so per-note slide and accent can precede the
attack. Saturate accepts offline groups of two through eight complete
512-frame input blocks when no events, sidechain or recording are present.

Acid's optional 320 × 120 surface draws on the host's UI clock. Drag
horizontally for cutoff and vertically for resonance, or use the arrow keys
and hold Shift for fine adjustments. A gesture requests changes from the
host. The patch and audio change when the host schedules those events.

## Memory and processing

The Wubl adapter borrows the exact input and output slices from the guest
SDK. It checks lengths, framing and clock flags before rendering. It scans
the main input for non-finite samples before advancing any channel history.
A finite mixer bus may exceed ±4. An unused sidechain still has to occupy
the declared span. Reading a stereo pair converts each little-endian f32 to
the processor's f64 arithmetic. The final conversion writes each sample
directly into the caller's result slice. There is no intermediate audio
plane. The SDK zeroes the destination to preserve the standard callback
contract, including the case of partially written outputs.

The compiled binding retains the v1 Work header. At mount the Wubl host
can enable scalar tempo only for the exact current compiled build with an
independently approved application pin. For an event-free, playing live
interval of 512 frames with no recording, sidechain or extra flags, the
bounded metadata field carries just positive finite BPM. The 4,096-byte
output is mandatory. The input is empty or, for an effect, one 4,096-byte
main plane. A silent effect probe can omit the main plane. All other
intervals and older builds use the complete metadata map. Ordinary signed
modules and project contents cannot grant themselves this optimization.

The native [allocation tests](device/tests/processor/mailbox.rs) compare
the complete Rust SDK call against metadata decoding alone. Both processors
require zero heap allocations for the scalar call. Map decoding allocates
keys, event lists and values once per Work. Tests cap those allocations
independently at 128, 512 and 8,192 frames. The callbacks allocate nothing
after decoding in these cases, including scheduled events and grouped
renders. The signal path constructs controls, partial patch updates and
drawings separately from audio. Browser transport, private-memory ingress
and egress, metering and application scheduling incur separate costs.

## Parity checks

The Node tests instantiate the compiled modules and compare their output
sample by sample with the TypeScript processors in `devices/acid` and
`devices/fx-saturate`. They replay the Acid score and seeded stream from
Wubl #177 across six rates and exercise Saturate's stereo response, ramps,
curve changes and dry delay. The shared 375-block preflight also checks
SHA-256 digests of the dry and processed PCM against the #196 reference.
[Archive checks](tests/golden.test.mjs) admit four historical artifacts by
exact digest and descriptor and compare every current and archived plugin
pair against both PCM hashes. The native tests independently check selected
Float32 bit patterns, gesture scheduling, state restoration and invalid input handling.
