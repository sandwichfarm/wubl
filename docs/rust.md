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

Modules keep the NIP-5D **Web projection**. Browser, desktop and wubl live mount each instance in an opaque sandbox. Kehto opens one `wubl.device` flow on the authenticated frame's existing private port. The studio grants only `flow`. Processing is local, works offline and has no access to the signer, relays, network or persistent storage.

The experimental binding uses the [FLOW text at 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md). Binary payloads use the transfer rules in [Web proposal #166](https://github.com/napplet/naps/pull/166). Both that proposal and [FLOW #170](https://github.com/napplet/naps/pull/170) closed without merging. [Wubl #205](https://github.com/sandwichfarm/wubl/issues/205) tracks interoperability and the pinned dependencies. The [NIP-5D proposal](https://github.com/nostr-protocol/nips/pull/2303) still specifies JSON objects for the whole envelope. The sandbox and registration work with this binding, but binary conformance requires a change to the wire specification.

At 48,000 ticks per second each tick names one stereo frame. A flow permits up to 256 outstanding pulls. A pull carries a `render` for exactly its start and length. Only one `block` can satisfy the pull ID and interval. Other messages use signals. Typed arrays retain their precision. The binding clones by default and can transfer exclusively owned buffers. Devices can still negotiate the legacy `i16b64` block encoding.

Bundled devices use FLOW directly. For older modules, a [guest-side adapter](../packages/sdk/README.md#updating-custom-source) translates the existing API to the same binding and stamps the outgoing `hello` with `transport: "legacy"`. Direct devices report `transport: "flow"`. The [migration hint](../site/dev/agents/runtime-modules.md#helping-with-an-upgrade) is advisory. It never authorizes access or silently changes a module. The host still distinguishes bundled modules, local Workbench sources and signed publications, preserving the original HTML and hashes.

Old blocks have no request ID. The adapter keeps one unanswered render per start and length. It holds a conflicting repeat and later inputs in order, even after cancellation, until a valid old answer arrives. If that answer never arrives, the caller can cancel or restart the device. It retains up to 256 cancelled clocks and 256 waiting inputs with a 256 MiB budget that counts whole backing stores. Exceeding either limit closes the flow. A configuration change rejects any undelivered renders before resetting the processor.

Kehto Web and Kehto Rust are host libraries. Compiling host code to Wasm leaves the module format unchanged. A future **WASM projection** can use its own execution adapter at the module boundary. That work depends on its separate specification.

See the [direct comparison of both FLOW hosts](performance/rust/flow-hosts.md) for the current placement. The [earlier router trials](../tests/bench/router/README.md) measured the former INC path.

The host and studio both consult the deadline policy exposed by `@wubl/engine/lifecycle`. The host also uses `@wubl/engine/slot` for stateless insert math. Neither import exposes the project or the editor to a guest.

### Worker placement

The default keeps Kehto and the render chain on the Studio thread. The other placements remain opt-in. FLOW binds each processor when Kehto authenticates the frame, so these routes need no INC endpoint lookup.

| Web query | Kehto runtime | Render chain |
| --- | --- | --- |
| None | Studio | Studio |
| `?sink=worker` | Studio | Independent worker |
| `?kehto=worker` | Runtime worker | Studio |
| `?kehto=worker&sink=worker` | Runtime worker | Same worker as the runtime |

Desktop uses `WUBL_RUNTIME_WORKER=1` and `WUBL_SINK_WORKER=1`. The two private host links carry device and render controls. Guests see only the original authenticated port. When the browser denies construction of the combined worker, the Studio can keep the independent sink and run Kehto on the Studio thread.

The [browser coverage run](../scripts/coverage/web-profile.mjs) checks the reported placement, demand for sink blocks, virtual input and the complete exported WAV for every row. It also blocks worker construction and interrupts each control port transfer in turn. A failed transfer must release the partially started runtime immediately so that an independent worker or the Studio thread can bind all devices. The [startup probe](../tests/e2e/worker-start.mjs) delays Wasm while the worker is receiving its first messages.

### Native services

The [macOS shell trial](../tests/bench/shell/README.md) kept the original studio and audio helper fixed while comparing Electron with Tauri and WKWebView. The WebKit host used less memory. At 64 modules it missed startup audio in all three trials. The Electron host passed all three, so desktop keeps its Chromium interface.

The desktop package installs `wubl-audio`, `wubl-verify` and `wubl-relay` under the application's resources directory, with `.exe` on Windows. The verifier and the relay pool use separate message ports, outside the audio pipe. The native relay service uses rustic-applesauce. The web worker uses browser WebSockets. Account credentials and user approvals remain in the existing trusted signers.

Before a social operation, the desktop host asks Chromium for the proxy route for that exact WebSocket URL. A single direct route gets a one-use grant to the native service. A proxy route stays in the browser. Closing the account session revokes outstanding grants and ends its relay process. Module address discovery uses its existing browser relay queries. A published module's signature and file hashes are checked by the Rust verifier on both paths.

### Dependency patches

| Library | Tracked change | Where it runs |
| --- | --- | --- |
| [Kehto Rust](https://github.com/kehto/rust/pull/4) | Opt in to Web-compatible text decoding and manifest validation. [Pinned revision](https://github.com/kehto/rust/commit/ded314923be69dfe4e81d88dde29e83c578ff725) | Native verifier and lazy browser worker |
| [Kehto Web](https://github.com/kehto/web/pull/576) | Open and retire flows for authenticated frames, including [worker registration teardown](https://github.com/kehto/web/pull/578) and [frame ownership checks](https://github.com/kehto/web/pull/580) | Browser, desktop and wubl live |
| [napplet Web](https://github.com/napplet/web/pull/391) | FLOW processor API, single-recipient transfers and [bounded shutdown](../packages/shim/README.md) | Kehto prelude and standalone shim |
| [Kehto Rust FLOW](https://github.com/kehto/rust/pull/7) | Rust scheduler, native host and browser example | Separate prototype. The Studio uses the Web host for iframe processing. |
| [Rustic Applesauce](https://github.com/hzrd149/rustic-applesauce/commit/6c7bc2e12895e329dfc52bc705b56fc6570ffd56) | [Bounded delivery](https://github.com/hzrd149/rustic-applesauce/pull/13) and [caller-supplied WebSocket streams](https://github.com/hzrd149/rustic-applesauce/pull/12) at a combined revision | Desktop and live social relay service |
| [Kehto Rust typed channel values](https://github.com/kehto/rust/pull/5) | Host-routed structured values, including shared typed views and large samples | Comparative benchmark only |

[Rebuild the guest and host pins](../scripts/flow/README.md) from clean upstream checkouts. When updating a pin, rerun its integration and parity tests. Retire local patches when the locked releases include the changes. Keep the device SDK and negotiated wire format independent from the host build.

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

`pnpm test:rust` runs the [mixer precision](../rust/mixer/tests/mix.rs) and [planner parameter](../rust/planner/tests/parameters.rs) cases on both native and wasm32. These tests exercise public Rust calls directly. The coverage report lists their profiles separately from the studio and worklet measurements.

The static checks exercise both deployment roots, disconnected playback, editing, saving, reloading and WAV export. The worker check delays Wasm responses and submits two jobs immediately, then another after startup. For isolated browser journeys, `node scripts/studio-journeys.mjs --skip-network` omits the public relay lookup in acceptance. CI installs `nak` 0.17.2 for the local remote-signer exercise.

| Further checks | Instructions |
| --- | --- |
| wubl live | [Offline boot, audio, drive removal and storage checks](performance/rust/live.md) |
| Performance comparisons | [Port assessment and open issues](performance/rust/assessment.md), [power, thermal state and machine load](performance/rust/conditions.md) |
| Regression and parity checks | [41 groups and 68 Studio journeys](performance/rust/checks.md), [compatibility findings and known limitations](performance/rust/regressions.md) |
| Coverage measurements | [Coverage tables and comparison checks](performance/rust/coverage.md), [executable lines by file](performance/rust/runs/source-coverage.csv), [Rust counts](performance/rust/runs/rust-coverage.json.gz) and [browser and desktop counts](performance/rust/runs/web-coverage.json.gz) |
| Static startup and sign-in | [Cold visits, bytes at idle and the first offline sign-in menu](performance/rust/startup.md#opening-sign-in-after-the-site-goes-offline) |
| Publishing and playback | [Scheduling approved signatures and measuring the time left for audio](performance/rust/publishing.md) |
| Frozen traces and seeded comparisons | [Engine parity](../tests/parity/engine.md) |
| Processor parity | Run `pnpm devices` in a separate checkout at `7023da4`. Then run `node tests/parity/devices/compare.mjs --reference=/path/to/that/checkout --rows` here for all bundled devices, live and offline. |
| Musician controls, agent tools and authorization checks | [Musician and agent replay](../tests/parity/actions/README.md) |
| Upgrade, downgrade and file exchange on copies of old profiles | [Profile parity](../tests/parity/upgrade.md) |
| Rust coverage by target | [Native and Wasm instrumentation](../scripts/coverage/rust.md) |
| Web, Svelte, module, worker, worklet and desktop coverage | Run `pnpm desktop:build` followed by `pnpm coverage:web --desktop --extended-journeys --require-full --base=origin/main`. See `test-results/coverage/extended`. |
| Shorter coverage check | Use `--journeys` in place of `--extended-journeys` and omit `--require-full` to collect a partial report under `test-results/coverage/journeys`. |
| Algorithm timings and regression cases | [Rust engine](performance/rust-kernels.md) and [community queries](performance/rust-community.md) |
| Audio pressure and deadlines | [Matched performance sweeps](../tests/bench/sweep/README.md) |
| Linux browser and CI diagnostics | [Clock stalls, playback, profiling and checks by job](performance/rust/linux.md) |
| Rendering and export | [Processor timing, audio parity and grouped export replies](performance/rust/rendering.md) |
| Editing during playback | [Matched 24-device runs and the earlier concurrent failure](performance/rust/editing.md) |
| FLOW costs | [Payload checks and request preparation](performance/rust/flow-processing.md), [transferring and copying guest output](performance/rust/guest-buffers.md) |
| Native packaging and device checks | [Desktop verification](native/README.md#verification) |
| Boot, sound and writable data on removable media | [Live image](../iso/README.md) |

Run the full browser suite and timing tests separately. Both coverage modes exercise the CLI, workers, virtual capture and 50 bundled modules. The extended mode also profiles the action replay, OP-1, Prism and a second pass over the modules without minification. That pass uses an in-memory registry so a collapsed source-map segment in the release build can be measured statement by statement. The two sets of guest artifacts have independent byte checks and separate coverage rows. The longer Nostr journey includes signer and upload timeouts that can expire under instrumentation. CI runs that journey with the original deadlines and no profiler.

Precise V8 coverage disables optimized execution. The [profiler](../scripts/coverage/web-cdp.mjs) saves its counters before each real-time check. [OP-1](../tests/e2e/op1.mjs) measures 1.5 seconds per instrument and five seconds for the eight-module rig. [Prism](../tests/e2e/prism.mjs) measures four seconds each for unison and modulation. Each test then records an additional window of the same length with precise counters enabled. The ordinary browser suite runs both journeys on the release build without a profiler. OP-1 screenshots go to `test-results/op1`.

The extended profile measures Torus lifecycle events, individual Svelte components and Prism input ranges in separate builds with their own source maps. For example, the Torus component check blocks Wasm compilation to exercise the device's recovery path.

The source inventory covers handwritten application code. The report lists every missed executable line. Use `--require-full` to fail on a missed executable line anywhere in the inventory. Use `--require-changes` to limit the check to lines added since the base commit. CI requires full line coverage. The application and Rust measurements run in parallel on separate Linux runners. Each uploads its own report, even when the other job fails. In Linux CI, the unpacked desktop job owns `apps/desktop/` and the browser job owns the remaining application code. Running with `--desktop` locally checks both in one pass. Keep the target-specific counts and raw reports alongside the summaries.
