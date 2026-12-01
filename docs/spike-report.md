# wubl audio spike: device napplets rendering ahead and streaming PCM over NAP-INC channels

Date: 2026-12-01. Throwaway feasibility spike. Code lives next to this file and is not committed.

## TL;DR

- **The approved model works on raw kehto routing.** N=8 devices are sandboxed srcdoc napplets under the zero-network CSP. Each renders ahead and streams stereo Float32 blocks over `inc.channel.emit`, and the shell mixes them in its AudioWorklet. **0 underruns in every no-jank cell** (B 256 to 2048, H 20 to 100 ms, N 1 to 16). Shell main thread stays at **2 to 7 %** at N=8 (9.7 % at N=16, B=128, 6000 msg/s). Sample accuracy is **exact (141/141 impulses)**.
- **Float32Array survives the kehto route intact** as a structured clone: it arrives as a `Float32Array`, bit-exact, and is the cheapest encoding on raw kehto. kehto never JSON-ifies payloads.
- **Render-ahead H is set by main-thread stalls, not by throughput.** Short jank (16 ms every 100 ms) gave 0 underruns at H = 20 ms, but with only 0.7 ms minimum slack, so H = 40 ms is the safe value. A 100 ms stall every 2 s underruns every device at H ≤ 60 ms and still occasionally at H = 100 ms. **H = 150 ms gave 0 underruns** in both the port and SAB transports. The threshold lies between 100 and 150 ms and was not bisected; about 7 stalls per cell.
- **All device frames share one renderer process, separate from the shell** (Chromium headed and new headless). A shell stall does not stall device rendering, but it stalls *delivery*, because routing runs on the shell main thread. **A stall in one device stalls every device.**
- **kernl's guard, as shipped, is incompatible with audio streaming.** At B=512, `strict` quarantines all 8 devices in **3.3 s** and `relaxed` in **8.6 s**. Before that, the runtime budget silently drops 40 to 85 % of blocks. Only `relaxed` with B=2048 (23 msg/s, about 10 % headroom) gets through. Under `strict` a device must stay at or below 3 msg/s **including its non-audio messages**, which takes 16 blocks of 2048 frames (683 ms of audio) per message, so H ≳ 750 ms (100 s run: 8 blocks per message still drops 17 %). There is **no public API for custom limits**: `guard: { profile }` accepts only the three built-in profiles. This is an upstream gap.
- **The kernl npm stack (`@kernlize/core` 0.31.0) pins pre-endpoint-id kehto (runtime 0.30.1).** INC `sender`/`target` are manifest d-tags there, so **two instances of the same device applet cannot be told apart, and a channel to one cannot be opened.** That rules out "8 instances of the same synth" on kernl today.

Recommended defaults on raw kehto: **B = 512** (or 1024), **H = 150 ms** for playback (60 ms if the shell can guarantee no main-thread tasks over ~40 ms), **Float32Array payload** (switch to base64-Int16 only if the guard's JSON size probe stays on the path), **SharedArrayBuffer ring** if COOP/COEP is acceptable for the shell, otherwise **port.postMessage with transfer**. The two transports performed identically here. **On today's kernl these defaults do not survive any profile.** Only `relaxed` with B = 2048 passes, or `strict` with ≥ 16 × 2048-frame blocks per message (H ≳ 750 ms), until the guard gains a stream budget (gaps 2 and 3).

## Setup actually used

| Item | Value |
|---|---|
| Host | Vite 8.4 dev server, `index.html` + `src/main.js` (raw kehto run); `kernl.html` + `src/kernl-main.js` (kernl guard run) |
| kehto (raw run) | npm `@kehto/shell` 0.36.0, `@kehto/runtime` 0.31.1 (same versions as local source at kehto `2c1e800a`) |
| kernl (guard run) | npm `@kernlize/core` 0.31.0 → `@kernlize/kernel` 0.8.0, `@kernlize/guard` 0.4.0. **kernel pulls its own `@kehto/shell` 0.35.0 + `@kehto/runtime` 0.30.1** (two kehto copies are installed; `originRegistry` is per copy). The local kernl source (`8feeaba`, core 0.29.1, guard 0.3.1) is older than npm; the guard limits are identical in both. |
| Napplet bootstrap | kehto's injected namespace prelude (`prepareNappletSrcdoc`), which provides `window.napplet.inc.channel.*`. `@napplet/shim`/`sdk` were not needed. |
| Device CSP (verified in the srcdoc) | `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; ... connect-src 'none'; worker-src 'none'; child-src 'none'; frame-src 'none'; ...`. This is kehto's default and identical to kernl's `createAppletCsp` (guard `src/csp.ts:12-27`). Host page: `frame-src 'none'` meta. |
| Device | `src/device.html`. Main-thread JS, a `setTimeout(2)` pump, a naive saw voice plus sample-exact note starts, stereo interleaved Float32 blocks of B frames at 48 kHz. Self-clocked from shell clock ticks (`inc.channel.broadcast` every 20 ms), renders up to `now + H`. |
| Shell mixer | `src/worklet.js`. One ring per device, addressed by **absolute sample position** (`frame % 65536`), so a late block leaves a hole and never shifts audio. Underrun = a 128-frame quantum during which a device's contiguous frontier is behind `currentFrame + 128`. Transport: SAB (`?coi=1`, COOP/COEP) or `port.postMessage` with the Float32 buffer transferred. |
| Browser | Playwright 1.65.1 Chromium (build 1255), `--autoplay-policy=no-user-gesture-required`. The N=8 grid, encoding and impulse runs were **headed**; all later runs (kernl guard, N sweep, latency probe, SAB comparison) are **new headless** (`channel: 'chromium'`, `--headless=new`) after the user asked for headless only. A spot check shows the two modes behave the same (see Process model). Firefox: **not measured** (Playwright 1.65 wants firefox-1572 and only 1511/1555 are installed; a download was not "cheap"). |
| Machine | macOS 15 (Darwin 24.6), Apple Silicon. Another project's headless Playwright tests were sometimes running at the same time, so the absolute CPU % figures are noisy. |

### The seam: the shell as an INC endpoint

kehto INC endpoints are napplet windows only. `createIncEndpoints` binds ids to a `SessionEntry` (`packages/runtime/src/inc-endpoints.ts:59-110`), and the bridge has no host-endpoint API. I used a **loopback NIP-5D session**:

1. Register an inert `about:blank` iframe's `contentWindow` in `originRegistry`, with a shell identity and environment.
2. Create a `MessageChannel` and call `bridge.handleMessage(new MessageEvent('message', { data: { type: 'napplet.hello' }, source: inert.contentWindow, ports: [port2] }))`. This is exactly what the injected prelude does inside a frame (`napplet-namespace.ts:175-178`).
3. The shell speaks NAP-INC on `port1`. It opens one channel per device with `inc.channel.open { target: bridge.runtime.getIncEndpointId(deviceWindowId) }`, which is the documented "endpoint identifier the host selected" path (`inc-handler.ts:139-150`, `runtime.ts:128-140` getIncEndpointId).

Every block therefore takes the real route: device port → `filterNappletMessage` → `runtime.handleMessage` → `handleChannelEmit` → `sendToNapplet(sink)` → sink port. It is two structured clones plus one hop to the worklet. No raw postMessage shortcut is used.

The cleanest *legitimate* seam would be a first-class host endpoint, for example `runtime.registerHostEndpoint(id, deliver)`. That would skip the second clone and the fake Window (an upstream gap, below). The alternative, a "mixer" napplet plus `onNappletMessage`/`traffic$` tapping, is observability being abused as a data path. I used it only for the kernl guard run, where kernl's firewall will not admit a loopback session (`permissions.isSourceActive`, `runtime.ts:257`).

## 1. Payload encoding through kehto

All four encodings arrive intact (the check samples every 97th value against a deterministic pattern; Int16 is within 1/16000). kehto passes `payload` through by reference (`inc-handler.ts:280-298`) and posts with a plain `port.postMessage(message)` (`origin-registry.ts:178-182`). That is a **structured clone, not JSON and not transfer**, so a Float32Array arrives as a Float32Array. The cost is two copies per block (device→shell, shell→sink), because neither the prelude's `fire()` (`napplet-namespace.ts:251-253`) nor `postToNapplet` takes a transfer list.

"Shell throughput" is the shell-side arrival span of 1000 back-to-back blocks divided by 1000. It is the per-block cost on the shell main thread for the router plus receiver, and it includes the hop to the sink. "kernl JSON size est." is `estimateEnvelopeSize` (a `JSON.stringify`), which kernl's guard runs on **every** envelope (`kernel/src/guard/pipeline.ts:100-108`; published `@kernlize/kernel` dist `index.js`, `toEnvelope`). It is emulated in `filterNappletMessage` for this table.

**Encoding** (1000 blocks back-to-back, stereo, one device to shell sink via kehto)

| enc | B | arrives as | intact | sender encode ms/blk | sender emit ms/blk | receiver decode ms/blk | shell throughput ms/blk | + kernl JSON size est. ms/env | shell ms/blk with estimate |
|---|---|---|---|---|---|---|---|---|---|
| f32 | 512 | Float32Array | yes (bit-exact) | 0.0003 | 0.0038 | 0.0000 | 0.013 | 0.077 | 0.092 |
| f32 | 2048 | Float32Array | yes (bit-exact) | 0.0004 | 0.0072 | 0.0001 | 0.023 | 0.303 | 0.328 |
| arr | 512 | Array | yes (bit-exact) | 0.0135 | 0.0103 | 0.0102 | 0.086 | 0.034 | 0.113 |
| arr | 2048 | Array | yes (bit-exact) | 0.0461 | 0.0350 | 0.0606 | 0.307 | 0.127 | 0.414 |
| b64f32 | 512 | String | yes (bit-exact) | 0.0122 | 0.0051 | 0.0083 | 0.022 | 0.007 | 0.033 |
| b64f32 | 2048 | String | yes (bit-exact) | 0.0426 | 0.0094 | 0.0289 | 0.055 | 0.024 | 0.078 |
| b64i16 | 512 | String | yes (16-bit) | 0.0071 | 0.0061 | 0.0064 | 0.020 | 0.007 | 0.030 |
| b64i16 | 2048 | String | yes (16-bit) | 0.0280 | 0.0071 | 0.0211 | 0.038 | 0.011 | 0.046 |

Reading: on raw kehto, **Float32Array is the cheapest by 2 to 10x** (0.013 ms/block at B=512). Under kernl's per-envelope `JSON.stringify` the ranking inverts: a typed array serialises as `{"0":…,"1":…}`, costing 0.08 ms at B=512 and 0.30 ms at B=2048 per block, while **base64-Int16 becomes the cheapest at about 0.03 to 0.05 ms**. At N=8, B=512 (750 blocks/s) the probe alone would cost about 6 % of the shell main thread for f32, against about 0.5 % for b64.

## 2. Throughput and underruns (N=8 grid, headed Chromium, port transport, 12 s cells, scaled to per minute)

"Underrun episodes/min" is summed over all 8 devices; 240/min means every device dropped out on every 2 s stall. Slack is block start minus the shell's current frame at arrival, in ms. Jank patterns: `busy16` is a 16 ms busy loop every 100 ms on the shell main thread; `stall100` is a 100 ms busy loop every 2 s on the shell main thread; "device-0" runs both patterns inside one device frame.

**N=8, no jank**: underrun episodes/min summed over 8 devices (min arrival slack ms in parentheses)

| B \ H | 20 ms | 40 ms | 60 ms | 100 ms |
|---|---|---|---|---|
| 256 | 0 (11) | 0 (33) | 0 (54) | 0 (91) |
| 512 | 0 (11) | 0 (33) | 0 (54) | 0 (91) |
| 1024 | 0 (11) | 0 (33) | 0 (54) | 0 (91) |
| 2048 | 0 (11) | 0 (33) | 0 (49) | 0 (91) |

**N=8, shell busy 16ms/100ms**: underrun episodes/min summed over 8 devices (min arrival slack ms in parentheses)

| B \ H | 20 ms | 40 ms | 60 ms | 100 ms |
|---|---|---|---|---|
| 256 | 0 (1) | 0 (17) | 0 (38) | 0 (75) |
| 512 | 0 (1) | 0 (17) | 0 (38) | 0 (75) |
| 1024 | 0 (1) | 0 (22) | 0 (38) | 0 (81) |
| 2048 | 0 (1) | 0 (17) | 0 (38) | 0 (81) |

**N=8, shell stall 100ms/2s**: underrun episodes/min summed over 8 devices (min arrival slack ms in parentheses)

| B \ H | 20 ms | 40 ms | 60 ms | 100 ms |
|---|---|---|---|---|
| 256 | 238 (-85) | 238 (-63) | 238 (-53) | 55 (-5) |
| 512 | 238 (-85) | 238 (-63) | 238 (-42) | 64 (-5) |
| 1024 | 238 (-79) | 238 (-63) | 238 (-42) | 0 (1) |
| 2048 | 238 (-58) | 238 (-58) | 238 (-29) | 40 (-5) |

**N=8, device-0 busy16+stall100**: underrun episodes/min summed over 8 devices (min arrival slack ms in parentheses)

| B \ H | 20 ms | 40 ms | 60 ms | 100 ms |
|---|---|---|---|---|
| 256 | 480 (-85) | 240 (-69) | 240 (-53) | 80 (-5) |
| 512 | 405 (-85) | 240 (-69) | 240 (-47) | 110 (-10) |
| 1024 | 280 (-85) | 240 (-58) | 240 (-47) | 5 (-5) |
| 2048 | 280 (-69) | 240 (-58) | 240 (-15) | 0 (22) |

N sweep and long horizons (new headless, 10 to 15 s cells; full rows in the "other runs" table below):

| N | B | H | no jank | shell stall 100ms/2s |
|---|---|---|---|---|
| 1 | 256 / 2048 | 20 | 0 / 0 | 30 / 30 per min |
| 1 | 256 / 2048 | 100 | 0 / 0 | 6 / 0 |
| 4 | 256 / 2048 | 20 | 0 / 0 | 119 / 119 |
| 4 | 256 / 2048 | 100 | 0 / 0 | 30 / 24 |
| 16 | 256 / 2048 | 20 | 0 / 0 | 475 / 475 |
| 16 | 256 / 2048 | 100 | 0 / 0 | 89 / 0 |
| 16 | 128 | 20 | 0 (3000 blocks/s) | - |
| 8 | 2048 | 150 | - | **0** (min slack 59 ms) |
| 8 | 512 | 150 (SAB) | - | **0** (min slack 46 ms) |

Findings:
- **Throughput is a non-issue.** 16 devices at B=128 (6000 msg/s, counting clocks) run at 0 underruns and about 10 % shell main thread. The router adds roughly 0.2 to 0.4 ms of latency (ping RTT p50 0.2 to 0.4 ms).
- **Underruns come only from stalls longer than H.** The minimum slack is H minus the longest stall (busy16 → min slack ≈ H − 19 ms; stall100 → ≈ H − 105 ms). H = 100 ms is right at the edge for a 100 ms stall (min slack −5 ms); **H = 150 ms is clean**. B barely matters; it shifts the result by only a fraction of B.
- **Process model.** Headed and new-headless Chromium put the sandboxed srcdoc frames out of process: `Target.getTargets` shows N `iframe` targets, and during a 200 ms shell stall the device timers keep running (5 to 6 ms max gap). **All N device frames share one process**: a stall inside device 0 shows as a 105 ms timer gap in *every* device and underruns all 8 together (the "device-0" table; 42 of 48 episodes were in the *other* devices). The old headless shell (`chrome-headless-shell`) keeps the frames in-process with the shell, and a 200 ms shell stall then gives every device a 200 ms gap. Do not use it for timing work.
- **Hidden frames:** `display:none` and off-screen device frames gave identical results to visible ones (new headless; real-desktop background throttling was not measured).

## 3. Event to audible latency

Note blocks: for every block carrying a note start, the slack between the note's sample time and the shell's current frame at block arrival. Latency probe: notes were scheduled at `now + U(0, H+80 ms)`, and devices reported per lead bucket whether they could still place the note at its exact sample (otherwise it was rendered late, at the device's frontier).

**Event lead vs on-time** (notes scheduled at now + U(0, H+80) ms; fraction rendered at exact sample)

- B=256 H=20 port: smallest lead with 0 late from there up: **40 ms** (H + B/sr = 25.3 ms); on-time by lead: 0:0% 10:0% 20:72% 30:100% 40:100% 50:100% 60:100% 70:100% 80:100% 90:100%
- B=256 H=40 port: smallest lead with 0 late from there up: **45 ms** (H + B/sr = 45.3 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:61% 50:100% 60:100% 70:100% 80:100% 90:100% 100:100% 110:100%
- B=512 H=40 port: smallest lead with 0 late from there up: **55 ms** (H + B/sr = 50.7 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:72% 50:92% 60:100% 70:100% 80:100% 90:100% 100:100% 110:100%
- B=512 H=60 port: smallest lead with 0 late from there up: **70 ms** (H + B/sr = 70.7 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:0% 50:0% 60:44% 70:100% 80:100% 90:100% 100:100% 110:100% 120:100% 130:100%
- B=1024 H=60 port: smallest lead with 0 late from there up: **80 ms** (H + B/sr = 81.3 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:0% 50:0% 60:12% 70:64% 80:100% 90:100% 100:100% 110:100% 120:100% 130:100%
- B=256 H=20 sab: smallest lead with 0 late from there up: **25 ms** (H + B/sr = 25.3 ms); on-time by lead: 0:0% 10:0% 20:85% 30:100% 40:100% 50:100% 60:100% 70:100% 80:100% 90:100%
- B=256 H=40 sab: smallest lead with 0 late from there up: **45 ms** (H + B/sr = 45.3 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:75% 50:100% 60:100% 70:100% 80:100% 90:100% 100:100% 110:100%
- B=512 H=40 sab: smallest lead with 0 late from there up: **50 ms** (H + B/sr = 50.7 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:32% 50:100% 60:100% 70:100% 80:100% 90:100% 100:100% 110:100%
- B=512 H=60 sab: smallest lead with 0 late from there up: **75 ms** (H + B/sr = 70.7 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:0% 50:0% 60:28% 70:96% 80:100% 90:100% 100:100% 110:100% 120:100% 130:100%
- B=1024 H=60 sab: smallest lead with 0 late from there up: **80 ms** (H + B/sr = 81.3 ms); on-time by lead: 0:0% 10:0% 20:0% 30:0% 40:0% 50:0% 60:15% 70:79% 80:100% 90:100% 100:100% 110:100% 120:100% 130:100%

- **Minimum event lead = H + B/sr** (to within 5 ms bin), matching the model: a device has already rendered up to `now + H + one block`. With SAB the bound is exact. With the port transport the shell reads its clock from `ctx.currentTime`, which steps per render callback, so add about 5 ms.
- So **event to audible ≈ H + B/sr + output latency** (`baseLatency` 5.3 ms here; `outputLatency` reported 0 in Playwright). Examples: B=256/H=20 gives about 31 ms; B=512/H=60 gives about 76 ms; the recommended B=512/H=150 gives about 166 ms. That is fine for sequenced playback, but too slow for live MIDI monitoring. Live input needs a separate low-H path, for example re-rendering from the event (invalidate-ahead), or a short H only for the armed device.
- Slack is reported as the late tail (p05 and p01 of slack, the equivalent of p95 and p99 of lateness) plus min and p50. Slack distribution (all blocks, N=8, no jank): p50 ≈ H − 1 ms, p01 ≈ H − 6 ms, min ≈ H − 6 to 11 ms. With shell busy16, p01 ≈ H − 17 ms. With stall100, p01 is negative for H ≤ 60.
- **Minimum safe H at N=8 for 0 underruns:** 20 ms without jank (the smallest tested); 20 ms with 16 ms jank, but with 0.7 ms minimum slack, so use 40 ms; **150 ms with 100 ms stalls** (shell or any device; 100 ms fails, and the threshold between them was not bisected).

## 4. Guard interaction (real `createKernl`, new headless, 30 s cells)

8 devices plus 1 mixer, all builtin applets mounted through `resolve → plan → mount`, frames visible, none focused unless noted. "Delivered msg/s/dev" counts `inc.channel.event` reaching the mixer, including one stats message per second. "Expected" is 48000/B/blocks-per-message.

**kernl guard** (createKernl, N=8 builtin devices plus a builtin mixer, 30 s, all visible)

| profile | B | blocks/msg | identity | focus | expected msg/s/dev | delivered msg/s/dev | delivered fraction | quarantined | first quarantine (s) | guard events |
|---|---|---|---|---|---|---|---|---|---|---|
| strict | 512 | 1 | 8 distinct | none | 93.8 | 1.3 | 0.128 | 8/8 | 3.3 | defer:flood:burst=2128, mixer:defer:flood:burst=8, reject:rate:control=2072, quarantine:flood:quarantine=8 |
| strict | 2048 | 1 | 8 distinct | none | 23.4 | 3.9 | 0.162 | 0/8 | - | mixer:defer:flood:burst=8, defer:flood:burst=3893, reject:rate:control=5925 |
| strict | 2048 | 1 | one applet x8 | none | 23.4 | 0.0 | - | 0/8 | - | reject:rate:control=1682 |
| strict | 2048 | 1 | 8 distinct | all | 23.4 | 15.8 | 0.652 | 0/8 | - | mixer:defer:flood:burst=8, defer:flood:burst=3889, reject:rate:control=2041 |
| strict | 2048 | 4 | 8 distinct | none | 5.9 | 3.9 | 0.574 | 0/8 | - | mixer:defer:flood:burst=8, reject:rate:control=1404 |
| strict | 2048 | 8 | 8 distinct | none | 2.9 | 3.9 | 1.000 | 0/8 | - | mixer:defer:flood:burst=8 |
| balanced | 2048 | 1 | 8 distinct | none | 23.4 | 15.8 | 0.652 | 0/8 | - | mixer:defer:flood:burst=4, defer:flood:burst=2909, reject:rate:control=2045 |
| relaxed | 512 | 1 | 8 distinct | none | 93.8 | 16.5 | 0.619 | 8/8 | 8.6 | defer:flood:burst=4592, reject:rate:control=2424, quarantine:flood:quarantine=8 |
| relaxed | 1024 | 1 | 8 distinct | none | 46.9 | 35.7 | 0.751 | 0/8 | - | defer:flood:burst=5542, reject:rate:control=2856 |
| relaxed | 2048 | 1 | 8 distinct | none | 23.4 | 24.3 | 1.000 | 0/8 | - |  |
| relaxed | 2048 | 1 | one applet x8 | none | 23.4 | 0.0 | - | 0/8 | - |  |
| relaxed | 2048 | 4 | 8 distinct | none | 5.9 | 6.8 | 1.000 | 0/8 | - |  |

What each layer does to `inc.channel.emit` (citations: local source file:line, which matches the published dist):

1. **Classification:** every `inc.*` envelope is class `control` (`guard/src/classify.ts:32`; published `@kernlize/guard` 0.4.0 `dist/index.js:29`).
2. **Ingress guard (front, `filterNappletMessage`):** for `control` envelopes the pipeline dispatches even when the burst bucket says defer or reject (`kernel/src/guard/pipeline.ts:130-133`). That explains the many `defer:flood:burst` events with nothing actually held. However, **every arrival counts toward quarantine**: `arrivals.length >= quarantineThreshold` within 10 s (`guard/src/ingress-guard.ts:164-168`). The thresholds are 300/420/800 per 10 s (`profiles.ts:40,62,73`), so a window sending more than 30/42/80 msg/s is quarantined and its frame removed. Measured: `strict` B=512 quarantined all 8 at 3.3 s, `relaxed` B=512 at 8.6 s.
3. **Runtime temporal budget (kehto `permissions.rateLimiter` = kernl's `createRuntimeRateLimiter`, `kernel/src/kernl-firewall.ts:83`):** kehto charges every non-cleanup `inc.*` envelope in *enforce* mode, and **silently drops fire-and-forget ones** when the budget is spent (kehto `runtime.ts:303-326`; the same check is in the 0.30.1 dist that kernl actually runs, `@kehto/runtime` 0.30.1 `dist/index.js:2878`). The budget is `control` 120/240/360 per 10 s (`profiles.ts:33` and the scaled variants), times the **unfocused multiplier 0.25/0.5/0.75** (`profiles.ts:46,68,79`; `rate-limit/src/rate-limit.ts:160`). The focus comes from kernl's visibility hook (`runtime.ts:544`). At most one applet is focused and devices are normally never focused, so the effective strict rate is **3 msg/s per device** (measured 3.9 with the initial bucket). The bucket key is `[subject, class]` with subject = principal (`rate-limit.ts:159`), so instances of the same applet share one budget (not measurable on kernl, see 5).
4. **Envelope size:** no cap applies to `control` (`ingress-guard.ts:72-76`), but the `JSON.stringify` size estimate runs on every envelope (section 1).

Delivered fractions in the 30 s table are inflated by the initial full bucket. **Steady-state unfocused budgets are 3 / 12 / 27 msg/s per applet** (strict / balanced / relaxed), shared by *all* of a device's `inc.*` messages (blocks, stats, pongs).

**Surviving shapes (100 s runs, `results/kagg.json`):** `strict` with 8 × 2048 blocks per message (2.9 blocks/s + 1 stats/s) delivered only 83 %. **16 × 2048 per message (683 ms of audio, 2.5 msg/s) delivered 100 %, implying H ≳ 750 ms**. `balanced` with B=2048 delivered 65 % over 30 s (steady state 12 of 23.4 msg/s, about 50 %). `relaxed` passes B=2048 at 1 block per message (23 msg/s, under its 27/s unfocused cap and its 80/s quarantine line), so H ≥ 150 ms remains achievable there. Even then a 16-device project or a focused-window change can break it, and the user can always switch the profile back to strict.

**Custom ("studio") limits: not possible through public API.** `createKernl`/`createKernel` take `guard?: { profile?: GuardProfile }` only (`kernel/src/types.ts:447`; `@kernlize/kernel` 0.8.0 `dist/index-Dbb_Fwe2.d.ts:1206`). The pipeline is built internally with `createGuardConfig(options.guard?.profile ?? 'strict')` (`kernel/src/kernl.ts:144`; dist `index.js:3957`), and `createGuardConfig` only indexes the three-profile table (`guard/src/profiles.ts:125-127`). `createGuardPipeline`/`createRuntimeRateLimiter` are exported but cannot be injected. **Upstream gap.**

## 5. Sample accuracy

The device writes a single 1.0 sample at frame T, with random offset k = T mod B inside its block. The worklet records the absolute frame of every output sample above threshold. Result: **141/141 impulses landed on exactly sample T** (B=512 port, B=512 SAB, B=256 base64-Int16; 47 each). Absolute-position ring addressing plus timestamped blocks give sample-accurate placement. OfflineAudioContext was not needed.

## 6. CPU (N=8)

**CPU, N=8, no jank**: shell renderer main thread % (CDP TaskDuration), device busy % (self-timed, mean of 8), blocks/s into shell

| B | H | shell main % | device busy % (each) | blocks/s |
|---|---|---|---|---|
| 256 | 60 | 4.4 | 0.21 | 1500 |
| 512 | 60 | 3.3 | 0.14 | 751 |
| 1024 | 60 | 4.0 | 0.20 | 375 |
| 2048 | 60 | 2.4 | 0.09 | 187 |

The shell figure is the CDP `Performance.getMetrics` TaskDuration delta over the window, for the top-level renderer main thread, which is the shell only because devices are out of process. Device figure: each device's self-timed pump work (render, encode and emit) as a share of wall time. Devices sit at about 0.1 to 0.2 % each, because a naive saw costs almost nothing; real DSP will dominate. The shell at 2.4 to 4.4 % (up to 10 % at N=16, B=128) is mostly kehto routing plus clock ticks, and it scales with messages/s, not bytes. **The device process's total CPU was not measured** (CDP metrics for the OOPIF process were not collected).

## Other runs (latency probe rows use deliberately early notes, so "late notes" is by design there)

**Latency probe and other runs** (N=8 unless noted)

| cell | transport | underrun ep/min | slack min / p01 / p50 ms (main) | note-block slack p01 / p50 ms | late notes | shell main % | RTT p50/p99 ms |
|---|---|---|---|---|---|---|---|
| n:8,b:256,h:20,nmax:100,coi:0 | port | 0 | 11 / 11 / 17 | 11.3 / 18.9 | 886/4197 | 5.3 | 0.20/1.1 |
| n:8,b:256,h:40,nmax:120,coi:0 | port | 0 | 33 / 33 / 38 | 32.7 / 38.3 | 1319/4048 | 5.5 | 0.30/0.5 |
| n:8,b:512,h:40,nmax:120,coi:0 | port | 0 | 33 / 33 / 38 | 32.7 / 39.6 | 1392/4102 | 4.0 | 0.30/0.8 |
| n:8,b:512,h:60,nmax:140,coi:0 | port | 0 | 49 / 54 / 59 | 54.0 / 59.3 | 2005/4894 | 4.5 | 0.40/1.5 |
| n:8,b:1024,h:60,nmax:140,coi:0 | port | 0 | 54 / 54 / 59 | 54.0 / 59.3 | 2047/4200 | 3.5 | 0.30/1.6 |
| n:8,b:256,h:20,nmax:100,coi:1 | sab | 0 | 14 / 14 / 19 | 14.0 / 19.3 | 844/4068 | 5.1 | 0.30/1.7 |
| n:8,b:256,h:40,nmax:120,coi:1 | sab | 0 | 30 / 35 / 35 | 30.0 / 37.6 | 1596/4190 | 7.3 | 0.43/2.8 |
| n:8,b:512,h:40,nmax:120,coi:1 | sab | 0 | 33 / 33 / 38 | 32.7 / 38.9 | 1698/4354 | 5.5 | 0.54/1.5 |
| n:8,b:512,h:60,nmax:140,coi:1 | sab | 0 | 49 / 54 / 59 | 54.0 / 59.3 | 1777/4020 | 5.1 | 0.60/1.4 |
| n:8,b:1024,h:60,nmax:140,coi:1 | sab | 0 | 51 / 51 / 57 | 51.3 / 61.2 | 1883/4145 | 2.9 | 0.25/1.4 |
| n:1,b:256,h:20,sj:none | port | 0 | 11 / 11 / 17 | 14.3 / 19.7 | 0/262 | 3.7 | 0.30/0.9 |
| n:1,b:256,h:20,sj:stall100 | port | 30 | -79 / -58 / 17 | 14.3 / 19.7 | 7/260 | 7.0 | 0.50/100.6 |
| n:1,b:256,h:100,sj:none | port | 0 | 91 / 91 / 97 | 94.3 / 99.7 | 0/301 | 3.9 | 0.30/0.8 |
| n:1,b:256,h:100,sj:stall100 | port | 6 | -5 / 22 / 97 | 9.0 / 99.7 | 0/235 | 7.1 | 0.40/1.0 |
| n:1,b:2048,h:20,sj:none | port | 0 | 11 / 11 / 17 | 19.7 / 35.7 | 0/233 | 2.3 | 0.20/0.4 |
| n:1,b:2048,h:20,sj:stall100 | port | 30 | -85 / -53 / 17 | 19.7 / 41.0 | 0/204 | 5.2 | 0.10/100.5 |
| n:1,b:2048,h:100,sj:none | port | 0 | 91 / 91 / 97 | 94.3 / 121.0 | 0/189 | 2.0 | 0.20/0.3 |
| n:1,b:2048,h:100,sj:stall100 | port | 0 | 1 / 33 / 97 | 96.7 / 115.7 | 7/239 | 5.2 | 0.20/100.5 |
| n:4,b:256,h:20,sj:none | port | 0 | 11 / 11 / 17 | 14.3 / 19.7 | 9/1103 | 4.9 | 0.20/2.8 |
| n:4,b:256,h:20,sj:stall100 | port | 119 | -85 / -63 / 17 | 11.3 / 19.7 | 30/1033 | 8.9 | 0.20/101.3 |
| n:4,b:256,h:100,sj:none | port | 0 | 91 / 91 / 97 | 94.3 / 99.7 | 0/1003 | 5.3 | 0.20/1.1 |
| n:4,b:256,h:100,sj:stall100 | port | 30 | -5 / 17 / 97 | 91.3 / 99.7 | 37/982 | 7.5 | 0.30/101.4 |
| n:4,b:2048,h:20,sj:none | port | 0 | 11 / 11 / 17 | 19.7 / 41.0 | 0/969 | 2.4 | 0.30/0.4 |
| n:4,b:2048,h:20,sj:stall100 | port | 119 | -85 / -53 / 17 | -33.7 / 41.0 | 6/945 | 5.6 | 0.30/100.6 |
| n:4,b:2048,h:100,sj:none | port | 0 | 91 / 91 / 97 | 99.7 / 121.0 | 0/964 | 2.3 | 0.20/0.4 |
| n:4,b:2048,h:100,sj:stall100 | port | 24 | -5 / 27 / 97 | 46.3 / 121.0 | 6/1101 | 5.5 | 0.20/100.4 |
| n:16,b:256,h:20,sj:none | port | 0 | 11 / 11 / 17 | 14.3 / 19.7 | 38/4374 | 6.9 | 0.40/0.8 |
| n:16,b:256,h:20,sj:stall100 | port | 475 | -85 / -63 / 17 | -76.3 / 19.7 | 84/4306 | 9.9 | 0.40/103.8 |
| n:16,b:256,h:100,sj:none | port | 0 | 91 / 91 / 97 | 94.3 / 99.7 | 0/4174 | 6.7 | 0.40/0.6 |
| n:16,b:256,h:100,sj:stall100 | port | 89 | -5 / 22 / 97 | 9.0 / 99.7 | 27/4329 | 10.1 | 0.50/103.7 |
| n:16,b:2048,h:20,sj:none | port | 0 | 11 / 11 / 17 | 14.3 / 35.7 | 0/4338 | 3.3 | 0.40/0.8 |
| n:16,b:2048,h:20,sj:stall100 | port | 475 | -69 / -58 / 17 | -33.7 / 41.0 | 0/4320 | 6.5 | 0.40/100.9 |
| n:16,b:2048,h:100,sj:none | port | 0 | 91 / 91 / 97 | 94.3 / 115.7 | 0/4075 | 3.2 | 0.40/0.7 |
| n:16,b:2048,h:100,sj:stall100 | port | 0 | 17 / 27 / 97 | 41.0 / 115.7 | 0/4334 | 6.5 | 0.40/0.7 |
| n:16,b:128,h:20 | port | 0 | 11 / 11 / 17 | 11.7 / 17.0 | 56/4031 | 9.7 | 0.40/3.1 |
| n:8,b:512,h:120,agg:8 | port | 0 | 38 / 38 / 81 | 39.7 / 87.7 | 0/4234 | 2.3 | 0.30/0.5 |
| n:8,b:512,h:150,agg:8 | port | 0 | 70 / 70 / 107 | 75.0 / 117.7 | 0/3830 | 2.2 | 0.30/0.9 |
| n:8,b:2048,h:150,sj:stall100 | port | 0 | 59 / 75 / 145 | 96.3 / 171.0 | 25/4442 | 5.6 | 0.30/100.5 |
| n:8,b:512,h:150,sj:stall100,coi:1 | sab | 0 | 46 / 67 / 147 | 59.0 / 149.7 | 54/4054 | 6.4 | 0.24/101.2 |
| n:8,b:512,h:60,vis:hidden | port | 0 | 54 / 54 / 59 | 54.3 / 59.7 | 0/4417 | 3.1 | 0.20/0.4 |
| n:8,b:512,h:60,vis:offscreen | port | 0 | 54 / 54 / 59 | 54.3 / 59.7 | 0/4212 | 3.3 | 0.20/0.4 |

## Recommended defaults

| Knob | Recommendation | Why |
|---|---|---|
| Block size B | **512** (1024 acceptable) on raw kehto; **2048** on kernl `relaxed` (the only profile that passes) | Message rate drives the shell cost; 512 keeps the event lead about 11 ms over H. Below 256 brings no benefit; above 1024 adds lead latency, with little CPU saving left to gain. |
| Render-ahead H | **150 ms** for playback; 60 ms only if the shell is kept free of > 40 ms tasks | 100 ms stalls (GC, layout, a big React commit, any device's heavy init) are the only thing that caused underruns. All devices share a process, so a single misbehaving device sets the floor for everyone. |
| Encoding | **Float32Array** (structured clone, bit-exact). If kernl's guard keeps `JSON.stringify` per envelope, use **base64 Int16** or ask upstream to skip size estimation for channel emits. | See section 1. |
| Ring transport | **SAB** if the shell can live with COOP/COEP (it worked: the shell reported `crossOriginIsolated = true`, the srcdoc device frames still mounted, ran and streamed, and they stayed out of process, with 8 OOPIFs and a 6 ms device timer gap during a 200 ms shell stall. Whether the frames themselves are isolated was not checked; they do not need to be). Otherwise **port.postMessage with transfer**. | The two were indistinguishable in underruns, slack and CPU. COEP `require-corp` will block cross-origin images and avatars that lack CORP (use `credentialless`, untested here). |
| Clock | Shell broadcasts `{frame, perfTime}` over `inc.channel.broadcast` at 20 to 50 Hz; devices extrapolate locally. | One message per tick for all devices; device rendering survives shell stalls. |
| Event lead | Schedule events ≥ H + B/sr + 5 ms ahead; treat later events as late, and render them at the next unrendered sample (or invalidate) | Section 3 |

## Risks

- **One process for all devices** (Chromium groups sandboxed frames of one site): a busy or hung device starves every other device's rendering. This needs a per-device watchdog (missed-block detection is easy: the frontier stops) and is a reason to prefer a larger H. Chromium's process grouping policy is not a contract, and Safari and Firefox were not measured.
- **The shell main thread is in the delivery path.** Rendering survives a shell stall but routing does not, so any long shell task eats into H. Moving kehto routing off the main thread is not possible today.
- **kernl guard** quarantines devices, and the user loses the frame, in 3 to 9 s at normal block rates. Shipping on kernl needs an upstream change.
- **Double copy per block** (no transfer lists), at about 4 MB/s at N=8: negligible now, but relevant at N=64 with multi-channel output.
- `MAX_CHANNELS_PER_WINDOW = 32` (`runtime/src/inc-handler.ts:35`) caps one sink at 32 devices, unless the shell uses several sink sessions.
- The prelude buffers at most 32 events for an unregistered channel handler, then closes the channel (`napplet-namespace.ts:494, 570-591`). A device must register `ch.on` immediately.
- Real-world background throttling of hidden or occluded windows was not measured (headless, and Playwright disables backgrounding). AudioWorklet keeps running, but device `setTimeout` pumps in a hidden tab may be throttled to 1 Hz. Needs a test on a real desktop.

## Upstream gaps (with citations)

1. **kehto: no host or shell INC endpoint.** Endpoints exist only for napplet sessions (`runtime/src/inc-endpoints.ts:59-110`; delivery is always `originRegistry.postToNapplet` over a port, `shell/src/hooks-adapter.ts:63-67`). A shell that owns the audio clock needs a fake Window plus a synthetic `napplet.hello` to be a channel peer. Proposed: `runtime.registerHostEndpoint(id, { deliver })`, returning an endpoint id to hand to devices.
2. **kehto, and possibly a NAP-INC conflict: channel emits are rate-charged and silently dropped.** NAP-INC (377bf93, Channel management) says the shell "MUST forward `inc.channel.emit` … MUST NOT perform per-message validation on channel messages after open". kehto skips the ACL correctly (`acl/src/resolve.ts:160-173`) but still charges the temporal budget and drops on exhaustion (`runtime/src/runtime.ts:303-326`). At minimum, the host should be able to exempt established channels or give them their own budget.
3. **kernl: no custom guard limits** (`kernel/src/types.ts:447`, `kernel/src/kernl.ts:144`, `guard/src/profiles.ts:125-127`). There is no per-class or per-applet override, and `inc.*` is always `control` (`classify.ts:32`), sharing a budget with UI control traffic. Needed: a host-supplied `GuardConfig` (or a `stream` op class) and quarantine counting that excludes established-channel traffic.
4. **kernl: per-envelope `JSON.stringify` size estimate** on the hot path (`kernel/src/guard/pipeline.ts:105`). It costs 0.3 ms per 2048-frame Float32 block, and the size is only used for `resource:*`/`*:subscribe` caps (`ingress-guard.ts:72-76`). It could be computed lazily only for those classes.
5. **kernl npm stack pins pre-endpoint-id kehto.** `@kernlize/kernel` 0.8.0 depends on `@kehto/runtime ^0.30.1` and `@kehto/shell ^0.35.0`. In runtime 0.30.1 the INC `sender` is the manifest d-tag (`dist/index.js:2332`) and `inc.channel.open` resolves targets by d-tag (`dist/index.js:2373-2378`). Measured: 8 windows of one device applet all present the same `sender`, and `inc.channel.open(sender)` returns `target not found`. This violates NAP-INC's "MUST distinguish … simultaneous instances" (Schemas). It is fixed in kehto 0.31.1 (`inc-endpoints.ts`), but kernl has not picked that up.
6. **kehto ACL: INC topics require relay capabilities.** `inc.subscribe` needs `relay:read` and `inc.emit` needs `relay:write` (`acl/src/resolve.ts:149-173`). Under kernl a device needs the `relay` grant just to discover the mixer over a topic (observed: `inc.subscribe.result` `denied: relay:read` until `relay` was granted).
7. **NAP-INC: payload type is `any`** with no statement on structured-clone types or transfer (Schemas). wubl depends on typed arrays surviving, and that is runtime behaviour, not contract. Worth an explicit "payload is structured-cloneable; runtimes SHOULD preserve typed arrays" plus an optional transfer hint.

## Not measured

- Firefox and WebKit (Firefox build not installed for Playwright 1.65; no download was attempted).
- Real-desktop throttling of hidden or occluded tabs and frames; total CPU of the device process; behaviour on Windows/Linux and on low-end hardware.
- The shared-budget effect for N instances of *one* applet under kernl: it was blocked by gap 5, since the instances cannot be addressed at all.
- The guard with a loopback shell sink: kernl's firewall admits only planned applets, so the kernl run used a mixer applet and measured delivery counts, not audio.

## Files

- `index.html`, `src/main.js`: raw-kehto host (bridge, loopback sink, AudioContext, clock, measurements). Query params: `n b h dur enc tr coi sj dj vis mode nmax nps agg jsonsize`.
- `src/device.html`: device napplet. `src/worklet.js`: mixer and underrun counter.
- `kernl.html`, `src/kernl-main.js`, `src/kdevice.html`: kernl guard run (builtin devices plus mixer).
- `run.mjs`, `krun.mjs`: Playwright runners (headless only); `tables.mjs`: generates the tables above from `results/*.json`.
- `results/`: raw JSON (`grid8`, `enc`, `impulse`, `kgrid`, `kagg`, `batch2`, smoke runs). `src/device.grid8.html` and `src/main.grid8.js` are the exact versions the N=8 grid ran with; the later version adds per-lead note stats and block aggregation.

## 7. FX chains

Setup: the same raw-kehto loopback host, new headless Chromium, B=512, port transport, 12 to 15 s cells (`results/fx.json`, cells in `fx.cells.json`). 8 instrument devices plus `fx` effect devices per instrument, giving 24 frames at depth 2. The shell routes every instrument block over INC channels: instrument → shell → fx1 → shell → fx2 → shell → mixer ring. Each FX device runs a one-pole low-pass and gain on the received Float32Array in place, and emits it back with the same `s` (t0). Hop latency is measured on the shell from `inc.channel.emit` to fx(n) until that device's reply arrives, so it is a full shell→device→shell round trip through kehto. H is the instrument's render-ahead. Slack is measured when the *final* (post-chain) block reaches the ring.

| depth (frames) | jank | H ms | underrun ep/min | min slack ms | slack p01 ms | hop1 p50/p99 ms | hop2 p50/p99 ms | shell main % | channels closed |
|---|---|---|---|---|---|---|---|---|---|
| 0 (8) | none | 10 | 0 | 0.7 | 1 | -/- | -/- | 3.3 | 0 |
| 0 (8) | none | 20 | 0 | 11.3 | 11 | -/- | -/- | 3.4 | 0 |
| 0 (8) | none | 40 | 0 | 32.7 | 33 | -/- | -/- | 3.3 | 0 |
| 0 (8) | none | 60 | 0 | 54.0 | 54 | -/- | -/- | 3.2 | 0 |
| 0 (8) | busy16 | 10 | 3111 | -10.0 | -10 | -/- | -/- | 14.3 | 0 |
| 0 (8) | busy16 | 20 | 40 | -4.7 | 1 | -/- | -/- | 14.3 | 0 |
| 0 (8) | busy16 | 40 | 0 | 16.7 | 22 | -/- | -/- | 14.3 | 0 |
| 0 (8) | busy16 | 60 | 0 | 38.0 | 43 | -/- | -/- | 14.4 | 0 |
| 0 (8) | stall100 | 150 | 0 | 48.7 | 70 | -/- | -/- | 6.6 | 0 |
| 0 (8) | stall100 | 200 | 0 | 96.7 | 118 | -/- | -/- | 6.6 | 0 |
| 1 (16) | none | 10 | 0 | 0.7 | 1 | 0.20/0.40 | -/- | 5.6 | 0 |
| 1 (16) | none | 20 | 0 | 11.3 | 11 | 0.20/0.50 | -/- | 5.5 | 0 |
| 1 (16) | none | 40 | 0 | 32.7 | 33 | 0.20/0.50 | -/- | 6.1 | 0 |
| 1 (16) | none | 60 | 0 | 54.0 | 54 | 0.20/0.40 | -/- | 5.8 | 0 |
| 1 (16) | busy16 | 10 | 3395 | -15.3 | -10 | 0.20/0.60 | -/- | 17.0 | 0 |
| 1 (16) | busy16 | 20 | 40 | -4.7 | 1 | 0.20/0.50 | -/- | 16.9 | 0 |
| 1 (16) | busy16 | 40 | 0 | 16.7 | 22 | 0.20/0.50 | -/- | 17.0 | 0 |
| 1 (16) | busy16 | 60 | 0 | 38.0 | 43 | 0.20/0.50 | -/- | 16.8 | 0 |
| 1 (16) | stall100 | 150 | 0 | 48.7 | 70 | 0.20/1.60 | -/- | 8.8 | 0 |
| 1 (16) | stall100 | 200 | 0 | 91.3 | 113 | 0.20/1.60 | -/- | 8.9 | 0 |
| 2 (24) | none | 10 | 0 | 0.7 | 1 | 0.20/0.60 | 0.20/0.40 | 7.5 | 0 |
| 2 (24) | none | 20 | 0 | 11.3 | 11 | 0.20/0.60 | 0.20/0.40 | 7.4 | 0 |
| 2 (24) | none | 40 | 0 | 32.7 | 33 | 0.20/0.50 | 0.20/0.50 | 7.5 | 0 |
| 2 (24) | none | 60 | 0 | 54.0 | 54 | 0.20/0.60 | 0.20/0.40 | 7.9 | 0 |
| 2 (24) | busy16 | 10 | 3920 | -15.3 | -10 | 0.20/0.60 | 0.20/0.40 | 18.8 | 0 |
| 2 (24) | busy16 | 20 | 45 | -4.7 | 1 | 0.20/16.30 | 0.20/0.50 | 19.2 | 0 |
| 2 (24) | busy16 | 40 | 0 | 16.7 | 22 | 0.30/0.80 | 0.20/0.50 | 19.6 | 0 |
| 2 (24) | busy16 | 60 | 0 | 38.0 | 38 | 0.20/0.60 | 0.20/0.50 | 18.6 | 0 |
| 2 (24) | stall100 | 150 | 0 | 43.3 | 65 | 0.20/2.00 | 0.20/1.50 | 10.8 | 0 |
| 2 (24) | stall100 | 200 | 0 | 91.3 | 113 | 0.20/2.00 | 0.20/1.60 | 10.7 | 0 |

**1. Minimum end-to-end lead for 0 underruns** (event → audible = lead + output latency; lead = H + B/sr, with B/sr = 10.7 ms; see section 3):

| depth | no jank | shell busy 16 ms/100 ms | shell stall 100 ms/2 s |
|---|---|---|---|
| 0 | H=10 passes (min slack 0.7 ms, on the edge) → **lead ≈ 21 ms**; 31 ms with H=20 for margin | H=20 fails (40/min), H=40 passes → **lead ≈ 51 ms** | H=150 passes (min slack 49 ms) → **lead ≤ 161 ms** (H=100 failed in section 2) |
| 1 | same as depth 0 | same | H=150 passes (49 ms) |
| 2 | same as depth 0 | same (H=20: 45/min) | H=150 passes (43 ms), H=200 passes (91 ms) |

Chain depth does not move any threshold at the resolution of these runs: H steps of 10/20 ms, and slack resolution of about 5 ms because the port transport reads the clock from `ctx.currentTime`. Each hop costs well under 1 ms, so the device-side render-ahead H is still the only thing that matters. Under a 100 ms stall, depth 2 eats about 5 ms more slack (min 43 against 49 ms), consistent with queued hops draining after the stall. H=150 is still clean at depth 2.

**2. Per-hop added latency** (shell→fx→shell round trip, including two structured clones of a 512-frame stereo block and the DSP):

| condition | p50 | p99 | max |
|---|---|---|---|
| no jank (all depths) | 0.2 ms | 0.4 to 0.6 ms | about 1.6 ms |
| shell busy 16 ms/100 ms | 0.2 to 0.3 ms | 0.5 to 0.8 ms, **16.3 ms** in one cell (a hop caught behind the busy loop) | about 16 ms |
| shell stall 100 ms/2 s | 0.2 ms | 1.5 to 2.0 ms | about 100 ms (hops queued behind the stall) |

A hop is cheap, but it runs on the shell main thread twice per block, so any shell task extends it by the task's length. Hop latency is bounded by shell jank, not by kehto.

**3. Shell main-thread % at N=24** (depth 2, 8 instruments + 16 FX, CDP TaskDuration): **7.5 to 7.9 % without jank** (against 3.2 to 3.4 % at depth 0 and 5.5 to 6.1 % at depth 1, so about 2.2 % per extra 750 hops/s). It is about 10.7 % under stall100 and 19 % under busy16, where the busy loop itself is about 16 % of that. Each FX device's own busy time was about 0.1 to 0.2 %, measured the same way as the instruments.

**4. Caps.**
- **32 channels per window** (`runtime/src/inc-handler.ts:35`, `MAX_CHANNELS_PER_WINDOW`) applies to the shell sink as well, because it is an ordinary session. 24 frames at depth 2 fit. **11 instruments × depth 2 (33 frames): `inc.channel.open` #33 returned `channel limit reached`**, and that chain's last FX never connected, so instrument 10 was silent for the whole run (1500 underrun quanta; `results/fxcap.json`). A real DAW therefore needs **several loopback sink sessions** (one per 32 devices), or the host-endpoint API from gap 1 without a per-window cap.
- **32-event prelude buffer** (`napplet-namespace.ts:494, 570-591`) never triggered (0 `inc.channel.closed` in every cell). It only applies before a device registers `ch.on(...)` for a channel, and both instrument and FX devices register inside `onOpened`. Risk: an FX device that defers `ch.on` (for example until its WASM loads) while the shell already streams blocks gets its channel closed after 32 blocks, about 340 ms at B=512. The shell must wait for a device "ready" message before streaming into it. The shell sink speaks raw NAP on its port and has no such buffer.

**5. Live lane (re-render and replace an already-sent block): feasible, estimated, not measured.**
- Mixer side: the ring is addressed by absolute sample position, so an overwrite is allowed for any frame the worklet has not yet read. The port transport already accepts out-of-order `s`. The SAB path would need `front = max(front, s+B)`, because today it would lower the frontier.
- Device side: the device needs a per-block snapshot of voice and DSP state to roll back and re-render from the note's sample. That is up to H/B blocks of extra DSP per late note, for example 14 blocks at H=150/B=512.
- An FX chain multiplies the cost: every replaced block must pass through fx1 and fx2 again, and FX with state (reverb, delay) would also need rollback.
- Latency it would give: delivery to the device (about 0.3 ms) + re-render + 1 hop per FX stage (about 0.2 ms each) + a jank margin. That is roughly **5 to 10 ms on a quiet shell, about 20 to 25 ms to survive 16 ms jank**, against 161 ms for the normal lead at H=150. It would not survive a 100 ms stall. The best fit is a live lane for the one armed instrument with a stateless or short-state FX chain.

Code: `src/main.js` (`fx` query param, `forwardHop`) and `src/device.html` (`mode: 'fx'`, `case 'proc'`). Pre-FX versions are kept as `src/main.prefx.js` and `src/device.prefx.html`.

**Summary of section 7.**
- Effect chains are effectively free in latency: each shell→fx→shell hop is 0.2 ms p50 and 0.4 to 0.6 ms p99 on a quiet shell.
- Chain depth 0, 1 and 2 have the same minimum lead: about 21 ms without jank (H=10, on the edge; 31 ms at H=20 to be safe), about 51 ms with 16 ms jank (H=40), and ≤ 161 ms with 100 ms stalls (H=150 clean, H=200 clean).
- Under jank, hop p99 grows to the jank length (16 ms) or the stall length (about 100 ms) because the shell main thread routes every hop. Render-ahead H absorbs it.
- Shell main thread at 24 frames and depth 2 is 7.5 to 7.9 % (about 2.2 % per 750 extra hops/s).
- The 32-channel cap is real for the shell sink: the 33rd device's channel fails (`channel limit reached`) and that chain goes silent. Shard sinks or add a host endpoint upstream.
- The 32-event prelude buffer never triggered. It only bites if a device delays `ch.on`; gate streaming on a ready message.
- Live lane: feasible thanks to the absolute-position ring. Estimated 5 to 25 ms depending on jank. It needs device and FX state rollback plus a SAB `max()` frontier fix, and was not measured.
