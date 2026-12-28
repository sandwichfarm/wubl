---
title: "Testing a module"
description: "Test a module with checkDevice and harness in vitest, then gate the built file with wubl check: every check, its failure messages and their usual causes."
---

# Testing a module

```ts
// skills/build-device/template/test/conformance.test.ts
import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
```

Use `checkDevice` in Node for a fast check of a `DeviceDefinition`. Use [`wubl check`](/reference/cli#wubl-check) in headless Chromium to test a complete artifact under the selected binding.

## @wubl/device/conformance

```ts
// packages/device/src/conformance.ts
export const SR = 48000;
export const B = 512;

export function checkDevice(def: DeviceDefinition, opts?: { note?: number; budgetMs?: number }): ConformanceResult;
export function harness(def: DeviceDefinition): Harness & { readonly core: ReturnType<typeof createDeviceCore> };
export function harnessOver(out: DeviceToShell[], deliver: (msg: unknown) => void): Harness;
export function runChecks(def: DeviceShape, make: () => Harness, opts?: { note?: number; budgetMs?: number }): ConformanceResult;

export function runChecks(def: DeviceShape, make: () => Promise<RemoteSession>, opts?: { note?: number; budgetMs?: number }): Promise<ConformanceResult>;

export interface ConformanceResult {
  readonly ok: boolean;
  readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail?: string }[];
  readonly msPerBlock: number;   // best of 10 runs of 20 blocks
}

export interface Harness {
  readonly out: DeviceToShell[];
  send(msg: unknown): DeviceToShell[];
  render(events?: DeviceEvent[], input?: Float32Array, playing?: boolean, sidechain?: Float32Array): Float32Array;
  readonly t: number;
}
```

- `checkDevice(def)` runs every check on fresh instances at 48000 Hz and 512-frame blocks with the `f32` encoding. `note` defaults to 36 for a device with `voices`, else 60. `budgetMs` defaults to 1.5. Run `pnpm vitest run devices/<id>`, and log `msPerBlock` to see your render cost.
- `harness(def)` gives one configured instance for behaviour tests. `render(events, input?, playing?, sidechain?)` renders one block and returns its PCM; it throws unless exactly one well-formed `block` came back. Events use absolute frames, so use `h.t` (the next block's `t0`).
- `harnessOver` and `runChecks` run the same suite over any synchronous transport. The asynchronous `runChecks` overload exercises the same fixtures through a real FLOW session and disposes each instance after its scenario.

```ts
import { harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const h = harness(definition);
h.render();                                                     // block at t0 = 0
const pcm = h.render([{ t: h.t + 100, kind: 'on', note: 60, vel: 1 }]);
// the note starts at frame 100 of this block: pcm[200] (L), pcm[201] (R)
```

## The checks

From `runChecks` in `packages/device/src/conformance.ts`. Every device runs the first block; the others depend on what it declares.

| Check | Runs for | Fails when |
|---|---|---|
| hello is valid | all | `checkHello` returns a reason |
| configure is answered with ready | all | the second reply is not `ready` |
| one block per render, right shape | all | not exactly one `block`, wrong `t0`/`frames`, or PCM not `B × 2` Float32 |
| note-on lands on its exact sample | instruments | the first non-zero sample is not at offset 137 |
| silent before any note | instruments | any non-zero sample in the first block |
| panic silences within one block | instruments | peak ≥ 0.001 in the block after `panic` |
| passes signal (impulse in → something out) | effects | no energy from an impulse over 21 blocks |
| output is finite and bounded (\|x\| ≤ 4) | all | any non-finite sample or \|x\| > 4 over 40 blocks of eight notes or a sine |
| deterministic: same input, same bytes | all | two fresh instances differ |
| note fx are accepted; deterministic with note fx | `noteFx` declared | every fx at min, default and max before a note-on: a bad sample, a missing block, or a difference; an undeclared fx id must be ignored |
| sidechain: finite and bounded, with and without one; deterministic | `sidechain` declared | a bad sample, or a difference between runs |
| sidechain: silent before any note, even with a sidechain; panic silences within one block | `sidechain` instruments | as above, with a sidechain playing |
| sidechain: a malformed sidechain is ignored, not a fault | `sidechain` declared | a 3-sample sidechain gives anything but one `block` |
| render budget (≤ 1.5 ms/block with 8 voices) | all | the best of 10 runs of 20 blocks is slower than `budgetMs` |

## wubl check

```sh
pnpm wubl check --flow tests/tooling/fixtures/gain.html --json
pnpm wubl check --flow flow-guests/dist/acid.wasm --json
```

### Standalone FLOW

Run `pnpm build:flow` and install Chromium as in [Your first module](/start/first-module). `wubl-conformance --flow <file>` and `runConformance(file, { protocol: 'flow' })` select the same path. `packages/conformance/src/flow-page.ts` mounts a restricted HTML processor or a Wasm worker and sends actual work over the private port. No upstream Napplet pass or outside-wubl notice is required. The report records `protocol: "flow"` and the SHA-256 of the original file. A wrong binding fails without retry.

The suite covers declared capabilities, including sample transfers, reports, sidechains and grouped offline output. The 1.5 ms limit measures a complete block through the selected binding. An isolated implementation can fail this budget even if its samples are correct. `pnpm test:tooling` also checks the reviewed built-ins against an independently generated application pin. Never derive such a pin from a submitted file.

A Wasm check without an application pin uses the same metered execution policy as Studio. To check a file under the reference interpreter, choose it explicitly through the Node API. This mode retains the same render budget and can be slower.

```ts
import { runConformance } from '@wubl/conformance';

const report = await runConformance('processor.wasm', {
  protocol: 'flow',
  execution: 'interpreter',
});
```

### Historical Napplet projects

```sh
pnpm wubl check wobble                 # build, then both passes
pnpm wubl check wobble --json          # the ConformanceReport as JSON
pnpm wubl check wobble --no-upstream   # the wubl pass only
pnpm wubl check dist/device.html       # a built file, no build step
```

`wubl check` (`packages/cli/src/main.ts`) builds `dist/device.html` unless `--no-build` is given, then calls `runConformance` from `@wubl/conformance` (`packages/conformance/src/run.ts`). The standalone binary `wubl-conformance <module.html | dir>` runs the same report; it exits 0 when conformant, 1 when not, and 2 on a usage or runtime error.

**Pass 1 checks the device protocol over NAP-FLOW.** The conformance page mounts the file in fresh frames and supplies a synchronous, in-page implementation of the Web binding (`packages/conformance/src/page.ts`). It expects a valid `hello` within 5 seconds and runs `runChecks` on a pool of instances. Controls use signals and renders use timed pulls with matching block replies. The browser measures the budget. A separate mount without any runtime checks the outside-wubl notice and warns if absent.

The top-level `protocol` is `napplet` on this route. Read `module.transport` only as a diagnostic. The SDK sends `"flow"` directly. The guest adapter stamps `"legacy"` when an older module uses its compatibility API. An omitted marker gives no evidence either way. See [versioning](/protocol/versioning#identifying-the-binding).

**Pass 2, napplet conformance, upstream and unchanged** (`@napplet/conformance-cli`): the sandbox without same-origin, boot after the injected `window.napplet`, no forbidden globals, well-formed envelopes, no navigation. Manifest checks are skipped until a manifest exists.

The report passes when every wubl error check passes and upstream passes (or was skipped with `--no-upstream`).

## Reading failures

| Failure | Usual cause |
|---|---|
| no hello | the module awaits something before `runDevice`, or throws at boot |
| `first sound at N, wanted 137` | an oscillator starts at phase 0, where saw and square output 0: start at 0.25 |
| `output without a note` | DC offset, noise, or a sidechain passed straight through |
| `two fresh instances differ` | `Math.random`, the time, or state shared between instances |
| render budget | too many voices, or allocation per sample; the budget is per 512-frame block |

## End to end in the studio

`pnpm test:e2e` builds the studio and drives it headless with the device host, module sessions and the worklet (`tests/e2e/*.mjs`). To check a module there, put it on a track in a test project and assert its status is `streaming` through `window.__wubl.devices`. Never open a visible browser for this; every runner here is headless.
