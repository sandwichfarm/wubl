# Engine and mixer parity

The reference is the public JavaScript engine and the existing desktop mixer at
[`7023da4`](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21).
Both suites run on synthetic data without opening audio devices.

## Check a candidate

Use Node 26 and the repository's Rust toolchain. The native fixture also
requires the desktop audio crate's build dependencies, including `pkg-config`
and `libasound2-dev` on Ubuntu. CI needs no second checkout.

```sh
pnpm install --frozen-lockfile
pnpm build:rust
pnpm test:parity
node --test tests/bench/sweep/*.test.mjs
node tests/bench/sweep/native-mixer.mjs --check
```

| Trace | Comparison |
| --- | --- |
| Project files | Validation errors, split and recorded notes, nested snapshots, compact eight-row and full sixteen-row saves, Unicode, licence and composition metadata |
| Playback | Every plan, note and parameter list, pulse, song anchor, track state, audible position, scene mark and take at 44.1, 48 and 96 kHz |
| Live editing | Replacement previews, manual launches and scene follows at exact boundaries, paused cues, quantized joins, two seeded sequences of immutable score edits and restores |
| Signal and routing | Interleaved float and base64 blocks, ownership, clipping, capture bursts, shared sidechains, group and return routing, delay compensation, mid/side, gain ramps and filter state |
| Samples and WAV | Transients, resampling, stretching, dithered silence, float and integer WAV bytes including a UTF-8 INFO trailer |
| Native callbacks | 0, 8, 32, 64 and 73 rings at three rates, including nonuniform callback lengths at 44.1 and 96 kHz |

The engine reference contains 24 SHA-256 digests covering 5,870 rows,
including 5,406 playback blocks. Each input row is one JSON line with a final
newline. Object key order and Map iteration order matter. Typed array records
carry the type, byte count and SHA-256 of exactly the visible bytes. Undefined
fields, nonfinite numbers and negative zero retain separate representations.
The fixture assigns stable IDs. The generated split-region ID is checked for
its expected prefix and uniqueness before substitution.

The test bundles each checkout's real entry points and dependencies. It runs
the candidate twice. A local WebAssembly binding in the second bundle counts
completed export calls, including one
`planner_next` per playback block. It uses the actual imported modules and
memory. The [performance comparisons](../bench/sweep/README.md) keep these
counters outside timed passes.

The native test compiles a private source copy in release mode. It calls
`Mixer::render` directly, checks the shared crate was built, and compares
callback counts, output lengths and a rolling 64-bit checksum over stereo
sample bits. Timings are excluded. This does not measure physical device
latency or driver compatibility.

## Locate and reproduce a difference

The optional baseline argument compares each engine row and prints the
first difference per trace. Recording verifies the commit and refuses a
dirty worktree. It writes JSON to stdout so old and new expectations can be
reviewed before any reference file changes.

```sh
base="$(mktemp -d)/main"
git worktree add --detach "$base" 7023da45137667b2fc06129a4b33eb51a95f6f21
(cd "$base" && pnpm install --frozen-lockfile)
node tests/parity/engine.mjs "$base"
PARITY_SEEDS=36 node tests/parity/engine.mjs "$base"
mkdir -p test-results/parity
node tests/parity/engine.mjs --record "$base" > test-results/parity/engine.json
node tests/bench/sweep/native-mixer.mjs --record "$base" > test-results/parity/native.json
diff -u tests/parity/7023da4.json test-results/parity/engine.json
diff -u tests/parity/native-7023da4.json test-results/parity/native.json
git worktree remove "$base"
```

The optional seed count runs additional edit traces directly against that
checkout, one 480-block performance per seed starting at 1. This leaves the
committed references unchanged.

See [upgrade parity](upgrade.md) for saved profiles, permissions and archives.
