# Device SDK parity

Run identical device definitions through four routes. The earlier generated SDK uses its guest compatibility adapter. The Rust port's SDK talks directly to the [pinned NAP-FLOW guest binding](../../../packages/shim/src/generated/flow/binding.ts). The [standalone checks](../../../packages/device/test/parity.mjs) install the production FLOW guest and host endpoints on a real private MessageChannel, using the same `runDevice` entry as the bundled iframe processors. Both the compatibility session and the current session run every Float32 scenario.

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

The runner discovers the current `devices/*/src/main.ts` entries and bundles their definitions in memory. Each SDK runs in a separate process with synthetic input. The first two use synchronous structured clones. The compatibility session transfers a packed record for every reply. The current session transfers the exact result buffer and any checked side effects. Both verify detachment. The comparison opens no browser, hardware audio device or network connection.

Each device renders live f32 and offline f32. The two historical routes also render offline i16b64. Standalone FLOW requires f32. Sixteen pulls per scenario vary from 64 to 1,024 frames and include a seek, scheduled parameters, note events, panic and, when supported, sample zones, per-note effects and sidechains. Every scenario must produce finite, non-silent stereo output.

The original two-route rows and aggregate digests retain their original format. The `standalone` object records the compatibility Float32 comparison. The `current` results must agree on every row and transfer count. Both require identical PCM and ordered controls, normalizing the verified encoding list to f32 and sorting map keys for comparison across CBOR and JavaScript. Record counts include the open response and sample acknowledgements. Application packet counts exclude those binding records.

The test checks the hello marker, adapter use, report order, pull IDs, intervals, state replies and ownership of each transferred buffer. It compares exact PCM bytes and ordered control signals. It removes the verified transport marker before hashing controls and excludes elapsed render time from PCM. A mismatch identifies the failing device and scenario and exits nonzero. Browser mounting, surfaces and audio hardware are separate checks.
