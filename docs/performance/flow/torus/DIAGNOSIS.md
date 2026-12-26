# How the first Torus frame was lost

The [eight W3 probe files](./non-profile/observations.json) cover 22 launches of the archived Studio coverage bundle with V8 coverage collection disabled. Some add tracing or debugger logpoints. They describe a particular W3 failure mechanism. They do not measure its frequency or qualify W4. See the [paired comparison](./README.md) for the ordinary distributions.

## Frame identity across startup

The probe starts a fresh Chromium process, activates the starter project, stops playback if needed and adds Torus to the fifth track. It records frame attachments, navigations and detachments. A streaming second sample allows the card to open. Device status can recover between samples.

| [Extended observations](./non-profile/extended.ndjson) | First srcdoc | First blank navigation | First detach | Replacement attached | Status at both samples |
| --- | ---: | ---: | ---: | ---: | --- |
| No init script | 444 ms | 1,702 ms | 1,703 ms | 2,121 ms | streaming |
| Audio observer | 497 ms | 1,817 ms | 1,819 ms | 2,237 ms | streaming |

Times above are wall-clock offsets from the probe's page setup. Both runs reported the same Torus instance ID before and after the replacement. Neither needed a profiler or a debugger to fail.

The [renderer observations](./non-profile/gpu.ndjson) queried Chromium's GPU information after observing startup. With mute alone added to default headless settings, ANGLE reported SwiftShader and the frame detached at 1,719 ms. A separate SwiftShader run with explicit software permission kept its original frame. With the local macOS GPU flags, ANGLE reported Metal on an Apple M4 Max and both runs kept the first frame. This variation precludes a deterministic failure rule by renderer.

## Independent signals

The [renderer trace](./non-profile/timeline.ndjson) retained long events of at least 40 ms and delayed short timers. Offsets refer to its own mark before the add click.

| Event | Start | Duration |
| --- | ---: | ---: |
| Renderer main thread task | 244.2 ms | 1,075.1 ms |
| Animation callback inside that task | 245.5 ms | 98.1 ms |
| GLES2 ReadPixels | 345.7 ms | 973.4 ms |
| WaitForCmd inside ReadPixels | 345.7 ms | 973.3 ms |
| Concurrent GPU thread WebGL task | 372.4 ms | 946.5 ms |
| Zero-delay timer from installation to firing | 242.5 ms | 1,078.548 ms |

These intervals overlap. The timer fired at 1,321.1 ms as the renderer resumed. In the Metal trace the two qualifying zero-delay timers waited 51.322 and 63.148 ms. No readback reached its 40 ms reporting threshold. The trace alone cannot identify the timer's owner, an individual shader or the cost of the protocol.

[Separate non-pausing logpoints](./non-profile/repeat.ndjson) observed the FLOW dispatch branch and shutdown directly. Guest-clock ages below equal the current time minus the deadline plus 1,000 ms.

| Software-rendered run | Current | Deadline | Pending age | Entries | Shutdown |
| --- | ---: | ---: | ---: | ---: | --- |
| No init script | 1,293.7 ms | 1,205.1 ms | 1,088.6 ms | 1 | dispatch-timeout |
| Audio observer | 1,270.2 ms | 1,176.7 ms | 1,093.5 ms | 1 | dispatch-timeout |

The retry in the first case reached the expiry branch at 1,107.2 ms with one entry. The debugger adds work. These values come from separate runs from the renderer trace. They cannot be combined into a single measured block.

The [W3 binding](https://github.com/sandwichfarm/wubl/blob/81748594207bc90dd94021ddac05911f2245bc6f/packages/host/src/flow-mount.ts#L48-L65) selected deferred dispatch. [The deferred receiver](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/private-dispatch.ts#L52-L89) hands off to another task to let the private event unwind. Even a single pending item can expire before delivery. [Revocation](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/iframe-guard.ts#L79-L93) navigates the guest to a blank page. The host then sees a second load and [removes the frame](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/iframe.ts). This explains why the final warning reports an iframe reload. Using guarded delivery for this reviewed pin removes that handoff. The underlying [Torus view](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/devices/torus/src/instrument/view.ts#L1054-L1074) and its first draw remain.

## Every non-profile launch

A mode without a recorded detach only describes the observation interval. `starved` is an adverse status even if no detach was observed. The [per-mode index](./non-profile/observations.json) preserves the two sampled statuses, optional post-card status and detach offsets from the last available navigation snapshot.

| Raw output | Launches | Observed qualification limits |
| --- | ---: | --- |
| [First observations](./non-profile/first.ndjson) | 5 | 600 ms wait. Clean and clean-trace ended starved. Init, init-trace and no-op trace observed detachments. |
| [Extended](./non-profile/extended.ndjson) | 3 | Four-second wait. All three saw detachments, including the no-init case and the event observer. |
| [Renderer identity](./non-profile/gpu.ndjson) | 4 | Four-second wait. Only clean-default saw a detach. Both clean-default and clean-software reported SwiftShader. |
| [Timeline](./non-profile/timeline.ndjson) | 2 | 2,300 ms wait plus tracing work. Software detached. Metal kept its frame. |
| [Debugger exploration](./non-profile/diag.ndjson) | 2 | Logpoints missed the large Torus script. Software saw two detachments and ended starved. |
| [Script selection](./non-profile/reasons.ndjson) | 1 | Still missed the target logpoint. Software saw one detach. |
| [Offset calibration](./non-profile/timed.ndjson) | 2 | Resolved the script offsets. Neither case saw a detach. |
| [Expiry observations](./non-profile/repeat.ndjson) | 3 | 2,400 ms wait. Both software cases recorded expiry and a detach. The no-init case ended starved. Metal retained its frame. |

## Earlier instrumented attempts

These are separate from the 22 W3 probes, eight initial paired cases, [two clean ownership checks](./w4-clean/README.md) and [four full Chromium retries](./guard-compare/README.md). [Runner summaries](./profile/observations.json) preserve the harness revisions, file hashes, exit codes, asset identities and per-journey results. The linked Torus logs preserve the diagnostic output with temporary filesystem roots removed. Times are UTC on 26 December 2026.

| Start and Torus log | Outcome |
| --- | --- |
| [10:41:50](./profile/2026-12-26T10-41-50.695Z.txt) | The Torus journey failed to find an attached child. The other journeys in the group passed. |
| [10:43:04](./profile/2026-12-26T10-43-04.573Z.txt) | Frame lookup failed again. The selected node was disconnected. |
| [10:43:24](./profile/2026-12-26T10-43-24.763Z.txt) | Removal and reload warning. The fixture saw stopped instead of streaming. |
| [10:44:32](./profile/2026-12-26T10-44-32.929Z.txt) | Lifecycle diagnostic recorded detachments and deliberately ended with an error. |
| [10:45:06](./profile/2026-12-26T10-45-06.009Z.txt) | An instrumented port observer encountered null during an `op` read. This deliberately terminated diagnostic is unsuitable for attribution. |
| [10:45:18](./profile/2026-12-26T10-45-18.391Z.txt) | Revised observer recorded reload and detach before the deliberate diagnostic exit. |
| [10:46:52](./profile/2026-12-26T10-46-52.778Z.txt) | Experimental guarded bundle retained the current frame. The immediate assertion saw starved. The separate controls journey passed. |
| [10:48:12](./profile/2026-12-26T10-48-12.136Z.txt) | Same experimental bundle, revised fixture waiting on the same live owner. Both journeys passed, including edits, reload, sequence, stereo bounce and live recording checks. |

The last two launches used a guarded experiment based on W3. Neither used the released W3 or final W4 distribution. Their fixture change allows recovery on the same owner. It does not erase the earlier starvation or establish uninterrupted playback. The [W4 fixture](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/torus.mjs#L4-L33) retains the ownership requirement. No run here can stand in for the matched application benchmark.
