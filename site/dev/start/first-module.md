---
title: "Your first module"
description: "Audition an offline FLOW effect, check its exact file in Chromium and prepare a signed publication. Keep the historical SDK workflow for existing projects."
---

# Your first module

## Audition one HTML file

1. Open a track in Studio. Choose **BENCH › + FLOW**. The prefilled SINE instrument is ready to play.
2. Replace the whole document with the [Trim example](/protocol/standalone#write-a-gain-effect). Press **AUDITION**. Studio feeds this effect a sine wave for one second without changing the song.
3. Choose **ADD TO TRACK**. The effect joins the chain. Play a clip and turn **GAIN** to 0.5 to halve both channels.
4. Choose **SOURCE** to edit again. **A/B** compares the current module and draft. **SAVE HTML** downloads the document. Save it as `trim.html`.

This workflow works offline without a compiler. Keep the title, optional control template and one inert script with `type="application/flow"`. Use the restricted `window.flow.define` API. A normal browser tab leaves the script inactive. See [runtime modules](/agents/runtime-modules) for undo, local versions and migrations.

## Check the downloaded file

Use the [integration branch](https://github.com/sandwichfarm/wubl/pull/208) for these commands until a package release includes `--flow`. Follow the [build requirements](https://github.com/sandwichfarm/wubl/blob/7287ff31ae4acdf280e725dde1007d738c817bb9/docs/rust.md#build-requirements) for Node, pnpm and the Rust WebAssembly target. Run these commands from the repository root with `trim.html` in that directory.

```sh
pnpm install --frozen-lockfile
pnpm build:flow
pnpm exec playwright install chromium
pnpm wubl check --flow trim.html --json
```

The report should show `ok: true`, `protocol: "flow"` and `module.role: "effect"`. Compare `artifact.sha256` with the file you plan to share. For a known checkout example, substitute `tests/tooling/fixtures/gain.html`. The same checker accepts a compiled `.wasm` file implementing [`wubl.audio/1`](/protocol/standalone).

## Prepare a dry run

```sh
pnpm wubl deploy --flow trim.html --dry-run --json \
  --relay wss://relay.example --server https://blossom.example
```

The returned `manifests[0].template` identifies the bytes, a fresh Web coordinate and the proposed `T=flow` binding. A dry run contacts no relay or blob server. Use the [publishing guide](/tooling/publishing) for external signing and staged-file verification.

## Maintain a historical SDK project

The following TypeScript tutorial builds a Napplet Web document. It also applies to a project created with the published device template. Its renderer uses the same musical timing rules. To migrate a published module, fork under a new identity and keep the original bytes available.

```sh
pnpm wubl doctor
```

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

## 5. Load a historical module

The local build is in `devices/wobble/dist/device.html`. Studio’s reviewed direct-execution registry excludes new local scaffolds. To play an already published version, paste its address into **LOAD**. Studio runs [quarantine](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside) before adding the module.

## 6. Dry-run the publish

```sh
pnpm wubl deploy wobble --dry-run --relay wss://relay.example --server https://blossom.example
```

[`wubl deploy`](/reference/cli#wubl-deploy) builds the module, stages it as `.napplet/publish/index.html`, writes `.napplet/config.yaml` on the first run (which is why the first run needs `--relay` and `--server`), adds the `wubl` and `wubl-instrument` topics, and runs the upstream `napplet deploy --dry-run`. A dry run uploads and sends nothing, but it does write those two files. It fails if any manifest lacks `["t","wubl"]`. Flags for `napplet deploy` itself go after `--`; the repository's own dry-run test passes a throwaway `--sec` signer the same way (`tests/tooling/deploy.test.ts`). See [Publishing](/tooling/publishing).

## What to commit

Commit `devices/wobble/src`, `devices/wobble/test`, `devices/wobble/package.json` and the `pnpm-lock.yaml` change. `dist/`, `.napplet/publish/` and `apps/studio/src/generated/` are build output.
