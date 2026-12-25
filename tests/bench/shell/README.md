# macOS desktop shell comparison

**Keep Electron as the compatibility host** for the existing studio and its NIP-5D Web projection guests. The Rust shell roughly halved resident memory. At 64 modules it used twice the CPU and missed startup deadlines on every run. The Rust shell experiment is excluded from production builds.

## What changed in this comparison

Both applications used the [same reference commit](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21). We matched all 184 studio files and the Rust audio helper byte for byte before and after the measurements. The router remained on the main thread. This isolates the shell choice from the [router experiment](../router/README.md).

| Application | Runtime | Local application size |
| --- | --- | ---: |
| Packaged desktop reference | [Electron 45.7.0](https://releases.electronjs.org/release/v45.7.0) with Chromium 156.0.8078.129 | 266.13 MiB |
| Experimental Rust shell | [Tauri 2.13.1](https://v2.tauri.app/release/tauri/v2.13.1/) with [Wry 0.58.2](https://docs.rs/wry/0.58.2/wry/) and system WKWebView | 12.55 MiB |

Sizes sum regular files in each local arm64 application and exclude symlinks. The locally signed, ad hoc proof embeds compressed assets, relies on the OS webview and omits several desktop integrations. Its size is a lower bound. It was never distributed. This repository records [the measurements](results.json) and method. The one-off shell and its harness are outside the build and test suites.

## Playback results

E denotes Electron. T denotes Tauri with the direct WebKit transport, labeled WK direct below. The order was E T T E E T at 16 modules, then T E E T T E at 64. One Tauri binary invoke control followed at each size. The performance numbers are medians within each row. Fractions count successful starts, steady intervals including drain, and complete runs.

| Path and modules | Startup | Steady | Complete | CPU % | RSS MiB | Reply p99 ms | UI delay p99 ms | Margin p05 ms | Studio UI target Hz |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Electron 16 | 3/3 | 3/3 | 3/3 | 33.6 | 915.3 | 1.8 | 1.6 | 42.7 | 60 |
| WK direct 16 | 3/3 | 3/3 | 3/3 | 55.6 | 429.9 | 4.0 | 1.0 | 42.7 | 60 |
| Tauri binary 16 | 1/1 | 1/1 | 1/1 | 58.9 | 428.3 | 4.0 | 4.0 | 42.7 | 60 |
| Electron 64 | 3/3 | 3/3 | 3/3 | 113.6 | 1267.2 | 6.1 | 1.5 | 42.7 | 30/60 |
| WK direct 64 | 0/3 | 2/3 | 0/3 | 231.1 | 656.3 | 19.0 | 6.0 | 42.7 | 15 |
| Tauri binary 64 | 0/1 | 0/1 | 0/1 | 222.5 | 671.1 | 47.0 | 6.0 | 21.3 | 15 |

| Path and modules | Launch to 16 ready ms | Page to 16 ready ms | 64 mount ms | Callback max µs | Other CPU % | Animation callbacks/s | All replies | Open counters |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Electron 16 | 471 | 298 | – | 83 | 121.0 | – | 3/3 | 3/3 |
| WK direct 16 | 535 | 330 | – | 46 | 122.2 | – | 3/3 | 3/3 |
| Tauri binary 16 | 528 | 320 | – | 40 | 84.5 | – | 1/1 | 1/1 |
| Electron 64 | 470 | 290 | 835 | 233 | 111.3 | 120.0 | 3/3 | 3/3 |
| WK direct 64 | 533 | 331 | 1007 | 76 | 93.7 | 119.7 | 3/3 | 3/3 |
| Tauri binary 64 | 540 | 335 | 1061 | 139 | 89.1 | 119.6 | 1/1 | 1/1 |

The next table retains individual trial outcomes in execution order. Each count sequence follows its own arm. The callback column counts over-budget native callbacks during steady playback.

| Path and modules | Startup XRUNs | Startup late | Steady XRUNs | Steady late | Late PCM replies | Callback overruns |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Electron 16 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| WK direct 16 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| Tauri binary 16 | 0 | 0 | 0 | 0 | 0 | 0 |
| Electron 64 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| WK direct 64 | 6 / 32 / 46 | 6 / 32 / 19 | 0 / 0 / 56 | 0 / 0 / 21 | 0 / 0 / 8 | 0 / 0 / 0 |
| Tauri binary 64 | 14 | 11 | 702 | 245 | 54 | 0 |

At 16 and 64 modules respectively, the direct WebKit path used 1.65× and 2.03× as much CPU, 53.0% less and 48.2% less summed RSS, and 2.22× and 3.11× the guest reply p99 of Chromium. All three direct WebKit trials at 64 modules missed startup deadlines. Two recovered for steady playback. All three Chromium runs stayed clean through startup and drain. The lower WebKit RSS came with a higher CPU cost and a lower studio refresh target.

## Method and limits

- The 14 playback trials ran serially on one Apple M4 Max running macOS 15.6 arm64. Both windows stayed hidden at 1440 × 900. The native helper ran its simulated clock at 48 kHz, with 128-frame callbacks, 512-frame blocks and a 40 ms lock. No real output, microphone, MIDI or USB devices were accessed. These observations cannot establish physical latency or performance on another OS.
- The [desktop probe](../../../apps/desktop/test/benchmark.mjs) exercised eight demo tracks and 16 modules after a 5 s warmup. The [capacity sweep](../sweep/sweep.mjs) built 32 tracks with 32 effects, waited for all 64 frames and allowed 2 s of playback before measurement. Each run measured 20 s plus a drain. Both hosts used the same layout at each size, guest route, DSP quality and clock target.
- Hidden Chromium retained its normal background scheduling. Stock hidden WKWebView delivered no animation callbacks in the smoke check, even with its [inactive scheduling policy](https://developer.apple.com/documentation/webkit/wkpreferences/inactiveschedulingpolicy-swift.property) set to None. Both measured WK paths used a trusted top-frame timer adapter and a [native display link](https://developer.apple.com/documentation/quartzcore/cadisplaylink/preferredframeraterange) requesting 120 Hz. The mixer remained the sole audio clock. Animation callbacks measure redraw opportunities. The studio independently adjusted its transport refresh target under load. Visible compositor performance remains unmeasured.
- The direct WebKit path batched PCM with a bounded queue and used a [WebKit script handler with reply](https://developer.apple.com/documentation/webkit/wkscriptmessagehandlerwithreply) with base64 payloads, a per-launch grant and a main-frame check. The binary control used Tauri's invoke transport. Neither exposed the mixer to guests.
- CPU is the change in process time over elapsed time, where 100% is one logical core. RSS sums resident memory at the end of playback and can double count shared pages. Samples include the app, helper and subprocesses. For WK they include three new WebKit system processes, checked for stable membership and exit. Other CPU estimates concurrent work by long-lived processes. Launch time includes automation attachment for Chromium. Page-ready time starts at the browser time origin. Both stop at the initial 16 streaming modules. Mount time starts when the sweep begins building 64 modules. Caches were not cleared.
- XRUNs count ring starvation events. One stall can affect many rings. Late blocks arrived too late at the native mixer. Clean playback requires open counters, complete in-budget native callback observations, the requested clock and workload, and no loss, missing replies or late audio through drain. The [desktop assessment](../../../apps/desktop/test/benchmark-assessment.mjs), [clock checks](../sweep/clock-proof.mjs) and [native timing checks](../sweep/native-timing.mjs) supply those criteria. At 16 modules the startup check conservatively assigns any earlier native loss to startup.

## Additional compatibility checks

These separate smoke checks used synthetic data. They cover interactions and stored data.

| Check | Observation |
| --- | --- |
| Keyboard, playback and export | Both hosts switched views, undid tempo edits and started and stopped playback. Repeated scene exports matched byte for byte at 17,140,404 bytes. WK required the timer adapter. |
| Guest isolation | A disposable guest had opaque origin, no direct host API access and denied parent, storage and fetch attempts on both hosts. |
| Display | Both exposed 388 controls. In the first 20 timeline regions Chromium filled all 20 label backgrounds. WK filled none to the full inner width. WK also reserved 10 px for its scrollbar, shortening each of eight lanes by 1.25 px. |
| Existing desktop data | Copying a synthetic Chromium profile to the same loopback origin exposed no databases or settings in WK. A separate logical transfer preserved the project, version, settings, guest and sample data across two restarts. A production converter and rollback path would still be needed. |
| Input and controllers | Both passed simulated device switching, capture denial and acceptance, 20 synthetic MIDI Learn checks and all three virtual Push surfaces. WK had no Web MIDI or WebUSB. Ordinary desktop keyboard notes use the Rust path. Physical controllers remain untested. |
