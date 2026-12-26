# Registration before the first application trial

The design, bounded worker experiment and measurement budget were approved on 26 December 2026 after the [audit](../audit.md) and [browser experiments](../prototypes/). The three text files preserve the approved source bytes, including their original relative references to the review harness. Their prospective wording and open questions describe the checkpoint. See the [implementation ledger](../traceability.md) for what changed.

| Record | Purpose |
| --- | --- |
| [Architecture](proposal.txt) | Independent protocol, package boundaries, ownership, guest security and placement |
| [Decision ledger](ledger.txt) | Original 29 decisions and evidence requested |
| [Plan and budget](matrix.txt) | Controls, failure policy, comparison gates and time limits |
| [Order](order.json) | All 590 application observations, 127 diagnostic positions, blocks, predecessors and budgets across 442 launcher jobs |
| [Builds and policy](freeze.json) | Git revisions, source and binary digests, toolchain, processor identity and fixed placement |

The [operator](../../../../tests/bench/standalone/README.md) was frozen at [81748594](https://github.com/sandwichfarm/wubl/commit/81748594207bc90dd94021ddac05911f2245bc6f). The measured application is [a92266a6](https://github.com/sandwichfarm/wubl/commit/a92266a67897c5e8c4ae0b725bccaca58111c05a). The runner sets the deadline to 600 minutes from the first launch session. The manifest uses no additional calendar cutoff. Use the plain build for observer controls. The config digest identifies the private local file containing absolute paths. Another machine will have different paths. Check the build and harness identities independently.

Before any timed position, the [first build](preflight-w3.json) lost a Torus iframe during software graphics startup. A queued delivery waited 1,089 ms against a 1,000 ms deadline. A separate trace found a 1,075 ms renderer task during the first software draw. The [replacement](requalification.json) changes one production assignment. The current Torus pin now uses the same guarded receiver as the other reviewed built-ins. Older documents keep deferred dispatch. This keeps the private event hidden and leaves all deadlines intact. Compare both manifests for the updated I build and packaging hashes. Controls A through D, all guest bytes, processor eligibility, order, thresholds, operator and budget are unchanged.

The [second candidate](preflight-w4.json) passed its local checks, then [failed the packaged Linux playback gate](https://github.com/sandwichfarm/wubl/issues/226). A separate macOS pressure reproduction exposed [overdue release and sidechain ordering defects](https://github.com/sandwichfarm/wubl/issues/227). The [third candidate](playback-requalification.json) retires overdue voices before new attacks, keeps launch and playback on the integer grid, preserves dependency order and installs all recovery queues before notifying abandoned work. It also bounds event backing stores before a trusted sink hop. The Studio and host files receiving observation code changed. The observer source, insertion points, control builds, guest pins, processor eligibility, order, thresholds and budgets remain fixed. These corrections and the previous candidate's [checks](../verification/w4/) predate the first measured position. They used no optimization rounds.

## Decisions fixed in advance

- Compare corrected JavaScript I with original JavaScript INC A and retained standalone D separately on each host. Keep compiled W and mixed M in their own rows.
- Apply the same four-worker policy to I and R once there are 32 eligible effects. Select indices `floor(k × eligible / 4)` for k from 0 to 3 in graph order. Only the exact reviewed Saturate document and processor can qualify. P reverses placement at the 32- and 64-module checkpoints. R adds two local relay turns with placement held constant.
- At 64 modules require four usable CPU pairs, at least three favorable directions and at least 5% paired median savings per delivered audio second. Check whole-tree CPU against A and renderer main-thread CPU against R. The relay comparison must also avoid a median total CPU increase. Require clean playback, preserved capacity and latency margins, and check the sustained trials.
- The other primary application outcome is throughput for the second complete export in settled editing. Require identical PCM, all three pairs favorable and at least 5% paired median improvement. An overall win also requires the route and reliability gates. Keep first exports, Acid and 32-module secondary results separate.
- Limit measurement to 600 minutes including a 15-minute reserve. Allow at most two further 45-minute rounds with a measured cause, one isolated change, four matched pairs and regression checks. Report failed products where they occurred. Only a documented external interruption permits one retained replacement.

## Verify the register

The [checksum file](SHA256SUMS) has SHA-256 `af828191f424d1c2329b9d02d5502c617182aaef10e68025a095d200e8c1199d`. Run from the Wubl root with the locked dependencies. Printing the schedule launches no browser.

```sh
set -eu
d=docs/performance/flow/registration
(cd "$d" && shasum -a 256 -c SHA256SUMS)
node tests/bench/standalone/run.mjs | cmp - "$d/order.json"
```
