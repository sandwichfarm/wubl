<p align="center">
  <a href="https://wubl.one/app/"><img src="docs/readme/hero.png" alt="wubl screens fanned out: the mixer with the performance deck, the agent writing a synth, the timeline with the step sequencer, the prism wavetable synth, and the torus 3D synth" width="100%"></a>
</p>

<h1 align="center">wubl</h1>

<p align="center">
  A malleable music workstation that runs anywhere.<br>
  Every instrument and effect is a sandboxed module, and an agent can write new ones for you.
</p>

<p align="center">
  <a href="https://wubl.one/app/"><b>Open the studio</b></a> ·
  <a href="https://github.com/sandwichfarm/wubl/releases/latest"><b>Download</b></a> ·
  <a href="https://docs.wubl.one/guide/">User guide</a> ·
  <a href="https://docs.wubl.one/dev/">Developer docs</a>
</p>

<p align="center">
  <a href="https://github.com/sandwichfarm/wubl/releases/latest"><img src="https://img.shields.io/github/v/release/sandwichfarm/wubl?style=for-the-badge" alt="Latest release"></a>
  <a href="https://github.com/sandwichfarm/wubl/actions/workflows/deploy.yml"><img src="https://img.shields.io/github/actions/workflow/status/sandwichfarm/wubl/deploy.yml?branch=main&style=for-the-badge&label=build" alt="Build and deploy on main"></a>
  <a href="https://jsr.io/@wubl"><img src="https://img.shields.io/badge/jsr-%40wubl-f7df1e?style=for-the-badge" alt="JSR"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/sandwichfarm/wubl?style=for-the-badge" alt="MIT license"></a>
</p>

Think OP-1 × M8 × Ableton Live: session clips, an arrangement timeline, four encoders and a cursor that goes everywhere. wubl runs in the browser, and a desktop preview runs the same studio with a native Rust audio engine.

Status: **MVP**. The web studio runs in Chromium-based browsers. Firefox and Safari are not tested yet.

## What you get

- **Groove, timeline, mix and tracker.** Launch clips in 16 scene rows, arrange linked or independent note clips on the TIMELINE, and edit notes in ROLL, STEPS or TRACKER. Songs support up to 64 tracks, changing time signatures, tempo ramps, automation and nested groups. EXPORT renders a WAV or stems.
- **An agent in the sidebar.** The **AGENT** view lets Claude or another model work the studio: make clips, mix, listen to live playback on an audio-capable connection and write new modules. Each turn can be undone. Outside agents can connect too, over WebMCP in the browser or the desktop app's local MCP endpoint. See [docs/agent.md](docs/agent.md).
- **50 built-in modules.** Drums, synths and effects, including:
  - [`prism`](docs/prism/README.md), a wavetable synth with Serum's feature set and workflow;
  - [`torus`](devices/torus/README.md), a playable 3D spatial synth;
  - [physically modelled instruments](docs/instruments/README.md) (`piano`, `bow`, `brass`, `breath`, `gut`, `skin`), which play no samples;
  - 24 OP-1 engines and effects (`op1-*`, see [docs/op1](docs/op1/00-inventory.md)).
- **Modules from anywhere.** Paste a module's address in the browser and press **LOAD**. wubl checks it first and puts it where it belongs. Each module runs in its own sandboxed frame.
- **Audio.** Import samples, slice them into STEPS, stretch them to the song tempo, record takes and bounce clips to audio. See [docs/audio.md](docs/audio.md).
- **One file per song.** A `.wubl.zip` carries the song, its samples, copies of modules loaded by address, and its agent conversations.
- **Boot straight into it.** Besides the web studio and the desktop app, wubl builds as a bootable live image for 64-bit PCs. It loads into memory, lets go of the USB stick and runs full screen. See [iso/README.md](iso/README.md).

## Try it

Open **https://wubl.one/app/** and click (or press any key) to start the sound. On first run the studio opens the demo song, **late tram home**: an 80-bar downtempo piece arranged on the TIMELINE. Press **SPACE** to hear it. **FILE → Demo song** brings it back, and **FILE → Starter groove** loads the small session groove from earlier versions. See [docs/demo-song.md](docs/demo-song.md) for how it is built.

![The demo song on the timeline](docs/screenshots/demo-song.png)

- **SPACE** plays. In the groove, **ENTER** launches a clip (or makes one in an empty slot) and **SHIFT+ENTER** launches the scene.
- The editor below follows the selected clip: ROLL, STEPS or TRACKER. Press **`** to move focus between panes.
- Hold **Q W E R** and press **↑/↓** to turn the four encoders, or drag the rows in the PARAMS sidebar.
- Play notes on the **Z S X D C V G B H N J M ,** row. **[ ]** changes octave and **- =** velocity. Turn on **REC** to record them.
- **1 2 3 4** switch the centre view (groove, timeline, mix, scene tracker), **⇧1–⇧5** switch layouts (compose, track, arrange, mix + deck, mix), **/** finds anything, **?** shows every key.
- **Arrange:** in TIMELINE, ENTER places the selected clip at the position and ⇧ENTER places the whole scene with a marker. Drag regions to move or trim them, ⌘D duplicates, and L loops the selection. With ● armed, launches in GROOVE are recorded as regions. A launch takes its track off the timeline, and **↩ BACK TO TIMELINE** hands it back. EXPORT renders the timeline when it has regions.

To start your own track: FILE → New, click a module in the browser, press **ENTER** on an empty slot, **`** into the editor, then **ESC** and **ENTER** to launch it.

## Download

The desktop preview for each system is attached to the **[latest release](https://github.com/sandwichfarm/wubl/releases/latest)**, along with its changelog. Downloads appear as builds finish. The Mac build also needs [owner approval](docs/releasing.md#macos-release).

| System | Download |
|---|---|
| macOS (Apple silicon) | [wubl-macos-arm64.zip](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-macos-arm64.zip) |
| Windows (x64) | [wubl-windows-x64.zip](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-windows-x64.zip) |
| Linux (x64) | [wubl-linux-x64.tar.gz](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-linux-x64.tar.gz) |
| Any 64-bit PC, booted from a USB stick | [wubl-live-amd64.iso](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-live-amd64.iso) (see [iso/README.md](iso/README.md)) |

Check the download before opening it. Put it in one folder with [SHA256SUMS](https://github.com/sandwichfarm/wubl/releases/latest/download/SHA256SUMS) from the same release and run:

```sh
shasum -a 256 -c SHA256SUMS --ignore-missing    # macOS
sha256sum -c SHA256SUMS --ignore-missing        # Linux
```

```powershell
# Windows (PowerShell): prints True when the hash matches
(Get-FileHash .\wubl-windows-x64.zip -Algorithm SHA256).Hash -eq (Select-String wubl-windows-x64.zip .\SHA256SUMS).Line.Split(' ')[0]
```

It should print `OK` (or `True`). With the [GitHub CLI](https://cli.github.com) you can also verify the archive’s provenance with `gh attestation verify wubl-macos-arm64.zip --repo sandwichfarm/wubl`.

The apps are not signed by a publisher or notarized yet. On macOS, move `wubl.app` to Applications and run `xattr -dr com.apple.quarantine /Applications/wubl.app` once (or open it, then allow it under System Settings → Privacy & Security → **Open Anyway**). On Windows, SmartScreen asks first: **More info → Run anyway**.

## Run it from source

Use Node 26, pnpm 10.24.0, Rust and a Clang build that targets WebAssembly. See the [toolchain and platform notes](docs/rust.md#build-requirements) for Linux, macOS and Windows. Building a module with the published SDK still works with JavaScript alone.

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install --frozen-lockfile
pnpm dev            # builds Rust and the modules, then serves http://localhost:4317
```

Run `pnpm build` for the self-contained studio in `apps/studio/dist`. A static host can serve it at the root or a subdirectory. Serve `.wasm` as `application/wasm`. The browser does the work locally.

For the desktop preview, run `pnpm desktop:build` and then `pnpm desktop`. See [platform prerequisites and packaging](docs/native/README.md) and [web versus native benchmarks](docs/native/benchmarks.md).

Open **MIDI → PUSH 1 / 2 / 3** to [play with Ableton Push](site/guide/guides/ableton-push.md). All three virtual controllers work without hardware. Push 3 adds a jog wheel, Capture and per-note expression on Poly. Physical support is experimental.

## Check it

```bash
pnpm test           # engine timing, protocol, SDK and every module's conformance
pnpm test:rust      # native Rust tests and lint for both targets
pnpm test:parity    # event traces, edits, routing, PCM and WAV fixtures
pnpm type-check
pnpm slop           # what your change adds, held to AGENTS.md; also runs before each push
pnpm test:push      # all three Push models, sampler, MIDI ports and displays in Chromium
pnpm test:e2e       # headless studio journeys and static hosting checks
pnpm test:tooling   # conformance on built modules + a dry-run deploy
pnpm wubl check acid
```

## How it works

The [Rust engine](docs/rust.md) schedules events in absolute sample frames. Its clock comes from an AudioWorklet on the web and the native sound device on desktop and wubl live. During playback the host requests one `render` per 512-frame block. Its adaptive lead starts at 40 ms and can range from 20 to 150 ms. Each module runs in a sandboxed NIP-5D Web frame. It answers each [NAP-FLOW pull](site/dev/protocol/index.md#transport) with one PCM block for that interval. Effects receive the instrument's block as input, and the mixer plays block `t0` exactly at frame `t0`.

## Build a module

Build a `DeviceDefinition` with the DSP blocks in `@wubl/device` and call `runDevice`. The studio supplies the binding, so modules work offline without a signer or network access. The [device template](skills/build-device) and [direct Web example](site/dev/protocol/index.md#implementing-a-device-without-the-sdk) both run through `wubl check`.

```bash
npm install -g @wubl.one/cli
wubl check ./my-module    # any module directory
```

The module toolchain (`protocol`, `device`, `sdk`, `shim`, `conformance`, `cvm`, `cli`) is published as `@wubl/*` on [JSR](https://jsr.io/@wubl) and `@wubl.one/*` on [npm](https://www.npmjs.com/org/wubl.one), at the same version. See [docs/tooling.md](docs/tooling.md) and [packages](https://docs.wubl.one/dev/tooling/packages).

## What's inside

```
apps/
  desktop/     Electron shell, loopback server and native Rust audio, capture and MIDI
  studio/      the studio UI (Svelte 5), audio adapters and the agent in src/agent
  web/         the wubl.one homepage
devices/       the 50 first-party modules
docs/          design notes, feature write-ups and screenshots
iso/           the bootable live image
packages/
  cli/ conformance/ cvm/ sdk/ shim/   module tooling and the `wubl` CLI
  device/      the module SDK: DSP building blocks and the conformance harness
  engine/      browser bindings for time, transport, editing, mixing and WAV export
  host/        mounts sandboxed modules, opens device flows and resolves modules by address
  op1/         the OP-1 modules' shared layer: screens, synth voices, effect mix, meter
  protocol/    the module protocol, versioned and validated
  worklet/     the browser AudioWorklet mixer and sample clock
rust/          shared engine crates, WebAssembly bindings and native libraries
site/          docs.wubl.one (see site/CONTENT.md)
skills/        how to build a module for wubl, plus a template
```

## Documentation

| Where | What |
|---|---|
| [docs.wubl.one/guide](https://docs.wubl.one/guide/) | the user guide |
| [docs.wubl.one/dev](https://docs.wubl.one/dev/) | developer docs, module SDK and package reference |
| [docs/00-mvp-and-roadmap.md](docs/00-mvp-and-roadmap.md) | MVP and roadmap |
| [docs/01-architecture.md](docs/01-architecture.md) | architecture |
| [DESIGN.md](DESIGN.md) | design philosophy |
| [docs/releasing.md](docs/releasing.md) | versions, changesets and releases |

## Deploys

Every push to `main` (every merged PR) builds the modules, the studio and the homepage, runs the type-check and tests, and deploys `dist-site` to **https://wubl.one** (bunny.net site `wubl`; `www.wubl.one` serves it too). `pnpm build:site` puts the homepage (`apps/web`) at `/` and the studio (`apps/studio/dist`, unchanged) at **`/app/`**; `pnpm check:site` checks it headless. The homepage's music is eight bars of the demo song rendered by wubl's own stem export (`node scripts/homepage-stems.mjs`); its strategy is in [docs/homepage](docs/homepage/01-content-strategy.md). Each deploy is the commit's short sha and goes live at once. See `.github/workflows/deploy.yml`.

The docs deploy the same way to **https://docs.wubl.one** (bunny.net site `wubl-docs`, `.github/workflows/docs.yml`) whenever `site/` or the code their reference pages are generated from changes.

To roll back, run `bunny sites deployments publish --previous --force --site wubl` (or `--site wubl-docs`), or run the deploy workflow by hand from the Actions tab to redeploy `main`.

## License

[MIT](LICENSE)
