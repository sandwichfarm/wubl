# Compatibility and regression findings

We compared the [original](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with successive builds of the port. The [local checks](checks.md) cover the resulting build at [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885). The last group of findings lists behavior the comparison reproduced on the original and the port.

## Audio and files

| Finding | Disposition |
| --- | --- |
| Removing the last Torus shape just before recalling Bass could restore Glass. The release and an early build of the port reproduced the race. | [Keep the recalled voice](https://github.com/sandwichfarm/wubl/commit/582afdf). All eight delayed and competing automation cases passed across both hosts and both build modes. An edit identical to the last pending value is indistinguishable from its echo. An explicit restore wins. |
| Opening the sign-in menu for the first time while disconnected failed in all three engines on the release and the earlier port. | The [menu at idle](startup.md#opening-sign-in-after-the-site-goes-offline) now opens offline in all three. That change alone saved an estimated 39,183 compressed bytes. With [the packed registry](registry.md), the port’s [first signed-out visit](startup.md#release-and-port-comparison) saved an estimated 212,418 compressed bytes over the release. |
| A fast frozen track could hide the backlog of a slower iframe. With seven frozen tracks the original port attempted pull 257 against 256 credits. | [Rust counts incomplete time positions](https://github.com/sandwichfarm/wubl/commit/9e54a38) and yields before exhausting the slow processor's credits. [Regression](../../../packages/engine/test/export-offline.test.ts) |
| The live timeout applied to exports waiting for the user and to Workbench's longer probe. | [The caller controls those deadlines and cancels outstanding requests](https://github.com/sandwichfarm/wubl/commit/c98f35c). [Real sandbox](../../../tests/e2e/export-failure.mjs) delivered held samples after six seconds and produced an identical WAV on replay. Live still expires its own requests. |
| A reversed range in the Live disk-label filter prevented the reference image from mounting `WUBLDATA`. | [Corrected the label filter](https://github.com/sandwichfarm/wubl/commit/2e701a4) and verified reuse of the same IndexedDB log on two offline boots. |
| A standalone delay with nonpositive length could return NaNs. Malformed capture requests and out-of-window writes can arrive after a reset. | The delay stays finite, production delay bypass is unchanged and invalid packets are rejected. [Kernel comparison details](../rust-kernels.md#known-differences) |
| Replaying an older gain value during a Torus edit could change a new preset from 2.5 to 2 dB on both builds. | [The instrument](https://github.com/sandwichfarm/wubl/commit/aac747fe953fa6c072eb117c46186dd0d06b7a75) now consumes every parameter notification in order, even when several come before a redraw. The new [control tests](../../../devices/torus/test/device.test.ts) cover skipped replies, returning to an earlier value, host edits and restore. |

## FLOW, Workbench and legacy guests

| Finding | Disposition |
| --- | --- |
| A full guest queue could report overload after a grant was revoked and silently lose a new opening. Port teardown could also replace the reason the host sent. | [The guest pin](https://github.com/napplet/web/pull/391) kept 256/256 reasons in four stress cases. The [standalone shim](https://github.com/sandwichfarm/wubl/commit/947d8ad) passed 17 checks with all statements and branches covered. [Three browsers](https://github.com/sandwichfarm/wubl/commit/df80706) retained the correct reason in 18/18 opaque frames with a reply outstanding. |
| The first guest adapter discarded deferred replies and hid a duplicate. Both affected hand-written modules. | [Reproduced and fixed both](https://github.com/sandwichfarm/wubl/commit/c826b89) in a real sandbox. The [browser checks](../../../tests/coverage/studio/flow.mjs) compare every sample before and after a reset, and require a duplicate to fail Studio's probe. |
| A cancelled legacy render could satisfy a faster retry at the same clock. | The [adapter](../../../packages/sdk/src/legacy.ts) waits for the old answer before dispatching that repeat. [Both preludes](../../../tests/e2e/fixtures/standalone-host.mjs) returned the right samples in all three engines. If the first answer never arrives, the repeat needs cancellation, expiry or restart. Direct FLOW uses IDs. |
| Workbench could accept a previous scenario’s late block or lose a new block to an old waiter. | [Reset](https://github.com/sandwichfarm/wubl/commit/403568af8c19e032aec362ea683ca7afa4cf82f6) interrupts pending waits, frees their timers and discards blocks in transit before ready. [Regression tests](../../../apps/studio/test/studio-addresses.test.ts) reproduce both races and verify out-of-order replies in a live batch. |
| A rejected pull could leave a stage running or masquerade as an edit. Losing a worker control channel could leave the mixer responsive and new modules unable to start. | [Stop just the rejecting processor](https://github.com/sandwichfarm/wubl/commit/9e6bc1a). [Notify the owner explicitly on control loss](https://github.com/sandwichfarm/wubl/commit/18444d2). Chromium, Firefox and WebKit retired stale sessions in all six fault cases. |

## Access and approvals

| Finding | Disposition |
| --- | --- |
| The reference permits edits through a different slot with the same locked clip ID | All aliases now honor the same [lock](https://github.com/sandwichfarm/wubl/commit/d72a6d0). |
| The reference filters a teammate's advertised tools but permits direct dispatch of an unlisted tool | [Dispatch and queued edits](https://github.com/sandwichfarm/wubl/commit/186102f) honor the current role, including after a permission change. |
| A 'One by one' publishing session could sign the first event before the individual prompt | [Each approval](https://github.com/sandwichfarm/wubl/commit/67e3256) is tied to the signing attempt. Tests cover two concurrent jobs with the same event, refusal, cancellation, resending and restored sessions. |
| An estimate could carry reference audio to a provider without audio-sharing permission | [Checks before a quote or submission](https://github.com/sandwichfarm/wubl/commit/0ceb6e3) cover draft estimates, revocation during pricing and approvals, retries and restored jobs. A non-loopback HTTP address needs remote permission even if the server advertises local execution. Local providers refuse redirects. |

## Test corrections

| Finding | Disposition |
| --- | --- |
| The reset check mistook a dismissed warning for an open vault. Adding 60 ms to the mock save exposed it on 6/6 runs across the original and the port. | [Wait for a new vault](https://github.com/sandwichfarm/wubl/commit/227c8ec) before checking the saved connection and missing key. Both builds passed all six delayed runs. The product is unchanged. |
| A sampling test [expected a dark pixel](https://github.com/sandwichfarm/wubl/commit/90687b1) under the first playhead. That pixel belonged to the orange trim handle in 3/8 observations. | The test now compares all four restored channels and requires forward movement. Three ordinary and three instrumented reruns passed. Only the test changed. |
| On both builds the drum meter can be below the sound threshold between hits. The same tick measured 0.0064102 despite a 0.323 peak. | [The test measures one bar](https://github.com/sandwichfarm/wubl/commit/0b6f7ec) with the original silence and sound thresholds. Both stuck-playing and stuck-muted controls failed as expected. |
| A test released Torus controls after a fixed wait, sometimes muting a voice or changing instruments. | [The gesture check](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479) holds the pointer until the volume slider opens. Both delayed shortcuts and the full exercise passed with the hold timer extended to 650 ms. |

## Known behavior on both builds

| Finding | Disposition |
| --- | --- |
| Workbench can display a stale draft after undo. A completed commission can keep an approval card visible. | Reproduced on the original and the port. The active source and recorded approval are correct. Reopening the panel refreshes the display. |
| Existing sample retention can keep an unreferenced candidate past its expiry. Budget cleanup can report zero freed bytes after removing it. | Reproduced using a synthetic 38,400-byte candidate. The port leaves current deletion behavior intact. |
| Replacing an audio clip while the agent is trimming its sample can apply the old trim to the replacement. | Reproduced with the original and the port's editing code. A 24,000-frame replacement starting at frame 123 took the earlier region's 24,480 frames at 11,904. This pre-existing race remains open. |

## Torus preset and pointer timing

At [403568a](https://github.com/sandwichfarm/wubl/commit/403568af8c19e032aec362ea683ca7afa4cf82f6) all 67 ordinary journeys passed. Two of 57 journeys with coverage instrumentation failed. One observed a 2 dB midrange setting after a 2.5 dB edit. The other timed out waiting for a volume slider.

### Scheduled edits

We opened the shipped Studio in Chromium. A local probe intercepted only the selected instrument’s `midGain` calls to `scheduler.param`. It changed the guest EQ to 2 dB and then 2.5 dB, preserving each outgoing value while holding the scheduled updates. At that point the guest, track and serialized setup all read 2.5 dB. We then passed the earlier value to the original scheduler, saved a custom preset through the UI and released the last value. We waited six animation frames before each reading. [Recorded values](runs/torus-replies.jsonl.gz) include every control and the final −1 dB host edit.

| Build and case | Guest after first reply | Preset after last reply | Final host edit shown |
| --- | ---: | ---: | ---: |
| 7023da4 | 2 | 2 | −1 |
| 403568a | 2 | 2 | −1 |
| d9908f7 | 2.5 | 2.5 | −1 |
| d9908f7 with five additional writes between the first and last values | 2.5 | 2.5 | −1 |
| d9908f7 with only the latest value returned | 2.5 | No save | −1 |
| d9908f7 with a different value supplied by the host | −3 | No save | −1 |

On the original and the earlier port, the slider returned to 2.5 dB after the last reply, while the saved preset stayed at 2 dB. The [control binding](../../../devices/torus/src/session.ts) keeps up to 256 outstanding values per parameter. A host edit equal to an outstanding value and a reply with that value are indistinguishable on this wire. Older discarded values can also arrive as host edits. The [Studio journey](../../../tests/e2e/torus.mjs) now waits for the destination scene and its EQ to settle before it attempts a recall.

### Long presses

We delayed the 320 ms hold timer in the test iframe to 650 ms. One original press ended at 401 ms and muted Kalimba. The other ended at 421 ms and selected a different voice. The new [gesture checks](../../../tests/coverage/web-torus-gestures.mjs) held the pointer until the slider opened under both timings. The full Torus exercise passed with both delays in place. The failed coverage run had no pointer trace, so the exact timing of that run remains unknown.
