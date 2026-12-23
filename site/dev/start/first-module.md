---
title: "Your first module"
description: "Scaffold a wubl module from the template, change its sound, pass conformance, play it in the studio and dry-run its publication."
---

# Your first module

At the end of this page you have `devices/wobble`: an instrument that passes both conformance passes, plays in a local studio, and would publish with the `#wubl` topic. You work inside a checkout of the wubl repository, with Node 24+ and pnpm.

```sh
pnpm install
pnpm wubl doctor     # node, napplet CLI, napplet-conformance, headless Chromium
```

[`wubl doctor`](/reference/cli) fails on a missing Node 24, napplet-conformance or Chromium (`npx playwright install chromium`), and warns when the napplet CLI is missing; only `wubl deploy` needs that.

## 1. Scaffold

```sh
pnpm wubl new wobble    # an instrument; add --effect for an effect
pnpm install            # links @wubl/device into the new package
```

[`wubl new`](/reference/cli#wubl-new) (`packages/cli/src/new.ts`) copies `skills/build-device/template` into `devices/<id>`, sets `package.json` `name` to `@wubl/device-<id>` and `wubl: { title, role }`, and sets `definition.name` to the id. The id must match `^[a-z][a-z0-9-]{0,31}$`. `--effect` replaces `src/device.ts` with a drive and tone effect.

```text
devices/wobble/
  package.json               { "wubl": { "title": "wobble", "role": "instrument" } }
  src/device.ts              the DeviceDefinition: pure, no DOM
  src/main.ts                runDevice(definition): the frame's entry point
  test/conformance.test.ts   checkDevice(definition) in vitest
```

## 2. Change the sound

`src/device.ts` exports one `DeviceDefinition` (`packages/device/src/core.ts`). It declares what the shell draws (params and pages) and returns a processor from `create`. The template is a four-voice synth:

```ts
import { Adsr, Osc, Smoother, Svf, VoiceAllocator, midiToHz, type DeviceDefinition } from '@wubl/device';

export const definition: DeviceDefinition = {
  name: 'wobble',
  role: 'instrument',
  color: '#3D7BFF',
  params: [
    { id: 'wave', name: 'WAVE', min: 0, max: 3, default: 0, options: ['SAW', 'SQR', 'TRI', 'SIN'] },
    { id: 'cutoff', name: 'CUTOFF', min: 40, max: 18000, default: 2400, curve: 'exp', unit: 'Hz' },
    { id: 'release', name: 'RELEASE', min: 5, max: 3000, default: 250, curve: 'exp', unit: 'ms' },
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.6 },
  ],
  pages: [{ name: 'MAIN', params: ['wave', 'cutoff', 'release', 'level'] }],
  create({ sampleRate }) {
    // build voices, filters and buffers here, never in render
    return {
      noteOn(note, vel) { /* … */ },
      noteOff(note) { /* … */ },
      panic() { /* … */ },
      param(id, value) { /* … */ },
      render(out, offset, frames) { /* write out[(offset + i) * 2] (L) and + 1 (R) */ },
    };
  },
};
```

Add a resonance control: declare the param, put it on a page (at most four per page, on encoders Q W E R), and handle it in `param`.

```ts
params: [
  // …
  { id: 'res', name: 'RES', min: 0, max: 0.95, default: 0.2 },
],
pages: [
  { name: 'MAIN', params: ['wave', 'cutoff', 'release', 'level'] },
  { name: 'TONE', params: ['res'] },
],
```

```ts
// in create():
let res = 0.2;
// in param(id, value):
else if (id === 'res') res = value;
// in render(), replacing filter.set(cutoff.next(), 0.2):
filter.set(cutoff.next(), res);
```

Every param is applied once through `param(id, value)` right after `create`, then again on each change, so don't rely on defaults inside `create`. The full contract is on [@wubl/device](/sdk/) and [Params, pages and surfaces](/sdk/params-pages-surfaces).

## 3. Test it in Node

```sh
pnpm vitest run devices/wobble
```

The template's test runs `checkDevice(definition)` from `@wubl/device/conformance` without a browser: a valid hello, `ready` after `configure`, one block per render, a note-on on its exact sample, silence before any note, panic, bounded and deterministic output, and the render budget. A failing check names itself and says why. See [Testing a module](/sdk/testing).

## 4. Check the built file

```sh
pnpm wubl check wobble
```

[`wubl check`](/reference/cli#wubl-check) bundles `src/main.ts` into `dist/device.html`, then runs two passes in headless Chromium. The first applies the `checkDevice` suite to the built file through a NAP-FLOW harness. The second runs upstream napplet-conformance (sandbox, boot, forbidden globals). Both must pass. Use `--json` to check for `module.transport` set to `"flow"`, or `--no-upstream` to run only the wubl checks.

## 5. Play it in the studio

```sh
pnpm dev     # builds every devices/* module, then serves http://localhost:4317
```

`pnpm dev` runs `scripts/build-devices.mjs`, which bundles every `devices/<id>` that has `src/main.ts` and adds it to the studio's bundled modules. Put wobble on a track, then play notes from the keyboard (see [the user guide's keys](https://docs.wubl.one/guide/reference/keys.html)). Its status dot shows **streaming** once the handshake is done; **stopped** shows the reason (see [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input)).

To try the built file as a stranger would load it, publish it (step 6) and paste its address into LOAD: the studio then runs the [quarantine](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside) first ([Load a module](https://docs.wubl.one/guide/guides/load-a-module.html)).

## 6. Dry-run the publish

```sh
pnpm wubl deploy wobble --dry-run --relay wss://relay.example --server https://blossom.example -- --sec nsec1…
```

[`wubl deploy`](/reference/cli#wubl-deploy) builds the module, stages it as `.napplet/publish/index.html`, writes `.napplet/config.yaml` on the first run (which is why the first run needs `--relay` and `--server`), adds the `wubl` and `wubl-instrument` topics, and runs the upstream `napplet deploy --dry-run`. A dry run uploads and sends nothing, but it does write those two files. It fails if any manifest lacks `["t","wubl"]`. Flags for `napplet deploy` itself go after `--`; the repository's own dry-run test passes a throwaway `--sec` signer the same way (`tests/tooling/deploy.test.ts`). See [Publishing](/tooling/publishing).

## What to commit

Commit `devices/wobble/src`, `devices/wobble/test`, `devices/wobble/package.json` and the `pnpm-lock.yaml` change. `dist/`, `.napplet/publish/` and `apps/studio/src/generated/` are build output.
