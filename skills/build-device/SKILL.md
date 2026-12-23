---
name: build-wubl-device
description: Build an instrument or effect "device" for wubl, the music workstation where every device is a sandboxed NIP-5D napplet using NAP-FLOW. Use when asked to make a synth, drum machine, effect, or any sound-making plugin for wubl, or to port DSP into a wubl device.
---

# Build a wubl device

(In the studio's UI a device is called a **module**. The code and protocol say *device*, and so does this guide.)

A wubl device is a **napplet**: a single HTML file that runs in a sandboxed
frame (`sandbox="allow-scripts"`, no network, no workers, no AudioWorklet). It
has no AudioContext of its own. The shell owns the clock and the mixer. The
device's only job is: **when asked, render the next block of audio.**

The shell adapts to the device, not the other way round. The device declares
its parameters and pages, and the shell draws the encoders, pages, keyboard,
meters and health in its own language. A device draws pixels only if it wants
a *surface*.

## The device contract

Use `runDevice(definition)` from `@wubl/device`. It handles NAP-FLOW over the
private NIP-5D Web binding. The shell opens one `wubl.device` flow at 48,000
ticks per second with capacity 256. The device signals `hello` with
`transport: "flow"`, the shell signals `configure`, and the device signals
`ready`. Each pull carries a `render` with `t0 === start` and `frames === length`.
The device returns exactly one `block` for the same pull ID and interval.
Events use absolute sample frames. The SDK splits rendering at event offsets,
so a note lands on its exact sample.

Keep DSP and surface code independent of the transport. The local device
package supplies the types and runtime glue. A separate install of the draft
NAP is unnecessary. To update an older module, ask before rebuilding from
its source and keep the original artifact intact.

See `packages/protocol/src/index.ts`, [NAP-FLOW at 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). Use the
[direct Web example](https://docs.wubl.one/dev/protocol/#implementing-a-device-without-the-sdk)
only when you need a custom runtime. Controls use `handle.signal`, renders
arrive via `handle.onPull`, and `handle.reply(id, block)` returns the result.
Transfer only buffers you own exclusively. The studio grants only `flow` and
the entire binding works offline without a signer or network.

## Steps

The `wubl` CLI (`packages/cli`, see the **wubl-module** skill) wraps these steps: `wubl new <id> [--effect]` does step 1, `wubl check <id>` runs conformance on the built file, and `wubl deploy` publishes with the `wubl` topic.

1. **Copy the template**: `cp -r skills/build-device/template devices/<id>`, then:
   - in `devices/<id>/package.json`, set `name` (`@wubl/device-<id>`) and `wubl.title`/`wubl.role`;
   - in `src/device.ts`, set `definition.name`, which is the name the shell shows;
   - run `pnpm install` from the repo root. It links `@wubl/device` and adds your package to `pnpm-lock.yaml`; commit that change.
2. **Declare** the device in `src/device.ts` (pure, no DOM):
   - `role`: `'instrument'` (receives notes) or `'effect'` (receives `ctx.input`).
   - `params`: id, `name` (≤ 8 chars, uppercase), `min`/`max`/`default`, plus `curve: 'exp'` for Hz or ms, `unit`, `step`, or `options` for enums.
   - `pages`: up to **4 params per page**. They map to encoders Q W E R, coloured blue, green, white, orange. Put the most important control on Q.
   - Drum devices: `voices: [...]`. Voice *i* is note `36 + i`, and the shell shows a step sequencer.
   - Optional `noteFx` (protocol 0.2): per-note effects the user can set on single notes or steps, such as slide, accent, ratchet or probability. Each entry is `{ id, name, min, max, default, step?, options?, unit? }`. `name` is 1–3 uppercase characters (`SLD`) and is shown in tracker columns and step lanes. `id` must be unique among your note FX and must not start with `p:`, which is reserved. A note-FX id may be the same as a param id. For example: `noteFx: [{ id: 'slide', name: 'SLD', min: 0, max: 1, default: 0, options: ['OFF', 'ON'] }]`.
   - `curve: 'exp'` needs `min > 0`; with `min ≤ 0` it silently behaves as linear.
   - `surface: { w, h }` goes **in the definition** (step 5). Without it, `runDevice` never calls your surface callback.
3. **Implement** `create({ sampleRate, blockFrames })`, which returns a `DeviceProcessor`:
   - `render(out, offset, frames, ctx)`: write interleaved stereo into `out[(offset+i)*2]` (L) and `+1` (R). `out` is pre-zeroed. Effects read `ctx.input` with the same indexing. `ctx.bpm` and `ctx.playing` are provided.
   - Optional `sidechain: true` (protocol 0.3): your device takes a modulator input (a vocoder, a ducker, an envelope follower). The user picks its source in the studio: another track's sound (pre-fader) or the live input. Read `ctx.sidechain` with the same indexing as `out`. It is `null` when no source is picked, so treat that as silence. Conformance then also runs your device with and without a sidechain, and with a bad one. An instrument must still be exactly silent before any note, even with a sidechain playing, so never pass the sidechain straight through. `devices/op1-vocoder` is the worked example. In 0.3 the studio delivers sidechains to instruments.
   - Optional `presets`: factory presets, `[{ name: 'WARM', values: { cutoff: 800 }, note: 'Round and dark.' }]`. They are sent in `hello.presets`, so the studio's PRESET menu, BROWSER search and agents can list and apply them. Names are upper case, 1–16 characters, unique, and never `INIT`. Each value must name one of your params and be in its range, or the hello fails conformance. If your surface draws preset buttons, build them from `definition.presets`. Never keep a second list in the surface: presets that exist only there are invisible to the shell and to agents. `devices/piano` is the worked example.
   - `noteOn(note, vel)`, `noteOff(note)`, `param(id, value)`, `panic()`: each is called at its exact sample, between render calls. `note` is MIDI 0–127 and `vel` is 0..1.
   - Every param is applied once (`param(id, value)`) right after `create`, then again whenever it changes. Don't rely on defaults inside `create`.
   - `noteFx(note, id, value)` (only if you declared `noteFx`) is called at the note-on's exact sample, **before** the `noteOn(note, …)` it modifies. At one sample the order is param, then fx, then on. Only notes that carry a value get a call, so treat the value as pending state that the next `noteOn(note)` consumes and clears (also clear it in `panic`), and use the spec's `default` when nothing is pending. Undeclared ids never reach you. `devices/acid` is the worked example (SLD, ACC).
   - **Parameter locks need no code.** The user can lock any of your params on a single note (`p:<paramId>`). The shell sends an ordinary `param(id, value)` at that note's on, and the base value at its release. Smooth params that would click, as usual.
   - Optional `getState`/`setState` for anything beyond params. Params are saved by the shell. In the MVP shell only params are persisted: `setState` is sent after `configure` with any saved device state, but the shell does not call `getState` on save yet.
   - **First sample rule:** conformance checks that the first *non-zero* sample lands exactly on the note's sample. Several `Osc` shapes output exactly 0 at phase 0 (saw, and square at its edge), so start voices at `osc.phase = 0.25` as the template does, or make sure your first sample is non-zero.
   - **Mono/legato devices:** `VoiceAllocator` is polyphonic. For a mono synth, keep your own held-note stack (push on `noteOn`, remove on `noteOff`, glide back to the top of the stack) and don't retrigger envelopes on overlapping notes.
4. **Test** in `test/conformance.test.ts` (already in the template): `checkDevice(definition)` must pass. Then run `pnpm vitest run devices/<id>`.
   - `checkDevice` returns `{ ok, checks, msPerBlock }`. Log `msPerBlock` to see your render cost.
   - For behaviour tests, `import { harness } from '@wubl/device/conformance'`. `harness(def).render(events, input?, playing?, sidechain?)` renders one 512-frame block and returns its PCM. Events use absolute frames, so use `h.t` for the next block's start.
5. **Optional surface** (the module's own interface) in `src/main.ts`: `runDevice(definition, { surface(root, api) {...} })`. `root` is an ordinary element of your declared size in your own frame, so build it however you like: a canvas (the OP-1 modules), or HTML controls such as buttons, SVG knobs and faders (`devices/fx-squash`). Inline `<style>` and `style` attributes are allowed; there is no network, so bundle fonts and images or use system fonts.
   - Read `api.view().params` and `api.view().activity` (note → last on time) on `requestAnimationFrame`, and only while visible (see fx-squash's `IntersectionObserver`).
   - Call `api.setParam(id, v)` from your controls. The shell owns the value: it schedules it, echoes it back, and keeps the encoders and PARAMS in step. Don't keep a separate copy of the value.
   - Your controls get the **pointer, not the keyboard**. The studio takes focus back after a click in a module, so its shortcuts and note keys keep working. Don't build text fields.
   - The studio scales your frame to fit its pane, so use pointer movement relative to the drag start, not absolute pixels.
   - To show the processor's state (meters, gain reduction), export a plain object from `device.ts` that `render` writes and the surface reads; both run in the same frame. It must never affect the audio.
   - Where it shows: the studio places your one frame in the best spot on screen. The user can open it in its own floating window (⧉ on the module's chain card, or FIND → "Open … in a window"), which they can move, resize and close like a plugin window; show it inside the chain card in place of the encoders (UI on the card); or show it in the SURFACE view of a pane. Your declared `w × h` is scaled to fit each spot, so lay it out for that size.
6. **Build**: `node scripts/build-devices.mjs`. This bundles `devices/<id>/src/main.ts` into `devices/<id>/dist/device.html` and writes the registry at `apps/studio/src/generated/devices.ts`. Both are gitignored build output, so commit only `devices/<id>/src` and `test`, the `package.json`, and the lockfile. Then `pnpm dev`, and the device appears among the studio's bundled modules.
   - **Headless check** (no window needed): `pnpm build && node tests/e2e/run.mjs` runs the shipped devices end to end. To check yours, put it on a track in a test project and assert `status === 'streaming'` through `window.__wubl.devices`.

## Rules that keep the shell trustworthy

- **Deterministic.** The same events and input must give the same bytes: export equals playback, and conformance checks it. Use `Noise` from the SDK (seeded), never `Math.random()`.
- **No allocation in `render`.** Pre-allocate buffers in `create`. The budget is ≤ 1.5 ms per 512-frame block with 8 voices in Node; aim far lower. A slow device starves *every* device, because all device frames share one process.
- **Answer fast from the start.** A module loaded by napplet address is first probed in quarantine. It must send a valid `hello` within 8 s, answer `configure` with `ready`, and return exactly one block of the right length for a silent test render within 1.5 s. Otherwise it is refused, with the reason shown.
- **Never block.** No `while` waits, no sync XHR (there is no network anyway). A device that stops answering for 1.5 s is marked **Stopped** and its track is muted.
- **Bounded output.** Keep |x| ≤ 1 in normal use; conformance fails above 4. Use `softclip` for drive stages.
- **Silence when idle.** Instruments output exact zeros before their first note and within one block after `panic`.
- **Smooth parameters** that would click (cutoff, delay time, gain) with `Smoother`.
- **Effects at MIX = 0** must output their input unchanged.

## SDK building blocks (`@wubl/device`)

`Osc` (polyBLEP saw/square/tri/sine), `Svf` (2-pole lp/bp/hp; `res` is capped at 0.98; for a 4-pole sound, cascade two or write a ladder), `Adsr`, `Smoother`,
`Noise`, `DelayLine` (fractional), `VoiceAllocator`, `softclip`, `midiToHz`,
`clamp`, `coef`. Protocol helpers are re-exported (`formatParam`,
`paramFromUnit`, …).

## Checklist before you call it done

- [ ] `checkDevice(definition)` passes (hello, exact onsets, silence, panic, bounded, deterministic, budget; with `noteFx` declared, also fx accepted and deterministic; with `sidechain`, also bounded and deterministic with and without one, silent before a note, panic, and a malformed sidechain ignored)
- [ ] Every param has a musical range and a default that sounds good on load
- [ ] Pages read well on four encoders; names ≤ 8 chars
- [ ] `node scripts/build-devices.mjs` lists the device
- [ ] In the studio, it loads, shows **STREAMING**, and responds to Q W E R (headless: see step 6)
