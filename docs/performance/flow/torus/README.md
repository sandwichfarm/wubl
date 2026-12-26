# Torus startup and guarded iframe dispatch

**The W4 change removes an observed path to losing the first Torus iframe.** On W3, a queued delivery could exceed its one-second deadline during cold WebGL startup. Torus would stop and remount under the same device ID. W4 uses FLOW's existing guarded dispatch for the reviewed document. It avoids this queue while preserving isolation. The renderer can still stall.

**Both builds completed the same controls in full Chromium, Firefox, WebKit and the Chromium configuration requesting Metal.** The [full Chromium check](./scaled/README.md) verified scaled, trusted pointer input and observed no visible current event at the native send call. An earlier locator repeatedly timed out on the first shape. The [four detailed failures](./guard-compare/README.md) show an off-screen control position in the automation path. [Wubl #228](https://github.com/sandwichfarm/wubl/issues/228) tracks that failure. No completed pair showed a divergence in the checked edits or exposed a private event. These observations cannot establish cold-start reliability, uninterrupted audio or application speed.

[Clean ownership check](./w4-clean/README.md) · [Full Chromium geometry](./guard-compare/README.md) · [Scaled input and delivery](./scaled/README.md) · [Startup diagnosis and failures](./DIAGNOSIS.md) · [Replay and inputs](./REPLAY.md) · [Build identities](./builds.json) · [File hashes](./inventory.json)

## Scope of the correction

The [W3 host policy](https://github.com/sandwichfarm/wubl/blob/81748594207bc90dd94021ddac05911f2245bc6f/packages/host/src/build-devices.ts#L39-L54) made an exception for Torus. The [W4 host policy](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/packages/host/src/build-devices.ts#L39-L57) uses guarded dispatch for the reviewed set. The [source inventory](./builds.json) shows that the only production source change in the comparison is in `packages/host`. Other changes cover tests, coverage tools and documentation. Both builds use the [same FLOW revision](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/vendor/flow.json). All twenty instrumented interaction attempts reconstructed the same authored HTML from the inert bootstrap and bound it to SHA-256 `c0815948c4baf228f17911187b69a9ee91ee53eff2d5b2372cb51450155b0974`.

- [Host placement](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/packages/host/src/flow-placement.ts#L10-L27) checks the application pin and current registry together. A name or digest supplied by a project cannot grant this policy. Interactive Torus remains an iframe. Historical documents keep their compatibility path.
- [FLOW bootstrap](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/bootstrap.ts) installs [immutable undefined](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/event-guard.ts) before admitting authored code. It rejects a remaining accessor on the prototype chain. The [channel](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/channel.ts#L57-L106) can deliver during the receiving task without exposing the private current event. The [bounded deferred queue](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/private-dispatch.ts) remains available for documents requiring ordinary event behavior. Its deadline and failure handling are unchanged.
- The reviewed HTML contains two `window.event` reads in [React DOM 19.3.1](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/devices/torus/package.json#L10-L13). Without an existing event priority, undefined selects the default priority. An optional popstate optimization is skipped. Delegated handlers still receive explicit events. This leaves scheduling risk for direct listeners and motivates actual keyboard, pointer, host and graphics checks.
- [Registry regression](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/packages/host/test/build-devices.test.ts#L26-L48) checks policy generation and invalid inputs. The [live frame fixture](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/torus.mjs) waits for streaming on the original node and fails on disconnection or owner change. It also checks the sandbox, CSP and guarded event descriptor. Waiting for any replacement with the same ID could hide this failure.

## Clean first-frame observations

A [separate SwiftShader run](./w4-clean/README.md) used the ordinary Studio builds without page initialization scripts or coverage collection. W4 and W3 each kept one original frame through opening the card. Both devices reported streaming at four samples. Neither launch measured a failure rate or tested the shape button. The [complete distribution comparison](./w4-clean/equivalence.json) accounted for all 328 files per build.

## Paired Studio observations

Initial controls on 26 December 2026 UTC. Each row represents one W3 run followed by one W4 run, each in a fresh browser. Counts are cumulative native Result sends at card readiness and after the interaction sequence. They reflect different elapsed intervals and cannot be compared as rates. A dash means the final sample was never reached.

| Engine and launch | W3 deferred | W4 guarded | Outcome |
| --- | ---: | ---: | --- |
| [Chromium 159.0.8154.6, full browser](./paired/receipt-2026-12-26T10-50-45.260Z.json) | 0 → — | 0 → — | Both timed out on `add-sphere` after 16 s |
| [Firefox 159.0](./paired/receipt-2026-12-26T10-50-45.260Z.json) | 68 → 265 | 59 → 203 | Both completed |
| [WebKit 27.2](./paired/receipt-2026-12-26T10-50-45.260Z.json) | 49 → 141 | 26 → 88 | Both completed |
| [Chromium 159.0.8154.6, Metal requested](./paired/metal-receipt-2026-12-26T10-53-18.162Z.json) | 53 → 146 | 53 → 143 | Both completed |

The [initial launcher](./source/paired/paired.mjs.txt) returned failure. The [Metal launcher](./source/paired/torus-gpu.mjs.txt) returned success. The two [exit statuses](./paired/launches.json) remain separate.

### What the initial completed runs establish

The [interaction sequence](./source/paired/journey.mjs.txt) required a working view with bounds wider than 400 px, movement from card to window and a visible zoom response via the view state. Each completed run observed eight trusted clicks and two trusted keydowns. Sphere, triangle and box order, the bell voice, reduced volume, larger size and chord selection agreed. The grid changed from 12 to 13 and back to 12. Studio tuning reached the guest and undo restored the original tuning.

The [observer](./source/paired/observe.mjs.txt) sampled `window.event` during trusted input and native Result sends. Each completed W3 run observed ten ordinary events. Each completed W4 run observed zero visible events and a locked undefined descriptor before and after the edits. All six observed zero private message events or port targets. Each retained one observed Torus frame and window with the original owner still streaming, an opaque origin, `allow-scripts` sandbox, restricted connections, blocked capabilities and a frozen `window.flow`. No denied request or page exception appeared in any of the eight initial attempts.

The observer wraps `MessagePort.prototype.postMessage` and counts outgoing native sends when the wrapper is in place before bootstrap. In a [later full Chromium pair](./scaled/README.md#why-delivery-appeared-to-stop), both arms recorded installation after binding. It retains neither PCM nor ports. It changes method identity and adds work. These are sampled checks. They do not prove host acceptance, output at the sink, continuous liveness, frame-by-frame visual equivalence or adversarial isolation. The final output was muted. Playback was stopped for the interaction sequence.

### Cold full Chromium

Both initial Chromium runs reached the reviewed document, expected dispatch and working view bounds. The `window` step starts with `add-sphere` **before** the window transition. Both timed out there with a single observed owner and a streaming status in the failure snapshot. The first launcher kept only the first error line. There is no final delivery or privacy sample in either row. The original cause of that click timeout is unresolved by those two records.

The [full launch](https://github.com/sandwichfarm/wubl/blob/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571/tests/e2e/fixtures/static-probe.mjs#L6-L18) set `channel: 'chromium'`, muted audio, requested the mock keychain and disabled the autofill endpoint. It activated Studio with Shift after the audio context appeared. The [second launch](./source/paired/torus-gpu.mjs.txt) used Playwright's default headless selection, `--mute-audio --enable-gpu --use-angle=metal` and a [mouse click after navigation](./source/paired/journey-gpu.mjs.txt). It also retained additional diagnostics for future failures. The same browser version string does not isolate those differences. The paired launches did not query the active renderer. The separate [W3 renderer probes](./non-profile/gpu.ndjson) and [clean check](./w4-clean/README.md) identify renderers for their own processes only.

### Full Chromium follow-up

Both the [mouse-activated pair](./guard-compare/full-click-receipt-2026-12-26T11-29-44.080Z.json) and the [Shift-activated pair](./guard-compare/full-key-receipt-2026-12-26T11-30-20.260Z.json) timed out on the first guest pointer click. The [geometry](./guard-compare/README.md) shows that the reported host center omitted the iframe scale. The guest button was present and the host point lay below and to the right of the viewport. No trusted guest input or native Result was observed during those attempts. They give no evidence of event privacy during active work.

The original full Chromium errors lacked geometry. The four later failures narrow the diagnosis without changing the earlier outcomes. Keep [Wubl #228](https://github.com/sandwichfarm/wubl/issues/228) separate from the W3 dispatch timeout.

### Full Chromium with measured frame scale

The [four scaled pairs](./scaled/README.md) separate pointer routing from delivery observation. In the first pair one guest missed the click and the other moved between checks. After allowing the card to settle and verifying the hover, all six subsequent arms received eight trusted clicks and both arrow keys. The next two pairs timed out waiting for a prototype observer. The [third pair](./scaled/receipt-2026-12-26T11-55-34.796Z.json) recorded installation after FLOW had already bound the original method. The host received and Studio accepted 1,500 additional Torus blocks per arm during those 16-second waits.

In the [completed full Chromium pair](./scaled/site-receipt-2026-12-26T12-00-06.069Z.json), a conditional observation on the exact native send call saw no visible current event. The W3 UI exposed ten ordinary events. W4 kept the event descriptor locked and exposed none. Both arms retained the original frame and completed the same edits, undo and zoom. This check uses debugger instrumentation. Its counts carry no timing claim.
