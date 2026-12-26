# W8 Torus fullscreen

**Passed in headless Chromium.** Studio expanded the original visible Torus frame twice, denied a request after focus moved away, and exited fullscreen when the instrument was removed. The guest had no fullscreen permission. The [complete browser receipt](raw/receipt-2026-12-26T22-21-53.008Z.json) records one inserted frame, one window, one attachment, zero subsequent frame navigations and one removal.

| Step | Browser observation | Receipt location |
| --- | --- | --- |
| Start | Original streaming frame at (131, 87), 1180 × 740 pixels. The child reported fullscreen disabled. | `snapshots[0]` |
| Blur | A trusted host click moved focus away while activation remained fresh. The original, visible request triggered zero native calls and zero fullscreen changes. | `final.requests[0]`, `final.blur`, `snapshots[1]` |
| Enter | A fresh trusted click expanded the original frame to the 1440 × 900 viewport. The child displayed “Exit fullscreen” and owned no fullscreen element. | `snapshots[2]` |
| Exit | The next trusted click restored the original position and dimensions. | `snapshots[3]` |
| Re-enter | The fourth trusted guest click restored the full viewport on that same owner. | `snapshots[4]` |
| Remove | Studio aborted the controller and called native exit while the original frame was still connected. The frame detached, the registration cleared and the host reported no fullscreen element. | `final.closing`, `final.closedState`, `final.native[3]`, `final.state` |

All four guest clicks passed host and guest hit tests before and after hover. All four browser fullscreen changes were trusted. Studio made two native entry calls and two exits, including the exit during removal. The receipt contains zero page errors and zero denied requests.

The run started on 26 December 2026 at 22:21:53 UTC on macOS arm64 with Chromium 159.0.8154.6, Playwright 1.65.1 and Node v26.14.0. This browser check covers one guarded built-in. Firefox, WebKit and native desktop fullscreen remain outside its scope. It contributes no performance result.

## What the probe checks

The [Studio policy](../../../../../apps/studio/src/audio/flow-fullscreen.ts) runs in the embedding document. The Studio build at `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4` must match [the W8 Studio digest](../../desktop/w8/README.md) across all 328 files. The probe recovers the authored Torus document from the guarded frame and checks its SHA-256 against `c0815948c4baf228f17911187b69a9ee91ee53eff2d5b2372cb51450155b0974`.

- The observer starts before the instrument is inserted. It tracks the original DOM node, window, Studio handle, attached controller and frame navigation. Studio must report that exact owner as streaming throughout the visible checks.
- Each fullscreen action uses a Playwright mouse click. Both documents must resolve the intended target at the displayed coordinates, including the frame scale. The recipient records browser trust, transient activation and focus. The child must keep its opaque `allow-scripts` sandbox with fullscreen unavailable.
- The blur case delays one genuine request at the Studio policy boundary. A trusted click on a temporary host button moves focus. The original handler then receives that same request, with activation still fresh and the frame visible. Neither a native call nor a fullscreen change is allowed. The test deliberately controls this order and makes no claim about how often it occurs naturally.
- The next three requests run immediately. Each must produce a matching trusted fullscreen event, the expected browser-owned element, the guest's button state and a visible viewport-sized frame on entry. Studio explicitly removes the instrument while the last grant is active. The original controller must abort, release its registration and issue native exit before the frame disappears.
- Instrumentation records calls to the standard browser methods and forwards their original receivers and arguments. Readiness and removal use Studio's existing store. The probe does not simulate browser API results, generate user activation flags or inspect private FLOW ports.

## Replay

From the checkout containing this document, set `W8_ROOT` to a separate prepared W8 checkout with the matched distribution at `apps/studio/dist`, installed workspace dependencies and Playwright's full Chromium channel. Use the Node and Playwright versions in the receipt. Replay checks [the archive](SHA256SUMS), [the extracted scripts](SOURCE_SHA256SUMS), the revision, the four W8 fixtures and both the complete distribution and its HTML, JavaScript, CSS and WASM subset.

~~~sh
(
set -eu
evidence="$PWD/docs/performance/flow/verification/fullscreen"
: "${W8_ROOT:?Set W8_ROOT to the prepared W8 checkout}"
probe="$(mktemp -d)"
(cd "$evidence" && shasum -a 256 -c SHA256SUMS)
for source in "$evidence"/sources/*.mjs.gz
do
  name="$(basename "$source" .gz)"
  gzip -dc "$source" > "$probe/$name"
done
(cd "$probe" && shasum -a 256 -c "$evidence/SOURCE_SHA256SUMS")
cd "$W8_ROOT"
node "$probe/run.mjs"
)
~~~

The launcher writes a fresh timestamped receipt beside the extracted sources and returns nonzero on failure. It uses a fresh headless context, silent final gain and the Chromium mute flag. A loopback server and a rejecting proxy isolate the stock distribution. The only navigation override serves the same index bytes for the starter query. Preserve failed receipts separately.
