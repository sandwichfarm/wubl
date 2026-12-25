# Historical guest compatibility

Run this optional check from the repository root with Node 26 and the dependencies installed from the workspace lockfile.

```sh
node tests/parity/devices/historical.mjs --check
```

The check compares 30 cases against [the recorded hashes](historical.json). Omit `--check` to print the observations without comparing them. Both commands keep the working tree unchanged.

The five commits and their source blobs must already exist locally. The script resolves the full commit IDs below and reads blobs directly from Git. It disables replacement refs and lazy fetches. Tag names and a tracking branch are unnecessary once the objects are present. A shallow clone missing those objects cannot run this check.

| Source | Commit | Device protocol |
| --- | --- | --- |
| v0.3.0 | `3c2847597875efaa5ffbd32789a94430515ab2c7` | 0.4.0 |
| v0.17.0 | `3a6cbe55cc7d7487c8fc91d037925683a5de5385` | 0.5.0 |
| v0.21.0 | `9d3219e796d0c1e4608891b090c991056ae66ee3` | 0.6.0 |
| v0.30.0 | `22de69a443de83721ebba88257f9e494699c144c` | 0.6.0 |
| Pre-port main | `7023da45137667b2fc06129a4b33eb51a95f6f21` | 0.6.0 |

For each commit, esbuild bundles that revision’s SDK, device runtime, protocol, Keys instrument and FX Delay effect in memory. External dependencies come from the current lockfile. A fresh Node process runs the [device session](session.mjs) using the historical `runDevice`, the current guest adapter and the pinned FLOW binding. [Stimuli](stimulus.mjs) cover live and offline Float32 and offline 16-bit base64. Each case requests 16 blocks totalling 8,576 stereo frames, including a seek back to frame zero.

The session checks the legacy handshake, configuration, exact pull IDs, interval echoes, finite non-silent output, state responses and zero guest buffer transfers. The full set covers 480 pulls and 257,280 stereo frames. The JSON records SHA-256 digests of each combined in-memory guest bundle, each case’s ordered PCM bytes and its ordered control messages. The session removes the checked transport marker before hashing controls. Timing data is outside both message digests.

The reference uses the adapter and session at `d4476fa3297fc54da7e2bb5015469f4c97815ff2`, Node 26.14.0, esbuild 0.28.2 and macOS arm64. Compiler output or floating-point math can vary across toolchains and architectures. Inspect the affected digest before interpreting differences. This source check leaves historical publications untouched. Browser mounting, signed-file verification, hardware and registry package installation require separate checks.
