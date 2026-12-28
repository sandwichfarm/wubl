# Which frame receives a recovered event

The guest still rejects every event outside `[t0, t0 + frames)`. The planner and router have to preserve that invariant after a skipped interval. The tests below run on the production Rust planner and its generated browser engine. A function passing an isolated test says nothing about sustained device capacity.

| Reproduction | Failure observed before correction | Required behavior |
| --- | --- | --- |
| 124 BPM, 48 kHz, 512 frames, attack at 143360, resume at 149504 | The release at 149166 was already 338 frames late | Deliver one release at 149504, followed by an empty block |
| Clock skips a held note whose pitch is taken again at frame 18 | The retrigger delayed the old release until 18 | End the old note and restore its lock at the first deliverable frame 16 |
| One expired lock and a new short lock from frame 18 to 20 | The first repair combined both releases and lost the restore at 16 | Restore the base at 16 and 20, with the new lock at 18 |
| A different pitch takes the lock immediately at frame 16, releases it at 17 and the original pitch returns at 18 | The first repair overwrote the new value of 0.9 with 0.25 at frame 16 | Preserve 0.9 at 16, restore 0.25 at 17, then set 0.7 at 18 |
| Tempo changes from 60 to 240 at tick 21 just after a clock jump | Mapping tick 20 through the new segment moved its release to frame 1037 | Retire the expired voice at 1024 before applying new attacks |
| A live tempo edit starts on the first uncommitted tick, 11 at frame 550 | The faster segment extrapolated tick 10 into the new block, duplicating an attack from frame 500 at 537 | Schedule only the remaining release at 587 |
| A plan pauses for one block while a held release falls due | The release at frame 10 leaked into a block starting at 16 | Resume with the owed release at frame 16 |
| 96 kHz, 20 BPM, 256 frames, frontier jumps to 1536 | A queued stop, seek, scene or deleted region could send frame 1800 in the block ending at 1792 | Release overdue voices at 1536 and make the queued change at 1800 in the next block |
| Verified signed project with tick and duration 20.8 | Frame 520 appeared in the block ending at 512. The first attempted fix rounded it to 525 | Keep frame 520 in the second block, and keep the project's original bytes |
| In-bounds imported note at 2.25 for 1.5 ticks | Rounding shifted frames 56–93 to 50–100 | Retain frames 56–93 |
| Positive launch quantum 40.55 in recording | Rounding the quantum moved a take at frame 1014 to 1025 | Keep the original estimate at frame 1014 |
| A 40.96-tick quantized seek before a 240-tick loop | Subtraction put the first wrap just before the boundary and lost both later cycles | Compute wraps from the original anchor. Initial and repeated attacks land at 1024, 7023 and 13024 |
| A gate shorter than one sample or a cut on the sample of its attack | An Off sorted before the On and the note stayed on | Keep the release and its locks until the next sample, even across a block boundary |

The [first playback correction](https://github.com/sandwichfarm/wubl/commit/a5f2049542f9bc4e6b299a3d542286c146c5dff4) retires overdue voices **before** rendering the first resumed window. Only lock restores superseded at the first frame are removed. A continuous block needs no extra resume scan.

## Why the clock changed again

The third candidate failed two session comparisons before any timed job. At a live tempo edit the new inverse can move behind the tick where the edit was anchored. Globally bounding it changed 235 of 641 recorded rows at both 48 kHz and 96 kHz. The [per-source correction](https://github.com/sandwichfarm/wubl/commit/a8ab80940fc8116d73626a81f2ef4371be06a114) lets the song clock, metronome and tempo lane follow the original projection. Only an unchanged source remembers which attacks it already sent. A launch or a seek can therefore start immediately without replaying its siblings. [Short blocks between ticks](https://github.com/sandwichfarm/wubl/commit/8848c5448d91fca6e6bb1befffe0ac41e6a953db) preserve pending changes.

On the [fourth candidate](https://github.com/sandwichfarm/wubl/commit/839b9a046c8bd51c000d0289dafc78096c7b6434) the 24 original traces matched, including 5,406 plans. A separate 500-seed comparison matched 240,000 additional editing plans against [JS INC](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21). These are reference cases. Deliberate corrections to malformed block ownership, replayed attacks and short gates can differ from the original.

## Project compatibility

The [planner](../../../../rust/planner/src/score.rs) detects fractional positions, gates and launch quanta while reading a score. A flag persists through edits because a held release or a pending change can outlive its clip. Integer projects continue to use the original integer inverse. For fractional material the [clock](../../../../rust/planner/src/clock.rs) checks the projected sample at each boundary and its predecessor. If floating-point cancellation makes the estimate ambiguous it uses a bounded search. This requires no audio scan, PCM copy, new guest field or per-block clip inventory. The same source window governs attacks, cuts, release ownership and scene history. Active Torus regions use a stable seek or wrap origin. The [take scheduler](../../../../apps/studio/src/audio-work.ts) retains its audible-position estimate using the project’s unmodified launch interval.

The [release replay](fractional-playback.tar.gz) and [checksum](fractional-playback.tar.gz.sha256) include the independent diagnostic evidence. The 171 rows in eleven series cover boundary membership, seeks, placement, automation, tempo, loop wraps, dormant slots, Torus lifecycle and held notes. All 48 archive checksums verified and all eleven release output streams matched the saved bytes. These overlapping scenarios deliberately concentrate on edges and cannot establish symptom frequency. Archived controls have their own source identities.

## Events between whole ticks

The fourth candidate missed five executable lines in the combined Rust report. Probing those branches revealed seven failures in eight [boundary cases](../../../../packages/engine/test/automation-boundary.test.ts). A seek to 940 on a 41.44-tick interval could lose the peak at sample 1536 before the next regular sample at 1550. A loop restart could move to 1550 too. At a 255.16-tick interval a beat and a tempo change due on sample 8703, the last frame in the block, could be dropped or delayed.

[480db1fc](https://github.com/sandwichfarm/wubl/commit/480db1fcf844ea9c6087ccb3c176254500618909) considers the candidate events on both sides of the inverse-clock estimate and checks their actual projected position. It preserves any applicable control point before the first full tick. Those eight tests, the [native scheduler regressions](../../../../rust/planner/src/tests/automation_boundary.rs), the original 24 reference traces and all 240,000 additional editing plans passed. A [whole-tick seek comparison](seek/) records the inherited tempo behavior and the compatibility constraint.

## Loop endpoints and queued launches

Independent review found a rounding error at the end of repeated loops, even after all 183 cases in the [preceding replay](fractional-playback-w7.tar.gz) passed. At 44.1 kHz a note, a tempo change and a Torus command at song tick 960 could enter the loop [0, 960). The unintended tempo change could advance the next valid note from 45527 to 45526. At 48 kHz a held note could release one sample before the matching pulse. At a separate [queued transition](seek/), timeline automation could start early or disappear.

[acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) uses one absolute endpoint for each wrap. A clipped release uses that endpoint, even if its attack was in a different processing block. The scheduler records automation ownership when it queues a launch and applies it before the track consumes the launch. The new work operates on event positions. It does not read or copy PCM. [Loop tests](../../../../packages/engine/test/loop-limit.test.ts) cover ordinary and Torus regions, repeated commands, tempo changes, pulses and automation.

The [release replay](fractional-playback-w8.tar.gz) records 212 directed cases per pinned build. All 183 previous cases stayed byte-identical between 480db1fc and acd831bf apart from the engine digest header. The 29 added cases had 29 failures at 839b9a04, 23 at 480db1fc, five on the intermediate build and zero at acd831bf. All 109 archive checksums and 57 captured streams on the three pinned releases verified. See the [replay instructions](fractional-playback-w8.md). These are scheduler checks. They say nothing about sustained device capacity.

## Reproduce

See [per-track and empty-block cases](../../../../rust/planner/src/tests/projection.rs), [fractional time](../../../../rust/planner/src/tests/subticks.rs), [Rust restart cases](../../../../rust/planner/src/tests/resume.rs), [the browser scheduler](../../../../packages/engine/test/planner-wasm.test.ts), [the signed project](../../../../apps/studio/test/signed-project-frames.test.ts) and [the recording test](../../../../apps/studio/test/store-recording.test.ts). The signed fixture creates a local event, checks the file hash with fake relays, opens the resulting project and compares its serialization before and after planning. No remote publication is involved.

```sh
cargo test --locked --manifest-path rust/Cargo.toml -p wubl-planner
pnpm build:rust
pnpm exec vitest run --project unit --no-file-parallelism --no-fsModuleCache \
  packages/engine/test/automation-boundary.test.ts packages/engine/test/loop-limit.test.ts \
  packages/engine/test/planner-wasm.test.ts \
  packages/engine/test/fractional-playback.test.ts apps/studio/test/signed-project-frames.test.ts \
  apps/studio/test/store-recording.test.ts apps/studio/test/record-take.test.ts
```
