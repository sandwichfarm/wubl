# Registration before the first application trial

The design, bounded worker experiment and measurement budget were approved on 26 December 2026 after the [audit](../audit.md) and [browser experiments](../prototypes/). The three text files preserve the approved source bytes, including their original relative references to the review harness. Their prospective wording and open questions describe the checkpoint. See the [implementation ledger](../traceability.md) for what changed.

| Record | Purpose |
| --- | --- |
| [Architecture](proposal.txt) | Independent protocol, package boundaries, ownership, guest security and placement |
| [Decision ledger](ledger.txt) | Original 29 decisions and evidence requested |
| [Plan and budget](matrix.txt) | Controls, failure policy, comparison gates and time limits |
| [Order](order.json) | All 590 application observations, 127 diagnostic positions, blocks, predecessors and budgets across 442 launcher jobs |
| [Builds and policy](freeze.json) | Git revisions, source and binary digests, toolchain, processor identity and fixed placement |

The [operator](../../../../tests/bench/standalone/README.md) was frozen at [81748594](https://github.com/sandwichfarm/wubl/commit/81748594207bc90dd94021ddac05911f2245bc6f). The selected application is [acd831bf](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4). The runner sets the deadline to 600 minutes from the first launch session. The manifest uses no additional calendar cutoff. Use the plain build for observer controls. The config digest identifies the private local file containing absolute paths. Another machine will have different paths. Check the build and harness identities independently.

Before any timed position, the [first build](preflight-w3.json) lost a Torus iframe during software graphics startup. A queued delivery waited 1,089 ms against a 1,000 ms deadline. A separate trace found a 1,075 ms renderer task during the first software draw. The [replacement](requalification.json) changes one production assignment. The current Torus pin now uses the same guarded receiver as the other reviewed built-ins. Older documents keep deferred dispatch. This keeps the private event hidden and leaves all deadlines intact. Compare both manifests for the updated I build and packaging hashes. Controls A through D, all guest bytes, processor eligibility, order, thresholds, operator and budget are unchanged.

The [second candidate](preflight-w4.json) passed its local checks, then [failed the packaged Linux playback gate](https://github.com/sandwichfarm/wubl/issues/226). A separate macOS pressure reproduction exposed [overdue release and sidechain ordering defects](https://github.com/sandwichfarm/wubl/issues/227). The [third candidate](playback-requalification.json) retires overdue voices before new attacks, initially rounded imported timing to whole ticks, preserves dependency order and installs all recovery queues before notifying abandoned work. It also bounds event backing stores before a trusted sink hop. The Studio and host files receiving observation code changed. The observer source, insertion points, control builds, guest pins, processor eligibility, order, thresholds and budgets remain fixed. These corrections and the previous candidate's [checks](../verification/w4/) predate the first measured position. They used no optimization rounds.

Verification disqualified the [third build](preflight-w5.json) before any timed position. A global clock bound broke two reference session traces. Rounding changed audible frames in valid signed projects. An unregistered intermediate build (W6) still missed five executable Rust lines and failed seven of eight automation probes after fractional seeks. The next intermediate build (W7) passed the combined native and Wasm line gate, but missed one line on Wasm alone. Independent review reproduced an excluded loop event and incorrect automation ownership across a fractional launch. The [fourth registered candidate](clock-requalification.json) keeps replay protection local to each source, handles blocks without a grid tick and assigns each projected automation point, pulse and tempo change to the block containing its audio frame. Loop releases follow the same absolute wrap as attacks. Fractional launches preserve their ownership decision across edits. Whole-tick launches retain the historical behavior for project playback compatibility. A separate return annotation restored the JSR declaration check. Coverage observes the active Wasm instance and collects the worker probe without profiling an uncredited page. The worker-only run observed one fewer covered branch in the [controlled probe](../verification/ubuntu/) and has no role in measurement.

The [Ubuntu browser failures](../verification/ubuntu-web/) are known before launch. The uninstrumented 64-module readiness check stopped during audition on three revisions. Editor switches missed mixer deadlines on both bindings and Workbench issued a CPU warning for Saturate. The application experiment retains these failures and uses its original, independently observed Mac scenarios. A local pass cannot clear those release checks. No change to deployment eligibility follows from selecting the build for study.

All 16 observer source pairs, the four control builds, reviewed processor identities, measurement harness, policy, order, thresholds and budgets remain unchanged from the third registration. No timing job or optimization round preceded this revision.

## Decisions fixed in advance

- Compare corrected JavaScript I with original JavaScript INC A and retained standalone D separately on each host. Keep compiled W and mixed M in their own rows.
- Apply the same four-worker policy to I and R once there are 32 eligible effects. Select indices `floor(k × eligible / 4)` for k from 0 to 3 in graph order. Only the exact reviewed Saturate document and processor can qualify. P reverses placement at the 32- and 64-module checkpoints. R adds two local relay turns with placement held constant.
- At 64 modules require four usable CPU pairs, at least three favorable directions and at least 5% paired median savings per delivered audio second. Check whole-tree CPU against A and renderer main-thread CPU against R. The relay comparison must also avoid a median total CPU increase. Require clean playback, preserved capacity and latency margins, and check the sustained trials.
- The other primary application outcome is throughput for the second complete export in settled editing. Require identical PCM, all three pairs favorable and at least 5% paired median improvement. An overall win also requires the route and reliability gates. Keep first exports, Acid and 32-module secondary results separate.
- Limit measurement to 600 minutes including a 15-minute reserve. Allow at most two further 45-minute rounds with a measured cause, one isolated change, four matched pairs and regression checks. Report failed products where they occurred. Only a documented external interruption permits one retained replacement.

## Verify the register

The [checksum file](SHA256SUMS) has SHA-256 `9f6eda6f9002b5ed7e886f0376f2f85021421263fa87c3136a7c53e054ffa5ee`. Run from the Wubl root with the locked dependencies. Printing the schedule launches no browser.

```sh
set -eu
d=docs/performance/flow/registration
(cd "$d" && shasum -a 256 -c SHA256SUMS)
node tests/bench/standalone/run.mjs | cmp - "$d/order.json"
```
