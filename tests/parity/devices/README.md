# Device SDK parity

Run the current device definitions through the earlier generated SDK with its guest compatibility adapter and through the current SDK directly. Both use the [pinned FLOW guest binding](../../../packages/shim/src/generated/flow/binding.ts). This isolates transport and SDK changes while keeping the DSP code identical.

The [historical guest check](historical.md) also plays Keys and FX Delay with each release's original DSP and runtime across five revisions, from protocol 0.4.0 through 0.6.0.

Use Node 26 and the workspace dependencies. Supply a trusted pre-FLOW checkout with `apps/studio/src/generated/device-runtime.ts` built. The test executes that file's SDK in Node. To prepare the [pre-port revision](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and compare from the candidate root, run

```sh
git worktree add --detach ../wubl-before 7023da45137667b2fc06129a4b33eb51a95f6f21
(cd ../wubl-before && pnpm install --frozen-lockfile && pnpm devices)
pnpm install --frozen-lockfile
node tests/parity/devices/compare.mjs --reference=../wubl-before
```

You can also pass the generated file itself. Add `--rows` to include counts and SHA-256 digests for every device and scenario.

```sh
node tests/parity/devices/compare.mjs \
  --reference=../wubl-before/apps/studio/src/generated/device-runtime.ts \
  --rows > device-parity.json
```

The runner discovers the current `devices/*/src/main.ts` entries and bundles their definitions in memory. Each SDK runs in a separate process with synthetic input and a synchronous structured clone on every delivery. The comparison opens no browser, hardware audio device or network connection.

Each device renders live f32, offline f32 and offline i16b64. Sixteen pulls per scenario vary from 64 to 1,024 frames and include a seek, scheduled parameters, note events, panic and, when supported, sample zones, per-note effects and sidechains. Every scenario must produce finite, non-silent stereo output.

The test checks the hello marker, adapter use, report order, pull IDs, intervals, state replies and ownership of each transferred buffer. It compares exact PCM bytes and ordered control signals. It removes the verified transport marker before hashing controls and excludes elapsed render time from PCM. A mismatch identifies the failing device and scenario and exits nonzero. Browser mounting, surfaces and audio hardware are separate checks.
