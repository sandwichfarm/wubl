# Full Chromium and the first shape control

[Wubl #228](https://github.com/sandwichfarm/wubl/issues/228) tracks this interaction. **All four follow-up cases failed.** Full headless Chromium 159.0.8154.6 timed out before delivering the first `add-sphere` click. The application reported one streaming Torus in every failure snapshot. The frame was present. This failure is distinct from the [W3 startup replacement](../DIAGNOSIS.md).

| UTC · 26 December 2026 | Studio activation | W3 deferred | W4 guarded |
| --- | --- | --- | --- |
| [11:29:44](./full-click-receipt-2026-12-26T11-29-44.080Z.json) | [Click at (700, 450)](../source/paired/journey-gpu.mjs.txt) after navigation | 16 s timeout | 16 s timeout |
| [11:30:20](./full-key-receipt-2026-12-26T11-30-20.260Z.json) | [Shift](../source/paired/journey.mjs.txt) after the audio context appeared | 16 s timeout | 16 s timeout |

Each [pointer](../source/guard-compare/full-click.mjs.txt) or [key](../source/guard-compare/full-key.mjs.txt) launcher ran W3 then W4 with a fresh process for each. The same full browser channel, 1440 × 900 viewport, muted audio, mock keychain and disabled autofill endpoint were used. Both journeys attempted a regular pointer click on the sphere button. The key case varied how Studio was activated. Neither case tested keyboard activation of the sphere button.

The [launch record](./launcher.txt) shows both exit codes as 1. Its [outer command](./launcher.status.txt) returned 0 after recording those two failures. Both receipts have `qualified: false`. Each preserves the call log, stack and post-timeout observations. These failures supplement the two earlier [abbreviated errors](../paired/receipt-2026-12-26T10-50-45.260Z.json). No geometry was captured for that initial pair.

## Where the click was aimed

All four reports agree on the following CSS pixel measurements. Playwright resolved a visible, enabled, stable button, tried to scroll and repeatedly reported that the element was outside the viewport. The [diagnostic](../source/paired/diagnose.mjs.txt) ran only after the timeout. The probe did not force a click or bypass another target.

| Observation | Value | Receipt field under `cases[].diagnostic` |
| --- | --- | --- |
| Host viewport | 1440 × 900 | `frame.viewport` |
| Iframe origin and displayed size | (470.219, 635), 371.541 × 233 | `frame.box` |
| Iframe transform | Scale 0.314865 on both axes | `frame.node.transform` |
| Guest viewport | 1180 × 740 | `controls.add-sphere.guest.viewport` |
| Guest center and top hit | (994.594, 706.180), `BUTTON` with test ID `add-sphere` | `controls.add-sphere.guest.point` and `.hit[0]` |
| Playwright button box | (1432.016, 1320.781), 65.594 × 40.797 | `controls.add-sphere.box` |
| Host center and hit list | (1464.813, 1341.180), empty | `controls.add-sphere.host.point` and `.hit` |

The reported host center equals the iframe origin plus the **unscaled** guest center. Applying the measured scale predicts a point near **(783.38, 857.35)** inside the displayed iframe. This is a calculation. These probes never tested that point. The observations implicate coordinate conversion in this automation path. They leave ordinary user interaction and attribution to a specific browser or automation component unresolved.

Each guest was ready with zero shapes, zero trusted guest clicks, zero guest keydowns and zero observed native Result sends. The guest event descriptor was locked only on W4. The zero exposure counters had no sampled input or Result events on which to test leakage. The host was muted, playback stopped and no page exception or denied request was recorded. No window transition, later edit, zoom, undo or paired-state comparison completed.

[Replay](../REPLAY.md#replay-the-full-chromium-diagnostics) · [Initial interaction pairs](../README.md#paired-studio-observations) · [Separate first-frame check](../w4-clean/README.md)
