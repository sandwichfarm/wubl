# W8 independent planner review

26 December 2026 UTC, against `480db1fcf844ea9c6087ccb3c176254500618909`. I used the Wubl graph for `Piece::transport`, `Run::timeline`, `Run::span`, `Lane::active` and `Planner::window`. I read the amended source and tests directly for changes since that index and unresolved relationships. Paths below are under `rust/planner/src` unless qualified. I did not build, run tests, modify product files or publish anything.

## Initial disposition at 13:50 UTC

**The W7 counterexamples are resolved in source. Hold a universal loop-boundary guarantee pending the adjacent release case.**

- `clock.rs:71–89` caps each inverse interval and rejects forward candidates at or beyond the loop end. This covers the tempo partition, next split, explicit automation breakpoints and repeated clip candidates. `torus.rs:45–60,89–125,130–147` keeps the cycle and offset in source coordinates, corrects the candidate against both forward edges, then projects the complete command. Session playback retains the direct path. `packages/engine/test/loop-limit.test.ts` covers five tempo configurations, both clip lengths and three wraps each, checks the excluded pitch, clipped gate, downbeat, song position, control values and separately probes four Torus region and pattern cases. The native regression checks the 44.1 kHz third wrap at frame 45504 and its next attack at 45527.
- `window.rs:256–268` resolves scenes and snapshots per-lane ownership before track rendering consumes the queued launch. `automation.rs:109–178,330–362` restricts only a copied piece for the affected track. Return lanes remain full and unbound lanes silent. Both directions of the 20.72-tick case have native and engine assertions. The return samples at 1554 and 1561. The outgoing lane retains 1536 and 1550. The whole-tick test intentionally retains frame 1550 for compatibility. The fractional quantum 20.25 test checks an integral landing at 81, frame 2025.
- The owner reported that applying this policy to all integral queues changed `edits-499` row 93 and other controls. Preserving historical whole-tick dispatch is a compatibility choice. It leaves whole-window ownership on that path. The earlier whole-tick first-tempo-step issue in `pr/grid-seek.md` remains distinct. No project encoding, signed guest bytes or protocol boundaries change here.

## Additional probes from this review

1. **Clamped gate can end one frame early.** Keep the loop fixture and use 48 kHz, 512 frames, quantum 41.68, no tempo points, a 959 attack and four-tick gate. In [49152,49664) the third wrap is `61.68 + 1920 = 1981.68`, frame 49542. `timeline.rs:94–99` derives the release independently as `1021.68 + 959 + 1 = 1981.6799999999998`, frame 49541. The 44.1 kHz witness rounds both routes to the same frame and cannot detect this. Retain the stable wrap tick for clipped gates across blocks. A piece's local right edge may occur before the actual loop boundary.
2. **Pending ownership can change when editing the quantum.** In the new 20.25 case switch the project quantum to 21 after `backToTimeline(0)` and before the next plan. The scheduled launch at tick 81 remains integral. Its classification currently depends on the dispatch-time project quantum. It can therefore rejoin at 1550 instead of 2025. Store the quantum classification at enqueue if the scheduled transition must survive that edit. Otherwise document the exact dispatch-time rule and avoid claiming all fractional launches are protected.

## Cost and scope

Projection adds a cap comparison per candidate. Timeline Torus performs two adjacent-boundary checks per span and projects each command. A per-lane ownership enum and a prepass replace the final-state read. At this snapshot the prepass also walks lanes during Groove-only play even when the controls branch is unreachable. The lane-local clipping operates on fixed-size copies. No mandatory heap allocation, generic serialization, PCM scan or crossing was added here. Existing event storage can still grow. No inference about elapsed time, memory, CPU or sustainable capacity follows from these checks.

Initial SHA-256 prefixes are `807c47c8be71` automation, `8b99a7a8bfa1` clock, `fc6b530b1cf9` Torus, `4132530ba69f` window, `7456e11e0ce8` timeline, `8f06ce6f0fdd` engine automation fixture and `0d91af402d09` loop fixture.

## Amended disposition at 13:52 UTC

**Accept the amended W8 planner source for the defined scope. Both additional findings above have direct corrections and engine regression fixtures.** No outstanding blocker from this review. Execution evidence and the application-level decision remain separate.

- `clock.rs:17–44,49–92` records the absolute next wrap as `boundary` independently of the block-local `to`. A cap candidate projects to that exact boundary. The split, pulse, command and control readers exclude it with strict upper comparisons. `Piece::end` bounds inverse note candidates. `timeline.rs:94–105` now uses the boundary to terminate a clipped gate, even if the gate spans multiple blocks. A nearer region edge projects through the same map. `loop-limit.test.ts` adds the 48 kHz witness and requires both the accent and release at 49542.
- `track.rs:30–49` records whether either the launch quantum or destination was fractional when the command was created. `transport.rs:168,173,213` and `follow.rs:150` use that constructor. Slot remaps preserve the marker at `track.rs:175`. `automation.rs:155–178` consults the stored marker. The amended engine fixture checks both directions of the edit, retaining 1550 for the original whole-tick queue and 2025 for the fractional one.
- `window.rs:266–269` skips ownership preparation where no song can be rendered. The additional wrap field costs one f64 per stored piece. The transition marker and per-lane state remain bounded by track and lane counts. Integer controls retain the documented compatibility behavior. The 96 kHz / 256 partial-tick fixture checks emitted notes and an empty song row only. Studio uses 48 kHz / 512 in `apps/studio/src/audio/backend.ts`. Those are different geometries.

Amended SHA-256 prefixes are `b11ffa277d22` automation, `8746106b8e74` clock, `57c486dba009` follow, `1d1bc5b7968b` track, `dce450ad867f` transport, `fc6b530b1cf9` Torus, `4c54bae2b525` window, `c5857d654a41` timeline, `949c233233b6` engine automation fixture and `54ab97d8cb9e` loop fixture.
