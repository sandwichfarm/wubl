# wubl

A malleable music workstation that runs anywhere: a NIP-5D shell where every
instrument and effect is a sandboxed **device napplet** that talks to the shell
over NAP-INC. Think OP-1 × M8 × Ableton Live: session clips, four encoders and
a cursor that goes everywhere.

Status: **MVP**. It runs in Chromium-based browsers. Firefox and Safari are not tested yet.

**Desktop preview** for Linux, macOS and Windows uses this same studio with a native Rust audio engine. Download it below, or build it yourself: after installing dependencies, run `pnpm desktop:build` and `pnpm desktop`. See [platform prerequisites and packaging](docs/native/README.md) and [web versus native benchmarks](docs/native/benchmarks.md).

## Download

The desktop app for each system is attached to the **[latest release](https://github.com/sandwichfarm/wubl/releases/latest)**, along with its changelog. Each system's build attaches itself when it finishes, so for a short while after a release one of these links may not work yet:

| System | Download |
|---|---|
| macOS (Apple silicon) | [wubl-macos-arm64.zip](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-macos-arm64.zip) |
| Windows (x64) | [wubl-windows-x64.zip](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-windows-x64.zip) |
| Linux (x64) | [wubl-linux-x64.tar.gz](https://github.com/sandwichfarm/wubl/releases/latest/download/wubl-linux-x64.tar.gz) |

Check the download before opening it. Put it in one folder with [SHA256SUMS](https://github.com/sandwichfarm/wubl/releases/latest/download/SHA256SUMS) from the same release and run:

```sh
shasum -a 256 -c SHA256SUMS --ignore-missing    # macOS
sha256sum -c SHA256SUMS --ignore-missing        # Linux
```

```powershell
# Windows (PowerShell): prints True when the hash matches
(Get-FileHash .\wubl-windows-x64.zip -Algorithm SHA256).Hash -eq (Select-String wubl-windows-x64.zip .\SHA256SUMS).Line.Split(' ')[0]
```

It should print `OK` (or `True`). With the [GitHub CLI](https://cli.github.com) you can also check where the archive was built: `gh attestation verify wubl-macos-arm64.zip --repo sandwichfarm/wubl`.

The apps are not signed by a publisher or notarized yet. On macOS, move `Wubl.app` to Applications and run `xattr -dr com.apple.quarantine /Applications/Wubl.app` once (or open it, then allow it under System Settings → Privacy & Security → **Open Anyway**). On Windows, SmartScreen asks first: **More info → Run anyway**.

The packages for building modules are on JSR as [`@wubl/*`](https://jsr.io/@wubl) and on npm as [`@wubl.one/*`](https://www.npmjs.com/org/wubl.one), at the same version. Versions and changelogs come from [changesets](.changeset/README.md); see [docs/releasing.md](docs/releasing.md).

## Run it

```bash
pnpm install
pnpm dev            # builds the devices, then serves http://localhost:4317
```

The web studio lives at **https://wubl.one/app/**. Click (or press any key) to start the sound. On first run the studio opens the demo song, **late tram home**: an 80-bar downtempo piece arranged on the TIMELINE. Press **SPACE** to hear it. **FILE → Demo song** brings it back, and **FILE → Starter groove** loads the small session groove from earlier versions. See [docs/demo-song.md](docs/demo-song.md) for how it is built.

![The demo song on the timeline](docs/screenshots/demo-song.png)

- **SPACE** plays. In the groove, **ENTER** launches a clip (or makes one in an empty slot) and **SHIFT+ENTER** launches the scene.
- The editor below follows the selected clip: ROLL, STEPS or TRACKER. Press **`** to move focus between panes.
- Hold **Q W E R** and press **↑/↓** to turn the four encoders, or drag the rows in the PARAMS sidebar.
- Play notes on the **Z S X D C V G B H N J M ,** row. **[ ]** changes octave and **- =** velocity. Turn on **REC** to record them.
- **1 2 3 4** switch the centre view (groove, timeline, mix, scene tracker), **⇧1–⇧5** switch layouts (compose, track, arrange, mix + deck, mix), **/** finds anything, **?** shows every key.
- **Arrange:** in TIMELINE, ENTER places the selected clip at the position and ⇧ENTER places the whole scene with a marker. Drag regions to move or trim them, ⌘D duplicates, and L loops the selection. With ● armed, launches in GROOVE are recorded as regions. A launch takes its track off the timeline, and **↩ BACK TO TIMELINE** hands it back. EXPORT renders the timeline when it has regions.

To start your own track: FILE → New, click a module in the browser, press **ENTER** on an empty slot, **`** into the editor, then **ESC** and **ENTER** to launch it.
To load a module someone published, paste its address in the browser and press **LOAD**: wubl checks it first and puts it where it belongs.
Import samples, slice them into STEPS, stretch them to the song tempo, record takes and bounce clips to audio: see [docs/audio.md](docs/audio.md).
The sidebar's **AGENT** view lets Claude work the studio and write new modules for you, and an outside agent can connect too. See [docs/agent.md](docs/agent.md).
**EXPORT** renders the scene sequence to a WAV.

## What's inside

| Path | What |
|---|---|
| `packages/engine` | musical time (exact integer ticks↔frames), scheduler, clip/scene model, mixer math, WAV |
| `packages/protocol` | the device protocol over NAP-INC, versioned and validated |
| `packages/device` | the device SDK: `DeviceDefinition` objects run by `runDevice`, DSP building blocks, the conformance harness |
| `packages/worklet` | the browser AudioWorklet mixer and sample clock |
| `packages/host` | the only code that touches kehto: mounting sandboxed devices, channels, resolving devices by napplet address |
| `apps/studio` | shared shell UI (Svelte 5) and audio adapters |
| `apps/desktop` | Electron shell, loopback server and native Rust audio, capture and MIDI |
| `devices/*` | first-party modules: `drums`, `poly`, `acid`, `keys` (tine EP, felt piano, bell), `dust` (vinyl crackle and hiss), `sampler` (plays audio clips, protocol 0.4, see [docs/audio.md](docs/audio.md)), `fx-filter`, `fx-delay`, `fx-reverb`, `fx-tape` (wow, flutter, saturation, age), `fx-squash` (three-band upward and downward compression, see [docs/fx-squash.md](docs/fx-squash.md)), `prism` (a wavetable synth with Serum's feature set and workflow, see [docs/prism](docs/prism/README.md)), [`torus`](devices/torus/README.md) (a playable 3D spatial synth), and 24 OP-1 engines and effects (`op1-*`, see [docs/op1](docs/op1/00-inventory.md)), including `op1-vocoder`, the first module with a sidechain input (protocol 0.3) |
| `packages/op1` | the OP-1 modules' shared layer: screens (canvas), synth voices and play modes, effect mix, meter |
| `apps/studio/src/agent` | the agent: one tool set for the built-in Claude agent, WebMCP (browser, experimental) and the desktop's local MCP endpoint, plus modules written at runtime. See [docs/agent.md](docs/agent.md) |
| `skills/build-device` | **how to build a device for wubl**, plus a template that passes conformance |
| `packages/cli` · `conformance` · `sdk` · `shim` · `cvm`, `skills/wubl-*` | **module tooling**: the `wubl` CLI (`pnpm wubl`), conformance, SDK, shim, skills and CVM generation, as thin wrappers over [napplet/napplet](https://github.com/napplet/napplet) (MIT). See [docs/tooling.md](docs/tooling.md) |

**Packages:** the module toolchain (`protocol`, `device`, `sdk`, `shim`, `conformance`, `cvm`, `cli`) is published as `@wubl/*` on [JSR](https://jsr.io/@wubl) and `@wubl.one/*` on npm (`npm install -g @wubl.one/cli` for the `wubl` command). See [packages](https://docs.wubl.one/dev/tooling/packages) and [docs/releasing.md](docs/releasing.md).

**Documentation: https://docs.wubl.one** ([user guide](https://docs.wubl.one/guide/) · [developer docs](https://docs.wubl.one/dev/)), built from `site/` (see [site/CONTENT.md](site/CONTENT.md)).

Design notes: [MVP and roadmap](docs/00-mvp-and-roadmap.md) · [Architecture](docs/01-architecture.md) · [Spike report](docs/spike-report.md) · [Design philosophy](DESIGN.md) · [Mockups](docs/mockups/)

## Check it

```bash
pnpm test           # engine timing, protocol, SDK and every device's conformance
pnpm type-check
pnpm test:e2e       # headless Chromium: real device frames, real kehto routing, real worklet
pnpm test:tooling   # wubl conformance on built modules + a dry-run deploy through the napplet CLI
pnpm wubl check acid
```

## How it works, in four lines

The audio callback supplies the sample clock via AudioWorklet on the web and Rust on desktop. The scheduler turns clips into
events stamped with absolute sample frames and sends each device one `render`
per 512-frame block, a horizon ahead (adaptive, 40–150 ms). Each device renders
in its own sandboxed frame and answers with one PCM block over its NAP-INC
channel. Effects receive the instrument's block as input, and the mixer plays
block `t0` exactly at frame `t0`.

## Deploys

Every push to `main` (every merged PR) builds the modules, the studio and the homepage, runs the type-check and tests, and deploys `dist-site` to **https://wubl.one** (bunny.net site `wubl`; `www.wubl.one` serves it too). `pnpm build:site` composes it: the homepage (`apps/web`) at `/` and the studio (`apps/studio/dist`, unchanged) at **`/app/`**; `pnpm check:site` checks it headless. The homepage's music is eight bars of the demo song rendered by wubl's own stem export (`node scripts/homepage-stems.mjs`); its strategy is in [docs/homepage](docs/homepage/01-content-strategy.md). See `.github/workflows/deploy.yml`. Each deploy is the commit's short sha and goes live at once. The docs deploy the same way to **https://docs.wubl.one** (bunny.net site `wubl-docs`, `.github/workflows/docs.yml`) whenever `site/` or the code their reference pages are generated from changes; roll back with `bunny sites deployments publish --previous --force --site wubl-docs`. To roll back, run `bunny sites deployments publish --previous --force --site wubl`, or run the workflow by hand from the Actions tab to redeploy `main`.
