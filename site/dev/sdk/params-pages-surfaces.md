---
title: "Params, pages and surfaces"
description: "How to declare parameters, encoder pages, drum voices, note FX and a sidechain, and how to draw a module's own surface with runDevice."
---

# Params, pages and surfaces

```ts
// devices/acid/src/device.ts (excerpt)
params: [
  { id: 'cutoff', name: 'CUTOFF', min: 40, max: 8000, default: 420, curve: 'exp', unit: 'Hz' },
  { id: 'slide', name: 'SLIDE', min: 10, max: 600, default: 70, curve: 'exp', unit: 'ms' },
  { id: 'accent', name: 'ACCENT', min: 0, max: 1, default: 0.6 },
  // …
],
pages: [
  { name: 'FILTER', params: ['cutoff', 'reso', 'envmod', 'decay'] },
  { name: 'VOICE', params: ['wave', 'slide', 'accent', 'tune'] },
  // …
],
noteFx: [
  { id: 'slide', name: 'SLD', min: 0, max: 1, default: 0, options: ['OFF', 'ON'] },
  { id: 'accent', name: 'ACC', min: 0, max: 1, default: 0 },
],
surface: { w: 320, h: 120 },
```

The shell draws every control from these declarations: encoders, pages, the PARAMS list, the keyboard, step lanes and tracker columns. A module draws pixels only if it declares a surface. Field types are in [types](/reference/types); what each bundled module declares is in [bundled modules](/reference/modules).

## Params

A `ParamSpec` is `{ id, name, min, max, default, curve?, unit?, step?, options? }`.

- `id` MUST be unique within the device (`checkHello`). Keep it stable across versions: projects store values by id.
- `min ≤ default ≤ max`, all finite (`checkHello`).
- `name` is the label under an encoder. Up to 8 characters, uppercase, reads best.
- `curve: 'exp'` maps encoder travel exponentially, for Hz and ms. It needs `min > 0`; with `min ≤ 0` it behaves as linear (`paramFromUnit`).
- `step` snaps the value. For a choice, use `options` instead: the value is an index from 0 to `options.length − 1`.
- `unit` drives the label: `Hz` and `ms` switch to `k` and `s` above 1000, `%` rounds, and `Hz`, `ms`, `dB` and `st` are appended (`formatParam`).

The shell owns every value. The device receives values only through `param(id, value)`: once per param right after `create`, then at the exact sample of each change, and again for each param in a `state.set` message. Keep no second copy that can drift, and don't rely on defaults inside `create`.

Values reach `param` unsmoothed at their sample. Smooth anything that would click (cutoff, gain, delay time) with `Smoother`.

## Pages

A `PageSpec` is `{ name, params }`, with at most four param ids that MUST name declared params (`checkHello`). The four map to encoders Q W E R, coloured blue, green, white and orange. Put the most important control on Q of the first page. A param may appear on no page (it is still listed in PARAMS) or on several.

## Voices

`voices: ['KICK', 'SNARE', …]` marks a drum instrument. Voice *i* is MIDI note `36 + i`, and the studio shows a step sequencer with one row per voice. Conformance then plays note 36 instead of 60.

## Note FX

`noteFx` (protocol 0.2) declares per-note effects the user can set on single notes or steps: slide, accent, ratchet, probability. A `NoteFxSpec` is `{ id, name, min, max, default, step?, options?, unit? }`.

- `id` MUST be unique among the note FX and MUST NOT start with `p:`, which is reserved for parameter locks. It MAY equal a param id.
- `name` is 1–3 uppercase characters (`SLD`), shown in tracker columns and step lanes.
- At most 32 entries.

Implement `noteFx(note, id, value)`. It is called at the note-on's sample, before the `noteOn(note, …)` it modifies, and only for notes that carry a value. Treat the value as pending state that the next `noteOn(note)` consumes and clears (clear it in `panic` too), and use the spec's `default` when nothing is pending:

```ts
// devices/acid/src/device.ts (excerpt)
// …
noteFx(note, id, v) {
  if (note !== fxNote) { fxNote = note; fxSlide = false; fxAcc = 0; }
  if (id === 'slide') fxSlide = Math.round(v) >= 1;
  else if (id === 'accent') fxAcc = clamp(v, 0, 1);
},
```

Parameter locks (`p:<paramId>` on a note) need no code: the shell sends them as ordinary `param` events at the note's on and restores the base value at its release.

## Sidechain

`sidechain: true` (protocol 0.3) asks for a modulator input: a vocoder, a ducker, an envelope follower. The user picks the source in the studio (another track's chain output, pre-fader, or the live input). Read `ctx.sidechain` with the same indexing as `out`; it is `null` when there is no source, which means silence.

An instrument MUST still be exactly silent before any note even while a sidechain plays, so never pass the sidechain straight through. Conformance adds checks with and without a sidechain and with a malformed one. `devices/op1-vocoder` is the worked example.

## Presets

`presets: [{ name: 'WARM', values: { cutoff: 800, res: 20 }, note: 'Round and dark.' }]` declares factory presets. They are sent in `hello.presets`, and the shell lists them after its own INIT in PARAMS › PRESET, in BROWSER search, and in the agent `presets` tool. Applying one sets the params it names and puts every other param back to its default, in one undo step.

- Names are upper case, 1–16 characters, unique, and never `INIT`. Each value must name one of your params and be in its range. `checkHello`, and so conformance, rejects a hello that breaks these rules.
- `note` is one line (≤ 120 characters) that helps people and agents choose a preset.
- If your surface has its own preset buttons, build them from `definition.presets`. Don't keep a second list: presets that exist only in a surface are invisible to the shell and to agents. A repository test fails any bundled device that keeps a `PRESETS` list without declaring it here.

`devices/piano` and `devices/fx-squash` show both sides: the definition declares the list and the surface reads it.

## Surfaces

The shell draws ordinary parameters and pages for all modules. [Restricted HTML](/protocol/standalone#write-a-gain-effect) can also declare controls in an inert template. [Compiled modules](/protocol/standalone#compiled-surfaces-and-motion) submit bounded drawing commands to the host. For Wasm Acid, drag horizontally for cutoff and vertically for resonance, or use the arrow keys and hold Shift for finer edits.

An application-pinned HTML module can draw its own surface inside its frame. The following example comes from the direct Acid build.

```ts
// simplified from devices/acid/src/main.ts (which also maps vertical drag to reso)
import { paramFromUnit, runDevice, unitFromParam } from '@wubl/device/flow';
import { definition } from './device.ts';

const CUT = definition.params.find((p) => p.id === 'cutoff')!;

runDevice(definition, {
  surface(root, api) {
    const { w, h } = definition.surface!;
    const canvas = document.createElement('canvas');
    root.append(canvas);
    let drag: { x: number; cu: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, cu: unitFromParam(CUT, api.view().params.cutoff!) };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (drag) api.setParam('cutoff', paramFromUnit(CUT, drag.cu + (e.clientX - drag.x) / w));
    });
    // draw on requestAnimationFrame from api.view()
  },
});
```

```ts
// packages/device/src/runtime.ts
export interface SurfaceApi {
  view(): DeviceView;                         // { params, activity: Map<note, last on time> }
  setParam(id: string, value: number): void;  // sends the param message
  saveState(state: string): void;             // sends state { id: 'surface' }
  gesture(value: unknown): void;              // sends state { id: 'gesture' }
}
```

- `surface(root, api)` is called once, only when both `definition.surface` and the `surface` option are set. `root` is a `w × h` element; build it with canvas, HTML or SVG. Inline styles are allowed. There is no network, so bundle fonts and images.
- Read `api.view().params` and `api.view().activity` on `requestAnimationFrame`, and only while visible.
- Call `api.setParam(id, value)` from your controls. The shell schedules the change and echoes it back as a `param` event, which keeps the encoders, PARAMS and your surface in step. Don't keep a separate copy of the value.
- Controls get the pointer, not the keyboard: the studio takes focus back after a click so its shortcuts keep working. Don't build text fields.
- The studio scales the frame to fit each place it shows it (the chain card, a SURFACE pane, a floating window). Use pointer movement relative to the drag start, not absolute pixels.
- `saveState` stores a string with the instance in the project. The studio accepts it only from bundled modules, up to 131072 characters.
- To show processor state (meters, gain reduction), export a plain object from `device.ts` that `render` writes and the surface reads. Both run in the same frame. It must never affect the audio.

`devices/fx-squash/src` builds its surface from HTML controls; `devices/acid/src/main.ts` and the `op1-*` modules draw on a canvas.
