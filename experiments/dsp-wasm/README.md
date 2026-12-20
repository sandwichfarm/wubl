# Experimental wubl DSP ABI

**Status** · Independent draft, disabled by default and blocked for release. This is a private host interface for two processors bundled with wubl. The portable [napplet/web binding in wubl#177](https://github.com/sandwichfarm/wubl/pull/177) has a different API and trust model. Neither implementation depends on the other.

The earlier [research PR](https://github.com/napplet/naps/pull/132) closed without merging. [napplet/naps#169](https://github.com/napplet/naps/pull/169) now carries the portable projection proposal. A portable implementation needs agreement on the capability contract and the Kehto loader, guest SDK and napplet build tools that implement it. Nothing here publishes a NAP, negotiates a new capability, loads a guest binary or allows arbitrary JavaScript in the host. A decision to ship this local ABI would require its own compatibility and security review.

`poly` and `fx-saturate` are Rust ports of the corresponding Studio devices and their DSP primitives. Their WebAssembly modules contain the DSP, including voice allocation, envelopes, oscillators and noise in `poly`, and oversampling, curve crossfades, tone, DC rejection and fractional dry alignment in `fx-saturate`. The browser and native Wasmtime hosts load the same bundled binaries.

## Running the two experiments

Open Studio with `?dsp=pool` for the worker experiment (B) or `?dsp=sync` for the callback experiment (C). The equivalent desktop settings are `WUBL_DSP=pool` and `WUBL_DSP=sync`. The latter needs a helper built with `wasm-dsp`. All other sessions use the existing sandboxed path. Both prototypes run only bundled code through existing authorized host routes.

Studio matches the device identifier **and** the bundled hash before routing audio through the local ABI. Parameter edits and automation still reach the NIP-5D surface over its authorized channel. Songs cannot supply executable bytes or ports. Export, unsupported processors and unsupported event batches use the compatibility path. The [playback checks](../../tests/bench/sweep/dsp.mjs) require visible per-stage activity, an audible recording, bypass and recovery, and repeated offline renders.

### B · Worker pool

One to eight host workers receive precompiled modules and private control and mixer ports. A chain stays on one worker, which can run its inserts without visiting the page between stages. Eligible final blocks go to the mixer by generation-tagged port. Web transfers a block-sized buffer. Electron clones a reusable block-sized scratch because its port bridge cannot transfer this buffer intact. Routes with a tap, sidechain dependency, shaped slot or bus return PCM to Studio for the remaining work. Mixed inserts reserve input in scheduler order.

A worker processes configuration and the first render in order on one port. The first blocks use the normal mixer connection until the direct port is acknowledged. Pending and reordered work is bounded. Port closure, timeouts and invalid replies quarantine the affected route. A normal cutover drains committed blocks up to an exclusive frame. Revocation cancels work immediately. The primary evidence is the completed stage count for each scheduled block. A worker that never rendered cannot qualify as a speedup.

### C · Audio callback

The synchronous path accepts direct Poly chains with up to eight saturation stages. Other routing stays on the regular path. It gates live input until the first successful block, preserving ordering with scheduled key events and expression. A 128-frame callback can forecast a due 512-frame block in one of the three preceding quanta. A native 256-frame callback at 48 kHz can prepare alternate tracks one callback early. Resampled or irregular callbacks retain the ordinary block path. Forecasts stay private until playback. Two rotating checkpoints allow a live event to invalidate an early render, replay the current block and regenerate its successor. At most 128 scheduled events and 32 live events enter a block.

Synchronous plan submission and DSP completion are separate events. The processor sends receipts after rendering. Their margin can be negative even during a clean run. Use the actual mixer and callback data for deadlines. Live timing in the capture harness ends inside the mixer. Hardware output time is additional. `?dsp=sync&dspBuffer=128` or `256` requests a numeric Web Audio latency hint, subject to the browser’s choice.

## Build and verify

```sh
rustup target add --toolchain 1.99.1 wasm32-unknown-unknown
experiments/dsp-wasm/build.sh          # Rebuild both checked-in modules
experiments/dsp-wasm/build.sh --check  # Compare rebuilt modules with the checked-in bytes
pnpm exec vitest run --project unit apps/studio/test/wasm-kernel.test.ts apps/studio/test/dsp-*.test.ts apps/studio/test/pool-*.test.ts
cargo test --locked --manifest-path experiments/dsp-wasm/wasmtime/Cargo.toml
cargo run --release --locked --manifest-path experiments/dsp-wasm/wasmtime/Cargo.toml --example stage_cost -- 2000
```

JavaScript tests compare both modules with the actual TypeScript definitions through the device core at sample-accurate event offsets. `reference.json` captures selected samples from TypeScript renders with fixed inputs, parameter changes, notes and panic. The JavaScript and Wasmtime tests each verify those reference samples. Normal Studio builds use the bundled artifacts and can run without Rust.

### Silent integration checks

Build the web app with `pnpm build`. On macOS, `pnpm desktop:build:dsp` also builds and packages the helper with Wasmtime. The benchmark always mutes Chromium and uses a simulated native clock. The simulated helper never opens a physical input, output or MIDI device.

```sh
for target in web desktop; do
  for mode in frame pool sync; do
    TARGET="$target" MODE="$mode" TRIALS=3 PROBES=8 pnpm bench:dsp
  done
done
# Full Chromium, still muted
CHANNEL=chromium TARGET=web MODE=sync TRIALS=3 pnpm bench:dsp
```

The test keeps the same Poly → Saturate song for the three paths. It checks the original sessions, actual processing, mixer output and repeated offline exports. It measures the bypass transition separately and forces a fault while a key is held. Inspect the JSONL under `test-results/sweep` for gaps, retriggers, dropped work and timing. A failed trial stays in the file. The onset ends at the captured mixer frame. Simulated time and browser latency estimates do not establish acoustic round-trip latency.

## ABI version 4

Each instance has eight independent device contexts. A context owns its effect histories, envelopes, oscillator phases, noise, smoothing, checkpoints and stereo buffers. The host owns the canonical parameter state and sample event scheduling. Devices have no custom project state beyond their parameters.

| Export | Signature | Behavior |
| --- | --- | --- |
| `dsp_abi_version` | `() -> i32` | Returns `4` |
| `dsp_select` | `(context: i32) -> i32` | Select 0–7. Invalid selection leaves the previous context active |
| `dsp_kind` | `() -> i32` | `1` for `poly`, `2` for `fx-saturate` |
| `dsp_latency` | `() -> i32` | Whole frames, `0` for `poly` and `21` for `fx-saturate` |
| `dsp_max_frames`, `dsp_param_count` | `() -> i32` | Buffer capacity in frames and number of parameters |
| `dsp_input_ptr`, `dsp_output_ptr` | `() -> i32` | Byte offsets into exported `memory` |
| `dsp_init` | `(sample_rate: f64) -> i32` | Set a finite positive sample rate and reset to initial state and parameters |
| `dsp_param` | `(index: i32, value: f64) -> i32` | Set a finite value using the original definition's zero-based parameter order |
| `dsp_note_on`, `dsp_note_off` | `(note: f64, velocity: f64) -> i32`, `(note: f64) -> i32` | Apply an instrument note event with finite arguments |
| `dsp_expression` | `(note: f64, bend: f64, slide: f64, pressure: f64) -> i32` | Update a held Poly note's expression. The effect ignores this event |
| `dsp_panic` | `() -> i32` | Apply the device's panic behavior |
| `dsp_checkpoint`, `dsp_restore` | `(slot: i32) -> i32` | Save or restore DSP state at slot 0 or 1. Each context keeps two independent states. PCM views are unchanged |
| `dsp_render` | `(frames: i32) -> i32` | Process 1–8192 frames in context 0 or 1–512 in the other contexts, overwriting that extent of the output |

Mutating calls return `0` on success, `-1` for invalid arguments and `-2` if the device has yet to initialize. The input and output buffers are interleaved stereo `f32`, starting at offset zero within each view. An unconnected effect receives zeros and an instrument ignores the input. The host applies events in order between render calls, including events at the start and end of the block. Each render call corresponds to one stretch of the original device render. Keep those stretch boundaries when comparing `poly` audio, because its voices draw from one noise stream in voice order.

There are no imports. The module declares unshared memory of exactly eight 64 KiB pages and uses fixed DSP storage. The Wasmtime host limits memories, tables and instances and supplies a finite fuel budget per call. Native hosts can share compiled modules via `WasmDspEngine` and borrow direct PCM views from each kernel. Wasmtime currently gives each processor its own store and uses context zero. On the web, a worker or worklet can create up to 16 instances per kind, reusing free contexts to avoid Chromium’s limit on simultaneous memories. Each call selects its context, and reuse resets the device and clears the views. These contexts share one trusted binary’s address space. Isolation from third-party code still comes from the sandbox. Never accept guest-provided binaries.

Browsers do not expose Wasmtime-style fuel. The browser hosts admit only the two audited, import-free binaries. Frame, stage, queue, event and memory bounds limit their work. A worker can be terminated. An AudioWorklet cannot preempt arbitrary code, so these checks do not make a general-purpose plug-in sandbox.

A route failure restores the parameter mirror, held keys and expression at the first playable queued block. A release tail is tracked using envelope estimates and the most recent audio clock. Reinstantiation can change oscillator phase, noise history, the precise end of a tail or the contents of an effect delay. Normal callback replay uses the actual saved processor state. Do not equate live fault recovery with sample-exact uninterrupted rendering.

Poly receives expression in the existing `data` event with the payload `{ action: 'expression', note, bend, slide, pressure }`. Bend uses semitones (−48 to 48), slide ranges from −1 to 1, and pressure ranges from 0 to 1. The kernel clamps finite inputs, slews over about 3 ms, resets expression on attack, and leaves release tails alone.

## Desktop callback experiment

```sh
cargo build --locked --release --features wasm-dsp --manifest-path apps/desktop/audio/Cargo.toml
cargo test --locked --features wasm-dsp --manifest-path apps/desktop/audio/Cargo.toml
WUBL_TEST_NATIVE_DSP="$PWD/apps/desktop/audio/target/release/wubl-audio" \
  node --test apps/desktop/test/host.test.cjs
```

Launch the feature-enabled desktop helper through Studio with `WUBL_DSP=sync`. The optional feature adds Wasmtime to the helper. The native route takes a `poly` instrument with up to eight `fx-saturate` stages. Chains that require routing or track processing run through the regular audio path.

A setup thread instantiates and reclaims Wasmtime chains outside the callback. A pending replacement can supersede an unopened request on the same track. At most 128 prepared chains can overlap during a full 64-track cutover. Native rendering waits for the installation acknowledgement. The callback places the result in the existing mixer ring at the scheduled frame and reports one timing per stage. The incoming plan is bounded to 128 events in a 32 KiB packet. Open, close, events and replies carry a track and generation token. An obsolete token cannot alter its replacement. Close releases the slot to ordinary PCM. The cumulative over-budget callback counter survives coalesced meter reports.

Interactive note and expression events land on the next callback's project frame. A tap received in one callback keeps one sample between its attack and release, even across a block boundary. When audio from the current block has already played, the callback restores each stage's checkpoint and rerenders the block with the new events inserted. The mixer plays the new suffix and the device keeps the resulting state for the next block. This path keeps scheduled event boundaries and the shared voice-noise order. A hardware buffer and a chain's reported effect delay still contribute to audible latency.

On supported output devices, `WUBL_DSP=sync WUBL_DSP_BUFFER=128` requests a 128-frame hardware callback. `256` is also available. The feature-enabled helper applies the preference only in sync mode. It keeps the device default for an unsupported size and retries the default if the host refuses the stream. CPAL can vary the actual callback size. The native `buffer` meter reports the size delivered by the driver. Smaller buffers shorten the time until a live event can reach the callback and give the DSP less time per deadline. The simulated test driver uses 128 frames, or 256 when the enabled sync experiment requests it. It does not open a sound device.
