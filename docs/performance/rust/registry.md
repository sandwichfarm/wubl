# Loading the built-in instruments

The browser needs all 50 built-in modules on the first offline visit. One instrument accounts for most of the registry. Torus ships a physics engine as a base64 string inside its standalone HTML. The string contains 4,109,472 characters. Gzip on that text uses 1,611,681 bytes. Compressing the original binary first and then storing it as base64 gives 1,558,276 characters. The same HTTP compression then takes about 1.18 MB.

The [builder](../../../scripts/device-registry.ts) checks that the original spelling survives a round trip and skips small or unprofitable cases. The [studio](../../../apps/studio/src/embedded-wasm.ts) restores packed literals once, while loading the registry. The original HTML and hash remain available before the first frame mounts. This keeps first use off the playback path and lets Workbench read the original module while disconnected.

[DecompressionStream](https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream) handles gzip in current browsers. Older engines can use the copy of fflate already shipped with the song reader. This path limits the output to the original length and checks the gzip CRC. If typed arrays lack [native base64 encoding](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array/toBase64), [FileReader](https://developer.mozilla.org/en-US/docs/Web/API/FileReader/readAsDataURL) supplies the same bytes in a data URL. These operations do not make a network request.

## Why the registry loads at startup

Packing the large binary before base64 encoding cut its transfer cost. Restoring it before the device registry becomes available keeps playback, recovery and Workbench synchronous wherever they already use the original HTML. An on-demand decoder would put the cost on the first clip that uses Torus.

The selected layout groups initial libraries and shared code while keeping the device registry and the audio warmup independent. The built Studio directory matched the selected experiment byte for byte. The first three pairs per engine ran under high load, so we repeated the comparison on AC power with 14 pairs per condition. Across the 84 repeat pairs, the selected layout reached 16 streaming modules first in 65. All six median differences favored it. On local delivery the gains were 13.2 ms in Chromium, 14 ms in Firefox and 17.5 ms in WebKit. The [release comparison](startup.md) uses the original application as the baseline.

## Registry experiments

Each cell gives the median of four reads in milliseconds, followed by one read with the typed-array base64 methods removed. The measurements combine the time spent loading and preparing the registry with the time to read the HTML after disconnecting. All 5,250 offline hash comparisons matched, including a separate repeat with the early module. The first prototypes used a JavaScript loop when the base64 methods were unavailable. FileReader performed better in that case.

| Registry load + read | Chromium | Firefox | WebKit |
| --- | ---: | ---: | ---: |
| Original literal | 33.2 / 33.5 | 34.5 / 36.0 | 20.0 / 21.0 |
| On demand | 28.4 / 74.1 | 34.5 / 70.0 | 20.5 / 28.0 |
| Synchronous JS | 40.7 / 81.7 | 48.0 / 83.0 | 55.0 / 64.0 |
| Module evaluation | 22.3 / 68.6 | 32.5 / 70.0 | 18.0 / 28.0 |
| Project loading | 29.4 / 72.0 | 32.5 / 69.0 | 18.0 / 27.0 |
| FileReader | 25.5 / 28.5 | 43.0 / 44.0 | 20.0 / 22.0 |

## From navigation to 16 streaming modules

The [startup runner](../../../tests/bench/sweep/cold-studio.mjs) compares the port at [0e1f774](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) with experimental builds using the same Rust engine. Each cell gives the median paired change in milliseconds and the number of faster pairs in parentheses. A negative change is faster. “Added ms” is a delay on each Wasm response alone.

- The first four variants tested restoring on module evaluation, during project loading, at first use or with a synchronous JavaScript decoder. Waiting for first use can delay a cold Torus launch. The synchronous version added 36 ms on WebKit in the pilot.
- The next four tested scheduling and browser APIs. The two bundled builds included the compatibility decoder. One Chromium visit in the earlier trials had made 69 requests when it became playable, before all background files arrived. These counts can differ from [visits measured at idle](startup.md).
- Grouping the scripts exposed a cycle. The Wasm bindings called an inline function in the Studio chunk. That chunk depended on the same bindings. Nine launches failed before audio started. Keeping the generated function with the bindings broke the cycle. All 36 subsequent checks of the candidate layouts started 16 modules, advanced the output clock and read Torus offline.
- The final trials used [Rolldown's initial-module tag](https://rolldown.rs/reference/TypeAlias.CodeSplittingGroup) to vary how the same initial modules travel. The seven layouts with the checksum fallback contained the same 849 modules. An eighth grouping with a circular import was discarded before timing. The table keeps the failures from the earlier experiment.

| Variant | Added ms | Pairs per engine | Chromium Δ | Firefox Δ | WebKit Δ |
| --- | ---: | ---: | ---: | ---: | ---: |
| Module evaluation | 0 | 3 | −6.1 (2) | +4.0 (0) | −3.0 (2) |
| Project loading | 0 | 3 | +17.8 (1) | −49.0 (2) | +10.0 (1) |
| On demand | 0 | 3 | −17.4 (3) | +22.0 (1) | −9.0 (3) |
| Synchronous JS | 0 | 3 | +10.1 (0) | −4.0 (2) | +36.0 (0) |
| Early module | 0 | 7 | −4.1 (4) | −3.0 (5) | −6.0 (5) |
| Early module | 100 | 7 | −14.1 (7) | +2.0 (3) | +4.0 (2) |
| FileReader | 0 | 7 | −3.9 (5) | −8.0 (5) | −5.0 (5) |
| FileReader | 100 | 7 | −0.2 (4) | +2.0 (3) | −7.0 (6) |
| Bundled, native first | 0 | 7 | −14.9 (6) | +24.0 (3) | 0.0 (2) |
| Bundled, native first | 100 | 7 | +0.6 (3) | +3.0 (3) | −5.0 (5) |
| Bundled with early start | 0 | 7 | −14.4 (7) | +21.0 (3) | +2.0 (2) |
| Bundled with early start | 100 | 7 | −1.1 (5) | −8.0 (4) | +3.0 (1) |
| Cyclic import | 0 | 3 | Failed 3 | Failed 3 | Failed 3 |
| Single Studio chunk | 0 | 7 | +57.5 (0) | +37.0 (2) | −4.0 (5) |
| Single Studio chunk | 100 | 7 | +67.4 (0) | +50.0 (0) | +8.0 (2) |
| Isolate Wasm glue | 0 | 7 | −11.0 (7) | +7.0 (3) | −2.0 (4) |
| Isolate Wasm glue | 100 | 7 | −6.1 (4) | −8.0 (4) | −7.0 (6) |
| Separate shared code | 0 | 7 | −1.3 (4) | −4.0 (4) | −16.0 (6) |
| Separate shared code | 100 | 7 | +18.7 (0) | −59.0 (5) | −4.0 (4) |
| Separate registry | 0 | 7 | +20.3 (0) | −2.0 (4) | −16.0 (7) |
| Separate registry | 100 | 7 | +32.6 (0) | 0.0 (3) | −5.0 (4) |
| Svelte and shared code | 0 | 3 | −11.8 (2) | −10.0 (2) | −26.0 (3) |
| Svelte and shared code | 100 | 3 | +2.6 (1) | −2.0 (2) | −21.0 (2) |
| Shared code with CRC fallback | 0 | 3 | −3.5 (2) | +7.0 (1) | −34.0 (3) |
| Shared code with CRC fallback | 100 | 3 | +18.4 (0) | −25.0 (2) | −2.0 (2) |
| Libraries only | 0 | 3 | −4.0 (3) | 0.0 (1) | −7.0 (2) |
| Libraries only | 100 | 3 | −13.5 (2) | +76.0 (0) | +9.0 (1) |
| Registry alone | 0 | 3 | −13.4 (3) | −21.0 (2) | +7.0 (0) |
| Registry alone | 100 | 3 | −21.2 (3) | +13.0 (0) | −12.0 (2) |
| Shared by three entries | 0 | 3 | −15.9 (2) | −2.0 (2) | −5.0 (2) |
| Shared by three entries | 100 | 3 | +1.0 (0) | −25.0 (3) | −16.0 (3) |
| Libraries and shared code | 0 | 3 | −5.1 (2) | −2.0 (2) | −28.0 (2) |
| Libraries and shared code | 100 | 3 | −20.1 (3) | −10.0 (2) | −16.0 (2) |
| Libraries and shared code, repeat | 0 | 14 | −13.2 (11) | −14.0 (9) | −17.5 (12) |
| Libraries and shared code, repeat | 100 | 14 | −4.7 (12) | −27.5 (9) | −13.5 (12) |

[Raw readings](runs/packing.json.gz) include every visit, failed launches, module digests, request counts and the recorded power and load samples. The initial layout trials ran while the machine was also doing other work. The release comparison uses the [actual packaged assets](startup.md), with both arms launched in fresh browsers.

## Earlier registry comparison

The [browser method](startup.md) is the same for this earlier build. Measurements below cover the packed registry before the later audio and rendering changes.

The [packing trials](registry.md) compare how the browser loads built-in instruments. [Run conditions](conditions.md) accompany the measurements.

[7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) is first. [d9908f7](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479) is second. Changes are medians of the seven paired differences, which can differ from subtracting the two medians.

| Browser | Local 16 ready | Δ ms | Delayed 16 ready | Δ ms |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 389.6 / 386.9 | −2.3 | 389.0 / 438.3 | +49.2 |
| Firefox | 706.0 / 688.0 | −37.0 | 733.0 / 706.0 | −24.0 |
| WebKit | 348.0 / 363.0 | +9.0 | 366.0 / 373.0 | −1.0 |

The [six signed-out visits](runs/registry-idle.json.gz) requested 68 files on the reference and 26 on the port in all three browsers. The assets totaled 10,467,174 and 8,634,726 bytes respectively. Summing each file compressed independently at gzip level 9 gives 3,644,424 and 3,422,442 bytes, a change of -221,982 bytes or -6.09%. The two Wasm files account for 225,693 compressed bytes. The browser opened the sign-in dialog offline in all three port trials.

### Local files

[All 42 observations](runs/registry-cold-0.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 290.1 / 277.3 | 286–335 / 271–285 | 389.6 / 386.9 | 372–432 / 372–388 |
| Firefox 159.0 | 422.0 / 374.0 | 383–459 / 362–399 | 706.0 / 688.0 | 655–760 / 663–713 |
| WebKit 27.2 | 208.0 / 231.0 | 206–242 / 206–235 | 348.0 / 363.0 | 340–408 / 355–380 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 11.9 | — / 11.9 | — / 0.0 | — / 12.4 |
| Firefox 159.0 | — / 121.4 | — / 121.4 | — / 0.0 | — / 121.5 |
| WebKit 27.2 | — / 13.7 | — / 13.7 | — / 0.0 | — / 13.9 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −61.5 · −3.7 · −21.8 · −12.9 · −14.1 · −3.4 · −12.8 | −58.0 · +1.7 · −17.9 · −4.1 · −0.4 · −1.6 · −2.3 |
| Firefox 159.0 | −42 · −70 · −39 · −36 · +16 · −97 · −48 | −27 · −49 · −37 · +9 · +58 · −97 · −42 |
| WebKit 27.2 | −7 · +2 · +25 · +21 · 0 · +23 · +23 | −28 · +35 · 0 · −3 · +27 · +13 · +9 |

</details>

### With a 100 ms delay per Wasm response

[All 42 observations](runs/registry-cold-100.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 297.3 / 334.0 | 288–302 / 325–342 | 389.0 / 438.3 | 383–402 / 431–453 |
| Firefox 159.0 | 430.0 / 384.0 | 382–464 / 362–414 | 733.0 / 706.0 | 641–773 / 682–733 |
| WebKit 27.2 | 215.0 / 242.0 | 206–218 / 232–247 | 366.0 / 373.0 | 347–396 / 351–382 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 12.9 | — / 12.9 | — / 0.0 | — / 13.7 |
| Firefox 159.0 | — / 126.2 | — / 126.2 | — / 0.0 | — / 126.2 |
| WebKit 27.2 | — / 14.4 | — / 14.4 | — / 0.0 | — / 14.5 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +26.8 · +48.5 · +31.2 · +34.3 · +39.7 · +41.0 · +35.0 | +47.8 · +56 · +46.8 · +44.5 · +49.8 · +51.3 · +49.2 |
| Firefox 159.0 | −20 · −76 · −35 · −39 · −46 · −81 · −36 | +41 · −58 · −10 · −5 · −24 · −61 · −34 |
| WebKit 27.2 | +28 · +26 · +32 · +26 · +27 · +32 · +26 | −5 · +11 · −4 · −16 · +3 · −1 · +26 |

</details>

## Compressed visits

The port reached 16 streaming modules first in all 21 pairs. Median paired savings were 18.6, 97.7 and 354.1 ms as the connection slowed. The separate 100 ms delay on Wasm alone still cost Chromium 49.2 ms.

The [fixture](../../../tests/bench/sweep/README.md) serves the original and the port with HTML, scripts, styles, SVG and Wasm compressed ahead of time. Chromium applies [one download rule](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-emulateNetworkConditionsByRule) to the page. The delay sets a minimum time to response headers. A fresh browser with the service worker disabled opens each build. Order alternates each pair. The simulated connection omits DNS, TLS and server work.

Each time is a median over seven visits, original / port. The paired change compares time to 16 streaming modules with a running AudioWorklet. The file host counts requests served by the measurement cutoff, including worker traffic that can be absent from the page connection report. Background requests can still be in flight when audio starts. The request counts can differ from a visit left idle. Each row links to the fourteen individual visits.

| Download | Header delay | UI ms | 16 ready ms | Paired Δ ms | Port faster |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 Mbit/s | 10 ms | 558.6 / 538.6 | 652.2 / 635.5 | −18.6 | 7/7 |
| 20 Mbit/s | 40 ms | 1757.2 / 1647.9 | 1851.7 / 1752.4 | −97.7 | 7/7 |
| 5 Mbit/s | 100 ms | 6041.0 / 5674.5 | 6183.1 / 5822.5 | −354.1 | 7/7 |

| Pair data | Requests | Matched by rule | Gzip | 16 ready range, ms |
| --- | ---: | ---: | ---: | ---: |
| [100 Mbit/s](runs/visit-100.jsonl.gz) | 68 / 26 | 67 / 25 | 61 / 13–19 | 635–697.9 / 633.2–640.4 |
| [20 Mbit/s](runs/visit-20.jsonl.gz) | 66–67 / 26 | 65–66 / 25 | 53–54 / 14 | 1836.7–1854.6 / 1740.3–1756.8 |
| [5 Mbit/s](runs/visit-5.jsonl.gz) | 61 / 21 | 60 / 20 | 53 / 13 | 6168.3–6187.4 / 5819.1–5839.3 |

Use the two Studio distribution paths as `a` and `b`.

```sh
for link in 100,10 20,40 5,100
do
  TRIALS=7 COLD_DOWN_MBPS="${link%,*}" COLD_LATENCY_MS="${link#*,}" WUBL_ENGINES=chromium \
    node tests/bench/sweep/cold-studio.mjs "$a" "$b" "test-results/sweep/visit-${link%,*}.jsonl" --link
done
```
