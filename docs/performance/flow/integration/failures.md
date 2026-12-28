# Disposition of the frozen candidate's unit failures

The preserved `logs/unit-suite-final.log` for Wubl `284ed64b20c0e767fedd0fd73c4c912b3eeb3094` and FLOW `f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e` has SHA-256 `2f2d09bb9098eea355cd7b2776528d93b499f76315467d18080f7e17440c01c4`. Its summary at lines 843–845 reports 3,390 passing and **44 failing** tests across 319 files, with **three additional unhandled rejections**.

The 44 rows below cover every failed case. “Log” locates the original × line, including each parameter value. “Draft” gives the nearest test line at the [starting Wubl draft](https://github.com/sandwichfarm/wubl/commit/74a7b53caf2c19308d2ecaa205c1284daad195d3). Vitest grouped common stacks into 39 reports. The 20 repeated labels at lines 513–532 all came from teardown attempting to stop an absent private monitor. Counting those labels again would give 64. The migration uses `DeviceHost.dispose()` and closes test ports after each case.

On December 28 at 12:03 UTC, the three draft suites passed 66/66 with the FLOW dependency set to `df8321a6`. The two host suites still used Kehto's device service. The Studio test called private host methods. The integration keeps draft worker placement and routes processor traffic through the [standalone sessions](../../../../packages/host/src/device-flow.ts). The [shell adapter](../../../../packages/host/src/napplet-adapter.ts) exposes no device service. The [test fixture](../../../../packages/host/test/flow-peer.ts) substitutes browser mounts and controls responses over real private message ports. Worker tests exercise the production [sink core](../../../../packages/host/src/sink-worker-core.ts) with controlled clocks and worker faults. These tests cover host behavior. Actual guest execution, cross-browser behavior, hardware and performance require separate evidence.

## Channels and worker placement

All 17 cases stopped in `mountIframe` because the former INC fixture supplied a window without `setTimeout` (log lines 157–410). None reached the intended assertion. Draft lines refer to [channels.test.ts](https://github.com/sandwichfarm/wubl/blob/74a7b53caf2c19308d2ecaa205c1284daad195d3/packages/host/test/channels.test.ts). Current links marked C point to that suite and R to host recovery.

| ID | Log | Draft | Original expectation | Integrated check |
| --- | ---: | ---: | --- | --- |
| C01 | 73 | 43 | Distinct mounts and publication identity | [C62](../../../../packages/host/test/channels.test.ts#L62) checks four instance IDs, frames, private generations and hashes. The local identifier stays absent, replacing the fabricated `wubl-3` publication. Empty and repeated signed identifiers stay private. |
| C02 | 74 | 54 | Last reader may hand off wet input | [C79](../../../../packages/host/test/channels.test.ts#L79) checks detachment and exact samples after mutating retained input, subview and sidechain. The aliased case must have separate main and auxiliary buffers. |
| C03 | 75 | 96 | Reserve space for 128 simultaneous launches | [C121](../../../../packages/host/test/channels.test.ts#L121) checks all 128 pending, opened and disposed once. One session per frame retires the old 30/30/30/30/8 hidden-sink partition. |
| C04 | 76 | 105 | Failed open releases a reservation | [C136](../../../../packages/host/test/channels.test.ts#L136) rejects an invalid transport, disposes its frame and keeps 29 prior routes plus a successful next mount. |
| C05 | 77 | 118 | Remote and local close release only once | [C149](../../../../packages/host/test/channels.test.ts#L149) checks one peer-close callback, repeated local disposal and 31 surviving routes after two more opens. Hidden-sink counts no longer exist. |
| C06 | 78 | 132 | Chain work goes through the authorized channel | [C164](../../../../packages/host/test/channels.test.ts#L164) checks ordered Work, exact PCM and elapsed time, callback fallback for an unconfirmed mixer, and closure on nonfinite PCM. [C188](../../../../packages/host/test/channels.test.ts#L188) isolates an explicit Fault. [R360](../../../../packages/host/test/host-recovery.test.ts#L360) checks stale-stage confirmation. |
| C07 | 79 | 171 | Cancel the moved device without affecting a new ring owner | [C207](../../../../packages/host/test/channels.test.ts#L207) rejects copied and revoked handles as cancellation authorities. Only the matching outstanding ordinal receives Cancel. The replacement returns exact PCM and the late result stays invisible. |
| C08 | 80 | 211 | Missed pongs during ordinary renders | [C240](../../../../packages/host/test/channels.test.ts#L240) keeps the route through 999 ms, then closes it once at 1,000 ms. |
| C09 | 81 | 228 | Detect independent worker termination | [C255](../../../../packages/host/test/channels.test.ts#L255) checks liveness-port closure in under 500 ms and only one failure even after a later error. |
| C10 | 82 | 245 | Recover in place and preserve callback order | [C269](../../../../packages/host/test/channels.test.ts#L269) checks abandoned render times before the failed chain callback and recovery last. A new channel retains the same frame and configured session. Both old requests receive Cancel. Only the new result reaches the listener. |
| C11 | 83 | 280 | Intentional disposal is healthy | [C303](../../../../packages/host/test/channels.test.ts#L303) ignores retired traffic and advances twelve audio clocks without terminating the worker or incrementing failures. |
| C12 | 84 | 295 | Distinguish a slow device from a dead worker | [C316](../../../../packages/host/test/channels.test.ts#L316) holds Work over twelve clocks, checks healthy pongs and completes with exact PCM. |
| C13 | 85 | 314 | Detect worker loss within five audio clocks | [C331](../../../../packages/host/test/channels.test.ts#L331) checks no failure through clock four and one closure and chain failure on clock five. |
| C14 | 86 | 334 | Restart the miss window after coalescing | [C347](../../../../packages/host/test/channels.test.ts#L347) checks a large gap, tightly clustered clocks, and the next four normal intervals up to the exact failure. |
| C15 | 87 | 362 | Give a delayed event loop grace | [C370](../../../../packages/host/test/channels.test.ts#L370) advances the delayed host clock, preserves the route through the grace interval and then requires closure. |
| C16 | 88 | 383 | Monitor the fallback worker after a port rejection | [C386](../../../../packages/host/test/channels.test.ts#L386) verifies the failed combined bridge is destroyed once, then detects independent worker closure. |
| C17 | 89 | 400 | Allow only host controls on the combined worker | [C401](../../../../packages/host/test/channels.test.ts#L401) requires the draft's two private controls for sink and devices. It checks state before Work, correct PCM, opt-in recovery, closure for the other route and duplicate receipt rejection. [R56](../../../../packages/host/test/host-recovery.test.ts#L56) blocks fabricated audio in ordinary messages. |

## Admission and recovery

Draft lines refer to [host-recovery.test.ts](https://github.com/sandwichfarm/wubl/blob/74a7b53caf2c19308d2ecaa205c1284daad195d3/packages/host/test/host-recovery.test.ts). A links to the admission suite and R to recovery. The candidate handled device dispatch on the main page without the old sink worker. Hence “no sink” means the removed fixture failed its own startup check. “Timer” denotes the same missing window timer seen in C01–C17. Each H07–H26 case also hit the shared cleanup error at line 533.

| ID | Log | Draft | Original failure and intent | Integrated check |
| --- | ---: | ---: | --- | --- |
| H01 | 13 | 59 | No bridge call for the restricted adapter | [A22](../../../../packages/host/test/host-admission.test.ts#L22) retains the signer, relay, network, messaging, key and window denials. Guest dispatch and the draft audio service are gone. Environment domains and services must both be empty. |
| H02 | 14 | 90 | No destroy call for a worker missing endpoint lookup | [A54](../../../../packages/host/test/host-admission.test.ts#L54) tests blocked-worker fallback and permits interaction only for a separately pinned build. [C386](../../../../packages/host/test/channels.test.ts#L386) tests disposal on failed worker attachment. The old lookup and blanket fullscreen grant are retired. |
| H03 | 15 | 105 | One of two worker warnings missing | [A72](../../../../packages/host/test/host-admission.test.ts#L72) forces both workers to fail, requires both warnings, rejects a nonexistent mixer and completes real main-thread Work. |
| H04 | 16 | 119 | Timer masked unresponsive registration | [A112](../../../../packages/host/test/host-admission.test.ts#L112) checks silent introduction through 9 ms and expiry at 10 ms, abort, disposal and zero retained timers or registrations. |
| H05 | 17 | 119 | Timer masked an indefinitely pending lookup | [A120](../../../../packages/host/test/host-admission.test.ts#L120) substitutes a mount that never supplies an endpoint. Its 12 s request remains capped at 8 s. The separate lookup and its error wording are gone. |
| H06 | 18 | 147 | Timer masked hidden-sink allocation failure | [A141](../../../../packages/host/test/host-admission.test.ts#L141) rejects failure of the actual frame allocation before any handle or stream can escape. No hidden frame or extra port is allocated. |
| H07 | 19 | 155 | No sink for transfer fallback and buffered introduction | [C386](../../../../packages/host/test/channels.test.ts#L386) and [A72](../../../../packages/host/test/host-admission.test.ts#L72) cover worker refusal and fallback. [A151](../../../../packages/host/test/host-admission.test.ts#L151) ignores a window injection, then drains the private introduction and state exactly once. [R95](../../../../packages/host/test/host-recovery.test.ts#L95) checks the obsolete late-open case. |
| H08 | 20 | 172 | No sink for failed-open cleanup | [A250](../../../../packages/host/test/host-admission.test.ts#L250) forces a failed Open on the private port, checks zero pending timers and keeps the neighboring mounts alive. |
| H09 | 21 | 119 | Timer masked late open after timeout | [A127](../../../../packages/host/test/host-admission.test.ts#L127) expires at 40 ms and disposes a late binding before Open. [R95](../../../../packages/host/test/host-recovery.test.ts#L95) closes an already opened late route. No shared sink slot is needed. |
| H10 | 22 | 187 | No sink for late accepted replacement | [R95](../../../../packages/host/test/host-recovery.test.ts#L95) closes the previous route and the late opened channel after disposal, with no second callback or resurrection. |
| H11 | 23 | 187 | No sink for late rejected replacement | [R95](../../../../packages/host/test/host-recovery.test.ts#L95) ignores the refused notice and closes only the original route. |
| H12 | 24 | 205 | No sink for a reconnect racing close | [R95](../../../../packages/host/test/host-recovery.test.ts#L95) blocks sends during replacement and ignores late replies after close. [R125](../../../../packages/host/test/host-recovery.test.ts#L125) checks that a missing replacement closes once at 2,000 ms. |
| H13 | 25 | 221 | No sink for a revoked replacement | [R110](../../../../packages/host/test/host-recovery.test.ts#L110) and [R142](../../../../packages/host/test/host-recovery.test.ts#L142) surface the matching refusal or thrown error once, preserve the reason and reject stale identities. |
| H14 | 26 | 221 | No sink for a refusal without a reason | [R110](../../../../packages/host/test/host-recovery.test.ts#L110) and [R142](../../../../packages/host/test/host-recovery.test.ts#L142) require “device flow unavailable” on either worker or local failure. [A231](../../../../packages/host/test/host-admission.test.ts#L231) covers a reasonless initial refusal. |
| H15 | 27 | 237 | No sink for a non-Error rejection | [R142](../../../../packages/host/test/host-recovery.test.ts#L142) preserves a string failure and closes once. Recovery reopens a channel on the retained session, without a second endpoint lookup. |
| H16 | 28 | 237 | No sink for failed retirement | [R155](../../../../packages/host/test/host-recovery.test.ts#L155) proves a lost original session cannot be rebound or reopened. [R293](../../../../packages/host/test/host-recovery.test.ts#L293) isolates teardown errors and leaves another job intact. |
| H17 | 29 | 249 | No sink for throwing callbacks | [R167](../../../../packages/host/test/host-recovery.test.ts#L167) records all three callback errors, sorts abandoned times and restores the healthy route. Invalid timestamps are refused. Duplicate frame keys retire the ambiguous owner. |
| H18 | 30 | 282 | No sink for retry and direct mixing | [R197](../../../../packages/host/test/host-recovery.test.ts#L197) checks failed posting, invalid leases, conflicts, successful retry and one exact stereo mixer block under token 2. |
| H19 | 31 | 309 | No sink for a decode failure | [R222](../../../../packages/host/test/host-recovery.test.ts#L222) rejects two pending mounts, closes the active one, checks disposal and counts a subsequent worker error only once. |
| H20 | 32 | 322 | No sink for close from a recovery callback | [R239](../../../../packages/host/test/host-recovery.test.ts#L239) requires one disposal, no replacement Open and no late callbacks. |
| H21 | 33 | 334 | No sink for channel-local completion tracking | [R250](../../../../packages/host/test/host-recovery.test.ts#L250) closes one owner and blocks the survivor's chain until both ordinary replies at the same timestamp arrive. |
| H22 | 34 | 400 | No sink for the 32-job ceiling | [R317](../../../../packages/host/test/host-recovery.test.ts#L317) rejects job 33, keeps the cancelled key in conflict and releases exactly one slot. [R275](../../../../packages/host/test/host-recovery.test.ts#L275) also checks 255 ordinary requests plus one queued worker pull before moving input. |
| H23 | 35 | 427 | No sink for the 500 ms stage limit | [R342](../../../../packages/host/test/host-recovery.test.ts#L342) drops just the chain, keeps pongs live and verifies failure at 4,000 ms, one millisecond after the last healthy check. |
| H24 | 36 | 427 | No sink for the 3,000 ms stage limit | [R342](../../../../packages/host/test/host-recovery.test.ts#L342) repeats the boundary at 4,999 and 5,000 ms with pongs still active. |
| H25 | 37 | 444 | No sink for independent expiry of render keys | [R384](../../../../packages/host/test/host-recovery.test.ts#L384) checks cancelled-key reuse at 3 s and ordinary-key reuse at 5 s, including the immediately preceding millisecond. |
| H26 | 38 | 466 | No sink for stale notices or reasonless close | [R405](../../../../packages/host/test/host-recovery.test.ts#L405) ignores malformed and retired traffic. Two bare Close records produce one peer-close callback and a single disposal. |

## Studio lifecycle

Draft lines refer to [module-lifecycle.test.ts](https://github.com/sandwichfarm/wubl/blob/74a7b53caf2c19308d2ecaa205c1284daad195d3/apps/studio/test/module-lifecycle.test.ts). S links to the current Studio suite.

| ID | Log | Draft | Original failure | Integrated check |
| --- | ---: | ---: | --- | --- |
| S01 | 7 | 287 | The fixture called the missing private method `host.rememberChain` | [S288](../../../../apps/studio/test/module-lifecycle.test.ts#L288) checks the shared Rust boundaries for stage freshness, pruning and wall expiry. [R360](../../../../packages/host/test/host-recovery.test.ts#L360) exercises four confirmations, invalid stages, exact 250 ms freshness and stale notices after cancellation through `sendChain`. [R342](../../../../packages/host/test/host-recovery.test.ts#L342) exercises the 4, 5 and 8 s deadlines including the 6,000 ms stage option. |

## Three unhandled rejections

The registration assertions were created before advancing fake time, then awaited separately. The unexpected timer error immediately rejected each assertion. Node observed it as unhandled before the later await. The current [deadline check](../../../../packages/host/test/host-admission.test.ts#L95) subscribes to both the expected rejection and the clock advance with `Promise.all` before yielding. Wrong errors fail the test. Each test checks the live reservation one millisecond before expiry and cleanup at expiry.

| Error | Log | Original host-recovery line | Expected failure in the trial | Replacement |
| --- | ---: | ---: | --- | --- |
| U01 | 775 | 151 | Device did not start | H04 at [A112](../../../../packages/host/test/host-admission.test.ts#L112) |
| U02 | 797 | 165 | Endpoint lookup timed out | H05 at [A120](../../../../packages/host/test/host-admission.test.ts#L120) |
| U03 | 819 | 226 | Channel open timed out | H09 at [A127](../../../../packages/host/test/host-admission.test.ts#L127) |

## Defects found during migration

The draft's environment-grant test at line 136 now corresponds to the [prelaunch pin and selector checks](../../../../packages/host/test/flow-mount.test.ts#L67). A digest mismatch or an unknown selector must fail before any projection starts. The legacy shell grant is no longer an audio admission mechanism.

Three further regressions were reproduced in development. [Handle delivery](../../../../packages/host/src/device-handle.ts) now suppresses an old buffered ready if configuration changes before or during subscription ([A171](../../../../packages/host/test/host-admission.test.ts#L171)), stops draining to a replaced listener ([A193](../../../../packages/host/test/host-admission.test.ts#L193)), and checks the active configuration ([A210](../../../../packages/host/test/host-admission.test.ts#L210)). Audio in a plain worker message is discarded without spending a pending request ([R56](../../../../packages/host/test/host-recovery.test.ts#L56)). [Registration](../../../../packages/host/src/device-registration.ts) and [recovery](../../../../packages/host/src/sink-reconnect.ts) give refusals a usable fallback reason ([A231](../../../../packages/host/test/host-admission.test.ts#L231), [R110](../../../../packages/host/test/host-recovery.test.ts#L110), [R142](../../../../packages/host/test/host-recovery.test.ts#L142)). The separate [startup cleanup checks](../../../../packages/host/test/device-flows.test.ts#L239) preserve the primary failure if both startup and disposal throw. That extra failure was found after the trial.

## Focused reproduction

From the Wubl root with the vendored dependency and generated Rust bindings prepared, run

```sh
pnpm exec vitest run --project unit --maxWorkers=2 --includeTaskLocation \
  packages/host/test/channels.test.ts packages/host/test/host-admission.test.ts \
  packages/host/test/host-recovery.test.ts apps/studio/test/module-lifecycle.test.ts
```

The integration workspace passed **78/78** focused tests with no skipped cases or unhandled errors on December 28, 2026. The counts were 23 channel, 14 admission, 25 recovery and 16 Studio cases. The [test migration](https://github.com/sandwichfarm/wubl/commit/a3d1f477dd0cb9773f7f2fef2c3c5b67a7753ecf) exercises the [host changes](https://github.com/sandwichfarm/wubl/commit/e766c7f71d4f06296ba303b4ecd3835a5d970097) and the registration fixes that were still being integrated at both checkpoints.

| Checkpoint (UTC) | FLOW revision | Focused result | Integration evidence |
| --- | --- | ---: | --- |
| 12:21:28 | `df8321a640708613b3a978712c407490bb3fbe3e` | 78/78 | `logs/failures-focused-committed.json` |
| 12:25:33 | `09d139f5f88992b489c5cd81d57917817d850266` | 78/78 | `logs/failures-focused-pin.json` |

The replay in `notes/failures-map.tsv` matches all 44 failures and three rejection stacks to the latter report by source location and parameter. These are development checkpoints. Use the frozen verification report for the full suite, final dependency pin and product decision.
