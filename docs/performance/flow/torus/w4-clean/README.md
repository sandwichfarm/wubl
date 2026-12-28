# First-frame ownership on ordinary Studio builds

**Both builds retained their original frame in this check.** The [clean receipt](./receipt-2026-12-26T11-29-29.945Z.json) records one fresh Chromium 159.0.8154.6 process per build on 26 December 2026 at 11:29:29 UTC. W4 ran first. The [launcher](./launcher.txt) recorded two completions and [exited successfully](./launcher.status.txt).

| Build | Dispatch | Frame history | Listed and live status at four samples | Event descriptor |
| --- | --- | --- | --- | --- |
| [W4](https://github.com/sandwichfarm/wubl/tree/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571) | Guarded | One attachment, one navigation to `about:srcdoc` | Streaming at all four | Locked undefined |
| [W3](https://github.com/sandwichfarm/wubl/tree/81748594207bc90dd94021ddac05911f2245bc6f) | Deferred | One attachment, one navigation to `about:srcdoc` | Streaming at all four | Guard absent |

The [launch script](../source/w4-clean/run.mjs.txt) used Playwright's default headless Chromium selection with `--mute-audio --enable-unsafe-swiftshader`. The latter was used only for this local software-rendering diagnostic. It installed no page initialization script or coverage hook. The static server served the local application with service workers blocked, a rejecting proxy, request allowlist and WebSocket denial. The probe activated Studio with a mouse click and stopped playback if needed. The GPU query ran after the startup journey. Both renderer strings named SwiftShader. The browser reported `webgl: unavailable_software`. This browser-level field does not identify a particular canvas context.

The [owner check](../source/w4-clean/owner.mjs.txt) started listening before adding Torus. It admitted only one new child and one navigation, then checked the same live frame against Studio's DOM owner and pin. The first status sample followed the device reaching streaming or stopped. The second followed a four-second wait. The third followed opening the card and waiting 450 ms. The final check included document identity, the expected dispatch, opaque origin, sandbox, blocked browser APIs, CSP, a frozen `window.flow` and a ready view wider than 400 px. Neither attempt produced a reload warning, page error or denied request.

The [saved-event test](../source/w4-clean/owner.test.mjs.txt) replayed seven earlier W3 histories. All seven had the same ID and streaming status at both ends. The check rejected all four replacements and accepted three preserved frames. A further case rejected missing or invalid event sequences. The [eight passing test cases](./owner.test.txt) are separate from the two browser observations.

The [W3 failure](../DIAGNOSIS.md) was intermittent. This one clean W3 case did not reproduce it. The check does not estimate replacement frequency, rule out transient starvation or establish continuous sink delivery. It stopped before editing shapes. The [full Chromium interaction failures](../guard-compare/README.md) remain open under [Wubl #228](https://github.com/sandwichfarm/wubl/issues/228).

## Distribution identity

The [byte comparison](./equivalence.json) covers both 328-file Studio distributions. Of those files, 277 kept identical paths and bytes. The other 51 included 50 renamed files, 203 references to renamed files and one dispatch change at the reviewed Torus digest. The [comparison program](../source/w4-clean/equivalence.py.txt) used filename patterns to discover possible pairs and required exact equality after replacing only the identified references and the single digest-specific dispatch. The HTML digest was unchanged.

[Replay](../REPLAY.md#replay-the-first-frame-check) · [Build records](../builds.json) · [Interaction results](../README.md)
