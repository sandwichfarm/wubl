# Rust, the studio and its hosts

The [Cargo workspace](../rust/Cargo.toml) builds libraries for native code and WebAssembly. The browser receives a directory of static files. Desktop installs that same directory with three native programs. [wubl live](../iso/README.md) runs the Linux desktop build. Each studio uses the same Svelte views and a single Rust scheduler running as WebAssembly in the renderer.

## Build requirements

Use Node 26 and pnpm 10.24.0. CI uses Rust 1.99.1, the `wasm32-unknown-unknown` target and wasm-bindgen CLI 0.2.130. Keep the CLI version aligned with the workspace manifest. The WebAssembly build of the publication verifier also compiles C code.

| Build machine | C toolchain for the web build |
| --- | --- |
| Linux | Clang and LLVM including `llvm-ar`. On Ubuntu install `build-essential clang llvm`. |
| macOS | Install the Xcode command line tools and Homebrew LLVM. The build looks under both common Homebrew prefixes for the WebAssembly backend. |
| Windows | Install the MSVC Rust toolchain, Visual Studio C++ Build Tools, Windows SDK and LLVM. Put Clang and `llvm-ar` on PATH. |

If the default compiler lacks the WebAssembly target, set `CC_wasm32_unknown_unknown` and `AR_wasm32_unknown_unknown` to the full paths of the LLVM tools. These variables apply only to the Wasm build. A [desktop build](native/README.md) also needs the system audio development libraries.

```sh
rustup toolchain install 1.99.1 --profile minimal --component rustfmt,clippy --target wasm32-unknown-unknown
export RUSTUP_TOOLCHAIN=1.99.1
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install --frozen-lockfile
pnpm build
```

The example uses a POSIX shell. In PowerShell, set `$env:RUSTUP_TOOLCHAIN = "1.99.1"`. Use `pnpm dev` for the development server. Run `pnpm build:rust` again after editing Rust. During development, `node scripts/build-rust.mjs --only=planner` rebuilds the engine that includes the planner. Rebuild all consumers after changing shared code.

## Static web build

Deploy all of `apps/studio/dist` together. For the homepage plus the studio mounted under `/app/`, use `pnpm build:site` and deploy `dist-site`. Serve the studio over HTTPS or a browser-trusted development origin. Use `application/wasm` for Wasm, JavaScript MIME types for worker scripts and the same paths and filenames emitted by Vite.

- All clock, editing, rendering, sample processing, storage and export operations run on the user's device. A file host serves the bytes. There is no application server, local background process, remote kernel or server-side rendering step.
- Features that a musician uses online still contact their existing destinations, including relays, file servers, signers and model providers. A saved publication can be verified from its bundled copies. Loading the studio from scratch still requires access to its static files.
- [The engine](../rust/engine) links nine crates into one download and one memory per execution context. The [builder](../scripts/build-rust.mjs) gives the worklet, relay client and verifier their own Wasm entry points. Generated JS, declarations and Wasm live under the owning package's ignored `src/generated` directory.
- For smaller downloads, wasm-bindgen removes its optional `name` section. Stack traces may show function indexes. Set `WUBL_WASM_NAMES=1` when building and testing a diagnostic distribution to retain Rust function names. Coverage builds and the standalone mixer always keep them.
- [Vite](../apps/studio/wasm.ts) loads the Wasm beside its generated bindings and initializes the functions used by each page or worker. Direct Node imports and benchmark bundles initialize the same compiled bytes synchronously. A worker that fetches Wasm accepts or queues its first message before awaiting initialization, or signals readiness before the host transfers work.

## Where the code runs

| Component | Rust responsibility | Host responsibility |
| --- | --- | --- |
| [Project](../rust/project) and [arrangement](../rust/arrangement) | Document checks, defaults, region edits, metadata, automation and tempo lanes | Preserve `wubl.project/1`, JS object identity, order, original file values and opaque module fields |
| [Edits](../rust/edits) | Revision timeline, bounded history, rollback and authority checks | Svelte updates, musician and agent actions, prompts and persistence |
| [Clock](../rust/time) and [planner](../rust/planner) | Convert ticks and frames, adapt render lead, plan frozen audio spans, advance the resident playhead and schedule launches, notes, automation, recording and preview events | Supply measured clock and pressure data, the current revision and device defaults. Dispatch guest messages and retain PCM buffers |
| [Samples](../rust/sample) | Zone selection, sample timing, resampling, time stretch and clip playback | Decode, store and address PCM, transfer work to the stretch worker |
| [Routing](../rust/routing) and [signal](../rust/signal) | Group and return order, sidechains, input buffering, delay, gain, strip and slot processing, job deadlines, module health and restart decisions | Connect device ports, supply timestamps, hand off buffers and deliver replies in the right generation |
| [Mixer](../rust/mixer) and [worklet](../rust/worklet) | Mix stereo rings, clicks, clipping, meters and sample-clock controls | Web Audio on the web or [CPAL and MIDI](../apps/desktop/audio) on desktop |
| [Export](../rust/export) | Render progress, ordered stem sums, WAV data, metadata and deterministic dither | Run module frames, handle cancellation, download files and perform optional MP3 encoding |
| [Verification](../rust/verification) | Resolve signed publications with Kehto Rust and verify bytes before opening the entry point | Bind the address, supply files, retain offline copies and mount the sandbox |
| [Community](../rust/community) | Apply admission, ordering, privacy and relay-selection rules | Own per-account sessions, signer consent, connections, caching and delivery |

### Audio

The project clock remains in sample frames. The studio calls the planner for a whole window, preserving the existing 512-frame module render contract. Desktop consumes timestamped blocks in the native `wubl-audio` process. The browser compiles an import-free mixer before connecting the [AudioWorklet](../apps/studio/src/audio/worklet.ts). On browsers that cannot clone the compiled module, the constructor can instantiate the original bytes. Both paths wait for the mixer to acknowledge its version.

The browser and native mixer preserve their previous rounding points. Each platform has a separate reference. Compare the same platform before and after the change, then use the deterministic offline WAV to check the shared output. A simulated clock measures correctness of the host and mixer. Measuring physical latency requires an actual device.

### Module compatibility

Modules keep the NIP-5D **Web projection**. They run in opaque, sandboxed frames with the existing SDK, permissions and NAP-INC channels. They can negotiate the existing typed stereo PCM path or its legacy encoding. The host still distinguishes bundled modules, local Workbench sources and signed publications.

Kehto Web and Kehto Rust are host libraries. Compiling host code to Wasm leaves the module format unchanged. A future **WASM projection** can use its own execution adapter at the module boundary. That work depends on its separate specification.

The [matched routing trials](../tests/bench/router/README.md) compare Kehto Web with a Rust adapter that preserves typed arrays and routes the same channel traffic. At 64 modules the Rust adapter increased CPU time in all six paired browser and desktop trials. Kehto Web remains the router on both targets. The host can register two independent live endpoints with the same signed publication identity. An explicit self-channel can deliver a direct message. Broadcasts exclude the sender.

The host and studio both consult the deadline policy exposed by `@wubl/engine/lifecycle`. The host also uses `@wubl/engine/slot` for stateless insert math. Neither import exposes the project or the editor to a guest.

### Native services

The [macOS shell trial](../tests/bench/shell/README.md) kept the original studio and audio helper fixed while comparing Electron with Tauri and WKWebView. The WebKit host used less memory. At 64 modules it missed startup audio in all three trials. The Electron host passed all three, so desktop keeps its Chromium interface.

The desktop package installs `wubl-audio`, `wubl-verify` and `wubl-relay` under the application's resources directory, with `.exe` on Windows. The verifier and the relay pool use separate message ports, outside the audio pipe. The native relay service uses rustic-applesauce. The web worker uses browser WebSockets. Account credentials and user approvals remain in the existing trusted signers.

Before a social operation, the desktop host asks Chromium for the proxy route for that exact WebSocket URL. A single direct route gets a one-use grant to the native service. A proxy route stays in the browser. Closing the account session revokes outstanding grants and ends its relay process. Module address discovery uses its existing browser relay queries. A published module's signature and file hashes are checked by the Rust verifier on both paths.

### Dependency patches

| Library | Tracked change | Where it runs |
| --- | --- | --- |
| [Kehto Rust](https://github.com/kehto/rust/pull/4) | Opt in to Web-compatible text decoding and manifest validation. [Pinned revision](https://github.com/kehto/rust/commit/ded314923be69dfe4e81d88dde29e83c578ff725) | Native verifier and lazy browser worker |
| [Kehto Web](https://github.com/kehto/web/pull/575) | [Runtime 0.33.0 patch](../patches/@kehto__runtime@0.33.0.patch) for self-channel broadcast and cleanup | Browser, desktop and live NAP-INC |
| [Rustic Applesauce](https://github.com/hzrd149/rustic-applesauce/commit/6c7bc2e12895e329dfc52bc705b56fc6570ffd56) | [Bounded delivery](https://github.com/hzrd149/rustic-applesauce/pull/13) and [caller-supplied WebSocket streams](https://github.com/hzrd149/rustic-applesauce/pull/12) at a combined revision | Desktop and live social relay service |
| [Kehto Rust typed channel values](https://github.com/kehto/rust/pull/5) | Host-routed structured values, including shared typed views and large samples | Comparative benchmark only |

When updating a pin, rerun its integration and parity tests. Remove the pnpm patch once the locked runtime includes the fix. Keep the published device SDK and negotiated wire format independent from the host build.

## Verification

Run the following from the repository root after installing the build tools.

```sh
pnpm build
pnpm type-check
pnpm test:rust
pnpm test
pnpm test:parity
pnpm exec playwright install chromium firefox webkit
WUBL_ENGINES=chromium,firefox,webkit pnpm test:static
WUBL_ENGINES=chromium,firefox,webkit node tests/e2e/worker-start.mjs
WUBL_ENGINES=chromium,firefox,webkit node tests/e2e/song-file-address.mjs
pnpm test:e2e
```

The static checks exercise both deployment roots, disconnected playback, editing, saving, reloading and WAV export. The worker check delays Wasm responses and submits two jobs immediately, then another after startup. For isolated browser journeys, `node scripts/studio-journeys.mjs --skip-network` omits the public relay lookup in acceptance. CI installs `nak` 0.17.2 for the local remote-signer exercise.

| Further checks | Instructions |
| --- | --- |
| Frozen traces and seeded comparisons | [Engine parity](../tests/parity/engine.md) |
| Musician controls, agent tools and authorization checks | [Musician and agent replay](../tests/parity/actions/README.md) |
| Upgrade, downgrade and file exchange on copies of old profiles | [Profile parity](../tests/parity/upgrade.md) |
| Rust coverage by target | [Native and Wasm instrumentation](../scripts/coverage/rust.md) |
| Web, Svelte, module, worker, worklet and desktop coverage | Run `pnpm desktop:build` followed by `pnpm coverage:web --desktop --journeys --base=origin/main`. See `test-results/coverage/journeys`. |
| Additional editing, instrument, account and publishing journeys | Use `--extended-journeys` in place of `--journeys`. See `test-results/coverage/extended`. The report keeps the test-only builds and their source maps separate. |
| Algorithm timings and regression cases | [Rust engine](performance/rust-kernels.md) and [community queries](performance/rust-community.md) |
| Audio pressure and deadlines | [Matched performance sweeps](../tests/bench/sweep/README.md) |
| Native packaging and device checks | [Desktop verification](native/README.md#verification) |
| Boot, sound and writable data on removable media | [Live image](../iso/README.md) |

Run the full browser suite and timing tests separately. Both coverage modes exercise the CLI, workers, virtual capture and 50 bundled modules. The extended mode also profiles the action replay, OP-1, Prism and a second pass over the modules without minification. That pass uses an in-memory registry so a collapsed source-map segment in the release build can be measured statement by statement. The two sets of guest artifacts have independent byte checks and separate coverage rows. The longer Nostr journey includes signer and upload timeouts that can expire under instrumentation. CI runs that journey with the original deadlines and no profiler.

The source inventory covers handwritten application code. Keep the uncovered files, target-specific counts and raw reports alongside the summaries. A passing trace only establishes the behavior it exercises.
