# wubl

A malleable music workstation that runs anywhere: a NIP-5D shell where every
instrument and effect is a sandboxed **device napplet** that talks to the shell
over NAP-INC. Think OP-1 × M8 × Ableton Live: session clips, four encoders and
a cursor that goes everywhere.

Status: **MVP**. It runs in Chromium-based browsers. Firefox and Safari are not tested yet.

## Run it

```bash
pnpm install
pnpm dev            # builds the devices, then serves http://localhost:4317
```

Click (or press any key) to start the sound. The demo song loads on first run.

- **SPACE** plays. **SHIFT+ENTER** launches the scene row under the cursor, and **ENTER** launches one clip.
- **2** opens the device view: hold **Q W E R** and press **↑/↓** to turn the four encoders, or drag and scroll them.
- **3** opens the clip editor: arrows and ENTER to enter steps or notes.
- Play notes on the **Z S X D C V G B H N J M ,** row. **[ ]** changes octave.
- **?** shows every key.

To start your own track: press **NEW**, click a device in DEVICES, press **ENTER** on an empty slot, press **3** to edit it, then **ESC** and **ENTER** to launch it.
**EXPORT** renders the scene sequence to a WAV.

## What's inside

| Path | What |
|---|---|
| `packages/engine` | musical time (exact integer ticks↔frames), scheduler, clip/scene model, mixer math, WAV |
| `packages/protocol` | the device protocol over NAP-INC, versioned and validated |
| `packages/device` | the device SDK: `defineDevice`-style definitions, DSP building blocks, the conformance harness |
| `packages/worklet` | the AudioWorklet mixer: the only clock |
| `packages/host` | the only code that touches kehto: mounting sandboxed devices, channels, resolving devices by napplet address |
| `apps/studio` | the shell UI (Svelte 5) |
| `devices/*` | first-party devices: `drums`, `poly`, `fx-filter`, `fx-delay`, `fx-reverb` |
| `skills/build-device` | **how to build a device for wubl**, plus a template that passes conformance |

Docs: [MVP and roadmap](docs/00-mvp-and-roadmap.md) · [Architecture](docs/01-architecture.md) · [Spike report](docs/spike-report.md) · [Design philosophy](DESIGN.md) · [Mockups](docs/mockups/)

## Check it

```bash
pnpm test           # engine timing, protocol, SDK and every device's conformance
pnpm type-check
pnpm test:e2e       # headless Chromium: real device frames, real kehto routing, real worklet
```

## How it works, in four lines

The worklet's sample counter is the only clock. The scheduler turns clips into
events stamped with absolute sample frames and sends each device one `render`
per 512-frame block, a horizon ahead (adaptive, 40–150 ms). Each device renders
in its own sandboxed frame and answers with one PCM block over its NAP-INC
channel. Effects receive the instrument's block as input, and the mixer plays
block `t0` exactly at frame `t0`.
