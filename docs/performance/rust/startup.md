# Cold studio startup

The release and [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) both load from static files. On each browser we measured the complete visit to 16 playable modules, then repeated the comparison with 100 ms added to each Wasm response. The port loads the engine and mixer together. Both run locally.

In each comparison the [same runner](../../../tests/bench/sweep/cold-studio.mjs) opened 42 fresh, headless browser processes on an Apple M4 Max running macOS 15.6. Each engine ran seven pairs, alternating order. A static file host served the studio at `/app/`. The runner refused requests outside that origin, disabled service workers, intercepted Wasm requests on both arms and used muted Web Audio.

Values read **first / second** in milliseconds. “Context” is the first observation of the studio audio context. “16 ready” includes the simulated keystroke, 16 streaming modules and an advancing frame clock. Both start at page navigation. The request table measures elapsed time at the Playwright router on the host. Its clock starts just before navigation. Subtracting these measurements from the page clock would mix two different origins.

Each duration is a median with a separate minimum and maximum. The expandable table contains every signed paired change, second minus first. Browser startup, physical output latency and repeat visits with a populated browser cache are outside this experiment. [Reproduction steps](../../../tests/bench/sweep/README.md#cold-browser-startup) use `TRIALS=7` for these results.

## Release and port comparison

The [packing trials](registry.md) compare how the browser loads built-in instruments. [Run conditions](conditions.md) accompany the measurements.

[7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) is first. [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) is second. Changes are medians of the seven paired differences, which can differ from subtracting the two medians.

| Browser | Local 16 ready | Δ ms | Delayed 16 ready | Δ ms |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 370.8 / 373.0 | +0.1 | 371.0 / 423.3 | +50.7 |
| Firefox | 692.0 / 670.0 | −22.0 | 697.0 / 659.0 | −35.0 |
| WebKit | 346.0 / 357.0 | +6.0 | 354.0 / 361.0 | +5.0 |

The [six signed-out visits](runs/release-idle.json.gz) requested 68 files on the reference and 26 on the port in all three browsers. The assets totaled 10,467,174 and 8,686,404 bytes respectively. Summing each file compressed independently at gzip level 9 gives 3,644,424 and 3,432,006 bytes, a change of -212,418 bytes or -5.83%. The two Wasm files account for 225,693 compressed bytes. The browser opened the sign-in dialog offline in all three port trials.

### Local files

[All 42 observations](runs/release-cold-0.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 275.6 / 264.6 | 272–287 / 263–270 | 370.8 / 373.0 | 357–375 / 369–376 |
| Firefox 159.0 | 406.0 / 358.0 | 375–457 / 349–374 | 692.0 / 670.0 | 640–751 / 628–677 |
| WebKit 27.2 | 205.0 / 230.0 | 204–247 / 228–231 | 346.0 / 357.0 | 331–395 / 352–364 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 12.1 | — / 12.1 | — / 0.0 | — / 12.4 |
| Firefox 159.0 | — / 107.8 | — / 107.8 | — / 0.0 | — / 108.5 |
| WebKit 27.2 | — / 13.7 | — / 13.7 | — / 0.0 | — / 14.1 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −22.0 · −11.4 · −3.3 · −7.5 · −8.8 · −8.1 · −14.2 | +1.4 · +0.1 · +17.6 · +16.8 · −1.4 · −1.6 · −0.9 |
| Firefox 159.0 | −108 · −36 · −24 · −17 · −43 · −50 · −56 | −123 · −22 · −5 · +17 · −27 · −6 · −67 |
| WebKit 27.2 | −18 · +22 · +21 · +25 · +26 · +26 · +26 | −40 · +6 · +19 · +19 · +1 · +28 · +3 |

</details>

### With a 100 ms delay per Wasm response

[All 42 observations](runs/release-cold-100.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 277.2 / 315.3 | 274–286 / 313–321 | 371.0 / 423.3 | 355–375 / 421–425 |
| Firefox 159.0 | 411.0 / 356.0 | 397–435 / 348–362 | 697.0 / 659.0 | 690–733 / 647–684 |
| WebKit 27.2 | 205.0 / 234.0 | 204–208 / 233–238 | 354.0 / 361.0 | 334–365 / 359–365 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 9.8 | — / 9.8 | — / 0.0 | — / 10.1 |
| Firefox 159.0 | — / 109.2 | — / 109.2 | — / 0.0 | — / 109.3 |
| WebKit 27.2 | — / 13.5 | — / 13.5 | — / 0.0 | — / 13.6 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +28.1 · +39.5 · +38.8 · +41.1 · +32.3 · +45.0 · +35.6 | +50.0 · +67.9 · +49.5 · +49.9 · +66.1 · +50.7 · +52.3 |
| Firefox 159.0 | −54 · −58 · −50 · −55 · −87 · −72 · −44 | −34 · −39 · −50 · −35 · −75 · −19 · −13 |
| WebKit 27.2 | +26 · +28 · +34 · +30 · +27 · +29 · +31 | +10 · +25 · −1 · +22 · +5 · +2 · +3 |

</details>

See also the [earlier measurements on d9908f7](registry.md#earlier-registry-comparison).

## Compressed visits

The port reached 16 streaming modules sooner in 20 of 21 pairs. On the fastest link the paired median gain was 2.9 ms and one visit was 4.7 ms slower. The paired median gain rose to 94.2 ms at 20 Mbit/s and 347.5 ms at 5 Mbit/s.

The [fixture](../../../tests/bench/sweep/README.md) serves the original and the port with HTML, scripts, styles, SVG and Wasm compressed ahead of time. Chromium applies [one download rule](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-emulateNetworkConditionsByRule) to the page. The delay sets a minimum time to response headers. A fresh browser with the service worker disabled opens each build. Order alternates each pair. The simulated connection omits DNS, TLS and server work.

Each time is a median over seven visits, original / port. The paired change compares time to 16 streaming modules with a running AudioWorklet. The file host counts requests served by the measurement cutoff, including worker traffic that can be absent from the page connection report. Background requests can still be in flight when audio starts. The request counts can differ from a visit left idle. Each row links to the fourteen individual visits.

| Download | Header delay | UI ms | 16 ready ms | Paired Δ ms | Port faster |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 Mbit/s | 10 ms | 554.8 / 535.9 | 639.2 / 634.7 | −2.9 | 6/7 |
| 20 Mbit/s | 40 ms | 1750.3 / 1648.1 | 1841.0 / 1751.1 | −94.2 | 7/7 |
| 5 Mbit/s | 100 ms | 6036.4 / 5687.4 | 6187.9 / 5840.4 | −347.5 | 7/7 |

| Pair data | Requests | Matched by rule | Gzip | 16 ready range, ms |
| --- | ---: | ---: | ---: | ---: |
| [100 Mbit/s](runs/release-visit-100.jsonl.gz) | 66–68 / 26 | 65–67 / 25 | 53–61 / 19 | 634.2–652.6 / 621.9–638.9 |
| [20 Mbit/s](runs/release-visit-20.jsonl.gz) | 67–68 / 26 | 66–67 / 25 | 54–56 / 14 | 1838.1–1855.8 / 1741.8–1762.2 |
| [5 Mbit/s](runs/release-visit-5.jsonl.gz) | 61 / 21 | 60 / 20 | 53 / 13 | 6186.3–6190.1 / 5834.3–5855.5 |

Use the two Studio distribution paths as `a` and `b`.

```sh
for link in 100,10 20,40 5,100
do
  TRIALS=7 COLD_DOWN_MBPS="${link%,*}" COLD_LATENCY_MS="${link#*,}" WUBL_ENGINES=chromium \
    node tests/bench/sweep/cold-studio.mjs "$a" "$b" "test-results/sweep/visit-${link%,*}.jsonl" --link
done
```

## Initial document comparison

These visits ran [on battery](conditions.md#initial-visits-and-publishing) with low power mode off.

[7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) is first. [0e1f774](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) is second. Changes are medians of the seven paired differences, which can differ from subtracting the two medians.

| Browser | Local 16 ready | Δ ms | Delayed 16 ready | Δ ms |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 403.1 / 400.3 | +1.0 | 392.1 / 452.3 | +49.0 |
| Firefox | 644.0 / 649.0 | +3.0 | 644.0 / 650.0 | −8.0 |
| WebKit | 360.0 / 388.0 | +21.0 | 375.0 / 394.0 | +22.0 |

The [six signed-out visits](runs/document-idle.json.gz) requested 68 files on the reference and 71 on the port in all three browsers. The assets totaled 10,467,174 and 11,199,723 bytes respectively. Summing each file compressed independently at gzip level 9 gives 3,644,424 and 3,873,764 bytes, a change of 229,340 bytes or 6.29%. The two Wasm files account for 225,693 compressed bytes. The browser opened the sign-in dialog offline in all three port trials.

### Local files

[All 42 observations](runs/document-cold-0.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 293.9 / 299.6 | 288–306 / 294–305 | 403.1 / 400.3 | 386–406 / 388–408 |
| Firefox 159.0 | 366.0 / 348.0 | 355–370 / 341–528 | 644.0 / 649.0 | 637–665 / 619–865 |
| WebKit 27.2 | 212.0 / 253.0 | 210–224 / 249–258 | 360.0 / 388.0 | 347–375 / 380–393 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 13.0 | — / 13.0 | — / 0.0 | — / 13.6 |
| Firefox 159.0 | — / 91.9 | — / 91.9 | — / 0.0 | — / 92.0 |
| WebKit 27.2 | — / 14.1 | — / 14.1 | — / 0.0 | — / 14.5 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −11.9 · +1.0 · +11.7 · +11.0 · +8.2 · +0.5 · +17.6 | −3.4 · +3.1 · −0.9 · +10.0 · +1.0 · −15.6 · +2.5 |
| Firefox 159.0 | −29 · −5 · −8 · −13 · +159 · −7 · −25 | −46 · +30 · +3 · +3 · +211 · +5 · +1 |
| WebKit 27.2 | +31 · +41 · +46 · +45 · +28 · +40 · +45 | +23 · +15 · +33 · +41 · +14 · +14 · +21 |

</details>

### With a 100 ms delay per Wasm response

[All 42 observations](runs/document-cold-100.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 298.4 / 339.0 | 290–310 / 327–346 | 392.1 / 452.3 | 388–407 / 437–455 |
| Firefox 159.0 | 367.0 / 349.0 | 357–373 / 344–362 | 644.0 / 650.0 | 628–662 / 615–663 |
| WebKit 27.2 | 216.0 / 257.0 | 212–222 / 251–260 | 375.0 / 394.0 | 348–380 / 377–402 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 14.2 | — / 14.2 | — / 0.0 | — / 14.8 |
| Firefox 159.0 | — / 91.6 | — / 91.6 | — / 0.0 | — / 91.6 |
| WebKit 27.2 | — / 14.2 | — / 14.2 | — / 0.0 | — / 14.3 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +25.8 · +50.3 · +42.0 · +42.8 · +27.6 · +55.8 · +36.8 | +49.0 · +63.2 · +65.8 · +47.6 · +34.5 · +63.9 · +32.7 |
| Firefox 159.0 | −25 · −24 · −9 · −16 · −14 · −18 · +5 | −29 · −8 · +29 · −34 · +28 · −16 · +21 |
| WebKit 27.2 | +31 · +44 · +42 · +41 · +44 · +46 · +35 | +3 · +34 · +40 · +18 · +22 · +24 · +19 |

</details>

## Earlier comparison before document fetches

[7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) is first. [bb03060](https://github.com/sandwichfarm/wubl/commit/bb030600ec9bb167107af28068043429177a3e6d) is second. Changes are medians of the seven paired differences, which can differ from subtracting the two medians.

| Browser | Local 16 ready | Δ ms | Delayed 16 ready | Δ ms |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 388.8 / 389.7 | +0.6 | 374.4 / 438.9 | +62.0 |
| Firefox | 617.0 / 645.0 | +25.0 | 628.0 / 737.0 | +107.0 |
| WebKit | 358.0 / 385.0 | +26.0 | 358.0 / 472.0 | +114.0 |

The [six signed-out visits](runs/port-idle.json.gz) requested 68 files on the reference and 71 on the port in all three browsers. The assets totaled 10,467,174 and 11,199,557 bytes respectively. Summing each file compressed independently at gzip level 9 gives 3,644,424 and 3,873,571 bytes, an increase of 229,147 bytes or 6.29%. The two Wasm files account for 225,693 of those additional bytes. The browser opened the sign-in dialog offline in all three port trials.

### Local files

[All 42 observations](runs/port-cold-0.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 291.1 / 291.1 | 281–320 / 287–301 | 388.8 / 389.7 | 373–411 / 386–406 |
| Firefox 159.0 | 358.0 / 347.0 | 339–387 / 336–374 | 617.0 / 645.0 | 607–651 / 629–649 |
| WebKit 27.2 | 212.0 / 253.0 | 208–224 / 249–255 | 358.0 / 385.0 | 355–376 / 384–395 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 19.5 | — / 19.5 | — / 0.0 | — / 21.0 |
| Firefox 159.0 | — / 114.5 | — / 114.5 | — / 0.0 | — / 114.9 |
| WebKit 27.2 | — / 110.2 | — / 110.2 | — / 0.0 | — / 110.5 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −32.6 · +9.5 · +3.8 · +6.7 · +0.1 · +10.3 · −2.4 | −21.8 · −3.0 · +1.8 · +18.5 · −0.3 · +33.2 · +0.6 |
| Firefox 159.0 | +8 · −16 · −11 · −40 · −7 · −3 · −15 | −4 · −13 · +32 · −1 · +29 · +37 · +25 |
| WebKit 27.2 | +29 · +40 · +43 · +38 · +42 · +38 · +47 | +22 · +26 · +36 · +28 · +9 · +24 · +38 |

</details>

### With a 100 ms delay per Wasm response

[All 42 observations](runs/port-cold-100.jsonl.gz)

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 286.3 / 335.0 | 284–296 / 332–338 | 374.4 / 438.9 | 372–390 / 436–440 |
| Firefox 159.0 | 356.0 / 441.0 | 352–364 / 365–447 | 628.0 / 737.0 | 600–649 / 635–749 |
| WebKit 27.2 | 211.0 / 342.0 | 210–213 / 341–346 | 358.0 / 472.0 | 342–377 / 471–475 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 20.2 | — / 20.2 | — / 0.0 | — / 20.2 |
| Firefox 159.0 | — / 113.2 | — / 113.2 | — / 0.0 | — / 113.3 |
| WebKit 27.2 | — / 110.7 | — / 110.7 | — / 0.0 | — / 110.8 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Δ Context | Δ 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +42.2 · +47.5 · +54.6 · +49.3 · +46.1 · +50.7 · +49.9 | +47.5 · +54.0 · +64.8 · +62.0 · +64.9 · +63.5 · +52.6 |
| Firefox 159.0 | +86 · +87 · +4 · +75 · +94 · +76 · +91 | +100 · +126 · +7 · +122 · +132 · +107 · +101 |
| WebKit 27.2 | +132 · +131 · +130 · +131 · +131 · +131 · +135 | +118 · +130 · +104 · +114 · +95 · +113 · +132 |

</details>

## Requesting the files during head parsing

The [84 visits with asynchronous module startup](#earlier-comparison-before-document-fetches) exposed a delay before the first Wasm request. In Firefox and WebKit the browser first asked for the bindings roughly 110 ms after the runner started navigation. The delay varied with the browser and the server. We compared three changes on local copies of [bb03060](https://github.com/sandwichfarm/wubl/commit/bb030600ec9bb167107af28068043429177a3e6d). They used the same Rust bytes. Each browser still had to initialize audio, stream all 16 devices and advance the output clock.

A preload hint for the engine caused WebKit to request that file twice. Inserting two preload links from a script caused WebKit to request both files twice. The third experiment used the browser’s own fetch promises in the head and consumed them in the module. Each engine then requested each file once. We ran seven more fresh pairs per browser and condition with this method.

| Browser | Local change to 16 ready | Faster pairs | Change with 100 ms delay per Wasm response | Faster pairs | First engine request, delayed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium | −0.2 ms | 5/7 | −2.3 ms | 4/7 | −9.7 ms |
| Firefox | +7 ms | 3/7 | −90 ms | 5/7 | −19.8 ms |
| WebKit | −3 ms | 5/7 | −90 ms | 7/7 | −96.9 ms |

The figures are median paired differences. Request times and readiness times have different clocks. The [102 measurements](runs/head-trials.jsonl.gz) retain the 18 exploratory visits and the 84 repeated comparisons. The host received the same number of requests in every repeated pair. The delayed test isolates the effect of Wasm delivery. Real delivery times depend on the network.

### The production change

We repeated the comparison with the built files from [bb03060](https://github.com/sandwichfarm/wubl/commit/bb030600ec9bb167107af28068043429177a3e6d) and [c355314](https://github.com/sandwichfarm/wubl/commit/c3553141821ab488c02980c3c9b6921040fa293e). Every pair used the same two Wasm binaries. Times show the median change to 16 streaming devices, with the number of faster pairs in parentheses. After Chromium took longer in the first local series we ran 14 more local pairs per browser.

| Browser | Local, first series | Local, second series | Local, pooled | 100 ms delay per Wasm response |
| --- | ---: | ---: | ---: | ---: |
| Chromium | +16.3 ms (1/7) | +1.6 ms (4/14) | +6.9 ms (5/21) | −1.9 ms (5/7) |
| Firefox | −2.0 ms (4/7) | −9.0 ms (8/14) | −2.0 ms (12/21) | −80.0 ms (7/7) |
| WebKit | +1.0 ms (3/7) | −0.5 ms (7/14) | +0.0 ms (10/21) | −91.0 ms (7/7) |

The local Chromium cost varied between series. Firefox and WebKit gained most when the Wasm responses took longer. All [168 sessions](runs/head-integrated.jsonl.gz) requested each Wasm file once and advanced the audio clock. At that point Chromium and Firefox had made 71 requests each and WebKit had made 65 in both builds. The earlier attempts with preload hints remain in the exploratory results.

The page starts these requests after its frame policy and path checks. We [interrupted the first request for each file](../../../tests/e2e/static-studio.mjs) in Chromium, Firefox and WebKit. The engine fetched its file again during initialization. The mixer failure surfaced through the existing Retry action. Each browser reloaded and streamed all 16 devices after retrying.

### Starting compilation sooner and lowering request priority

We tested two more changes to [c355314](https://github.com/sandwichfarm/wubl/commit/c3553141821ab488c02980c3c9b6921040fa293e). The first started streaming compilation when the engine response arrived. The second requested both Wasm assets at low priority to give the other scripts more bandwidth. Each trial changed one variable in a copy of the built HTML. Each browser requested the engine and mixer once.

| Change | Browser | Local change to 16 ready | Faster pairs | With 100 ms delay per Wasm response | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| Early compilation | Chromium | +16.7 ms | 2/5 | +0.3 ms | 2/5 |
| Early compilation | Firefox | +38.0 ms | 1/5 | +4.0 ms | 2/5 |
| Early compilation | WebKit | −8.0 ms | 3/5 | +2.0 ms | 0/5 |
| Low fetch priority | Chromium | +1.7 ms | 2/5 | +4.5 ms | 1/5 |
| Low fetch priority | Firefox | −16.0 ms | 3/5 | −22.0 ms | 4/5 |
| Low fetch priority | WebKit | 0 ms | 2/5 | +5.0 ms | 1/5 |

These are median paired differences from [120 visits](runs/compile-trials.jsonl.gz). Neither variant improved startup consistently. Low priority helped Firefox in four of five delayed pairs. Chromium and WebKit got slower in four of five each. The release keeps the early requests at the browser’s default priority and lets the existing loader compile the engine.

## Starting the mixer with the linked engine

After [linking the engine](linking.md), the Web mixer still waited for the application to initialize. Holding each Wasm response for 100 ms delayed the two downloads in sequence. The [static check](../../../tests/e2e/static-studio.mjs) now holds the first responses until both requests arrive. With the [previous build](https://github.com/sandwichfarm/wubl/commit/906ca79d8d1db8de7f948094adbe2d5139873083), only the mixer missed that deadline.

| Browser | Previous build, no delay | Previous build, 100 ms delay | Reference, no delay | Reference, 100 ms delay |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 399.9 | 572.6 | 373.9 | 373.5 |
| Firefox | 648 | 790 | 610 | 600 |
| WebKit | 373 | 470 | 357 | 353 |

These are median times to 16 ready in the [local](runs/sequential-cold-0.jsonl.gz) and [delayed](runs/sequential-cold-100.jsonl.gz) comparisons. The reference has no startup Wasm requests.

We compared three ways to start the mixer earlier. Each had seven fresh pairs per browser and condition against that previous build. The table shows the median **paired change** to 16 ready in milliseconds. Negative means faster. The two numbers in each cell are for local files and a 100 ms delay per Wasm response.

| Where the requests start | Chromium | Firefox | WebKit | Faster delayed pairs |
| --- | ---: | ---: | ---: | ---: |
| Independent mixer import | −0.3 / −88 | +13 / −57 | −2 / −2 | 19/21 |
| Both from an async module at the end of the head | −2.8 / −118.8 | +4 / −56 | −2 / −4 | 20/21 |
| Both immediately after the path correction | −12.9 / −132.7 | −1 / −63 | +1 / −9 | 21/21 |

The [selected module](../../../apps/studio/src/audio/prepare-wasm.ts) starts after the frame policy and the redirect from `/app` to `/app/`. The main script also imports it, so both paths use a single evaluation. The engine gets the response for streaming compilation. The mixer keeps its bytes in case the worklet cannot clone the compiled module. The first attempt is consumed once, so RETRY can fetch a fresh copy. A native bridge or a window below the minimum size skips mixer preparation. Audio still starts through the usual backend.

The [306 observations](runs/startup-trials.jsonl.gz) include 54 exploratory runs and 252 balanced runs. The `together` and `paired` prototypes grouped preparation with engine initialization and failed during construction in all six attempts. We kept those failures in the file. The three balanced comparisons above are `independent`, `async-fetch` and `early`. The chosen placement left the median request count unchanged in every browser and condition.

## First comparison with separate Rust modules

The first production Rust build with concurrent requests and stripped function names became playable later than the previous studio on a cold visit. The median time to 16 streaming modules rose by 25.8 ms on Chromium, 10 ms on Firefox and 67 ms on WebKit. Opening the engine files concurrently saved about 820 ms compared with waiting for each file in sequence when we deliberately added 100 ms to each request.

The first column in each pair is [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21). The second is [a156c42](https://github.com/sandwichfarm/wubl/commit/a156c42). Neither arm has any injected delay. The nine startup bindings take 309,894 bytes at gzip level 9 and the separate mixer takes another 19,582 bytes. The community bindings can start later. The signed publication reader stayed unloaded throughout this test. [42 raw observations](runs/cold.jsonl.gz).

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 297.8 / 308.9 | 292–305 / 305–312 | 395.0 / 420.8 | 386–404 / 404–424 |
| Firefox 159.0 | 378.0 / 376.0 | 361–582 / 347–477 | 648.0 / 658.0 | 611–904 / 620–758 |
| WebKit 27.2 | 213.0 / 275.0 | 210–221 / 273–279 | 360.0 / 427.0 | 344–377 / 410–435 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | — / 68.4 | — / 69.5 | — / 1.1 | — / 304.8 |
| Firefox 159.0 | — / 186.0 | — / 186.8 | — / 1.0 | — / 351.6 |
| WebKit 27.2 | — / 115.4 | — / 116.7 | — / 1.2 | — / 191.2 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Change in context | Change in 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +3.5 · +5.9 · +5.4 · +11.6 · +14.7 · +16.9 · +18.7 | +16.5 · +2.8 · +26.1 · +35.6 · +34.7 · +32.9 · +25.4 |
| Firefox 159.0 | +12 · −25 · +28 · −32 · −105 · −67 · +15 | +56 · −13 · +63 · −42 · −146 · −55 · +47 |
| WebKit 27.2 | +54 · +59 · +68 · +65 · +60 · +63 · +65 | +47 · +52 · +69 · +52 · +33 · +85 · +76 |

</details>

## Serial and concurrent Wasm startup

Both arms used the Rust application. The first build removed the custom Vite chunk groups. The second kept one independent ES module per engine binding. The fixture held each Wasm request for 100 ms. All requested Wasm assets had matching SHA-256 digests. The scratch directory for the serial build retained older hashed files. The request logs show that neither arm fetched those files. [42 raw observations](runs/parallel.jsonl.gz).

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 1,230.1 / 408.8 | 1,228–1,275 / 400–435 | 1,404.5 / 590.0 | 1,386–1,446 / 586–627 |
| Firefox 159.0 | 1,307.0 / 468.0 | 1,294–1,330 / 450–505 | 1,643.0 / 794.0 | 1,624–1,678 / 771–857 |
| WebKit 27.2 | 1,196.0 / 367.0 | 1,186–1,240 / 361–395 | 1,344.0 / 522.0 | 1,329–1,391 / 505–588 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 66.6 / 69.8 | 894.7 / 70.2 | 828.9 / 0.4 | 1,221.0 / 404.3 |
| Firefox 159.0 | 170.8 / 175.8 | 1,072.1 / 176.3 | 900.8 / 0.3 | 1,286.9 / 449.9 |
| WebKit 27.2 | 114.2 / 114.3 | 957.9 / 115.1 | 844.5 / 0.7 | 1,112.5 / 283.9 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Change in context | Change in 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −840.0 · −821.3 · −833.8 · −828.0 · −810.9 · −821.1 · −823.3 | −819.4 · −813.3 · −817.4 · −800.6 · −803.1 · −833.2 · −815.8 |
| Firefox 159.0 | −838 · −873 · −812 · −854 · −812 · −872 · −832 | −843 · −889 · −821 · −860 · −786 · −875 · −840 |
| WebKit 27.2 | −823 · −845 · −831 · −819 · −840 · −832 · −821 | −815 · −803 · −817 · −807 · −850 · −832 · −824 |

</details>

## Trying asynchronous scripts

We also kept the concurrent build and changed its nine engine preload links to asynchronous module scripts. Both variants requested each engine once. The result varied by browser with no added latency. Delaying each Wasm response made this change slower in Chromium and Firefox. We kept the preload links in that build. The linked engine above uses one small startup script.

## Module preload and async scripts with no delay

The first arm is the concurrent build. The second starts the same engine modules through async script tags. [42 raw observations](runs/async-0.jsonl.gz).

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 321.2 / 323.1 | 301–358 / 316–350 | 424.5 / 422.1 | 421–491 / 417–457 |
| Firefox 159.0 | 375.0 / 365.0 | 359–506 / 354–386 | 648.0 / 640.0 | 639–843 / 625–666 |
| WebKit 27.2 | 280.0 / 282.0 | 275–284 / 277–290 | 426.0 / 426.0 | 397–433 / 411–435 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 77.3 / 28.4 | 78.4 / 50.1 | 1.1 / 20.9 | 316.8 / 305.4 |
| Firefox 159.0 | 179.6 / 125.5 | 180.5 / 172.2 | 1.1 / 47.0 | 348.7 / 338.9 |
| WebKit 27.2 | 116.4 / 116.7 | 118.0 / 117.9 | 1.3 / 1.2 | 196.4 / 195.2 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Change in context | Change in 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | −39.5 · +7.3 · +14.8 · +1.9 · +15.2 · +6.8 · +9.6 | −58.9 · +1.9 · −0.2 · +1.3 · −2.9 · +1.2 · −34.5 |
| Firefox 159.0 | +2 · −21 · −120 · −17 · +15 · −4 · −25 | −8 · −29 · −180 · −22 · +27 · −16 · −35 |
| WebKit 27.2 | 0 · +14 · +1 · +2 · −1 · −2 · −1 | +5 · 0 · −3 · +14 · −11 · +3 · +10 |

</details>

## Module preload and async scripts with a 100 ms delay

The same comparison holds every Wasm response for 100 ms. [42 raw observations](runs/async-100.jsonl.gz).

| Browser | Context | Context range | 16 ready | Ready range |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 406.2 / 470.5 | 397–427 / 456–474 | 589.7 / 653.8 | 572–609 / 635–655 |
| Firefox 159.0 | 485.0 / 579.0 | 461–660 / 512–622 | 830.0 / 911.0 | 780–1,004 / 849–951 |
| WebKit 27.2 | 371.0 / 370.0 | 365–374 / 366–375 | 525.0 / 524.0 | 510–533 / 514–534 |

| Browser | First binding request | Last binding request | Request span | Mixer request |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 69.8 / 28.9 | 70.2 / 137.8 | 0.4 / 108.7 | 401.7 / 466.2 |
| Firefox 159.0 | 181.0 / 127.6 | 181.4 / 343.2 | 0.4 / 219.2 | 468.9 / 560.8 |
| WebKit 27.2 | 115.4 / 116.9 | 116.1 / 117.6 | 0.7 / 0.7 | 286.6 / 285.7 |

<details><summary>Each matched change in trial order, milliseconds</summary>

| Browser | Change in context | Change in 16 ready |
| --- | ---: | ---: |
| Chromium 159.0.8154.6 | +35.1 · +66.1 · +30.1 · +67.8 · +59.6 · +76.6 · +56.2 | +34.8 · +65.6 · +25.2 · +65.9 · +65.4 · +82.9 · +51.4 |
| Firefox 159.0 | +122 · +84 · +15 · +66 · +51 · −81 · +125 | +125 · +47 · −45 · +73 · +56 · −93 · +147 |
| WebKit 27.2 | 0 · −4 · −6 · +4 · −5 · +6 · −1 | +5 · −6 · +1 · +6 · −12 · +9 · −9 |

</details>

## Opening sign-in after the site goes offline

A signed-out visit prepares the sign-in menu when the browser is idle. Both the reference build and the earlier port still fetched an 80-byte JavaScript module on the first click. It re-exported the function that describes the sign-in choices. With no connection to the file host the dialog never populated. The studio now gets that function from the module it already loaded. The session factory supplies its own adapter list, namespace, storage and app identity, so loading the menu no longer pulls in the community binding.

The change saves **39,183 gzip bytes** on the first visit compared with the earlier port. Loading no sign-in code at idle would have saved 124,491 bytes, but the menu would then depend on six file requests. Songs can be played, edited and saved with no Nostr account. These measurements stop at the choice of sign-in method. A remote signer still needs a connection.

After the first load settled, we disconnected the file host and opened sign-in for the first time in fresh Chromium, Firefox and WebKit sessions. The [static check](../../../tests/e2e/static-studio.mjs) also exercises this on both deployment paths after rendering offline.

| Build | Unique files at idle | Bytes | Gzip | New requests on click with the host online | Browsers showing the choices offline |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Reference build](https://github.com/sandwichfarm/wubl/commit/7023da4) | 68 | 10,467,174 | 3,644,424 | 1 | 0/3 |
| [Port before this change](https://github.com/sandwichfarm/wubl/commit/b376c5d) | 74 | 11,296,017 | 3,912,732 | 1 | 0/3 |
| [Port with the menu prepared at idle](https://github.com/sandwichfarm/wubl/commit/906ca79) | 71 | 11,198,953 | 3,873,549 | 0 | 3/3 |

The following groups cover the signed-out visit in Chromium. Each size is a sum of gzip level 9 on the individual files that the page requested. An actual server can use a different compression level and cache policy.

| Signed-out visit | Reference gzip bytes | Port gzip bytes | Change |
| --- | ---: | ---: | ---: |
| Linked Rust engine | 0 | 206,111 | +206,111 |
| AudioWorklet mixer | 0 | 19,582 | +19,582 |
| Community Wasm | 0 | 0 | 0 |
| Publication Wasm | 0 | 0 | 0 |
| Embedded instruments and effects | 2,483,585 | 2,496,203 | +12,618 |
| All other requests | 1,160,839 | 1,151,653 | -9,186 |
| **Total** | **3,644,424** | **3,873,549** | **+229,125** |

For the timing comparison, keep the static host available. Wait for 16 devices, an idle turn where supported and two seconds of settling. Issue one click. Time from click capture to the first adapter in the DOM using a mutation observer. The delayed case adds 80 ms to each subsequent file response only. Rotate the build order over six runs per condition and reverse the condition order on alternate runs. These are elapsed times in headless Chromium on the same Mac, in milliseconds, shown as median (minimum–maximum).

| Build | Loopback | Delayed file responses |
| --- | ---: | ---: |
| Reference build | 59.4 (55.9–63.0) | 140.1 (138.7–141.7) |
| Port before this change | 59.8 (58.9–60.7) | 141.6 (139.8–144.9) |
| Port with the menu prepared at idle | 58.3 (56.8–60.3) | 58.4 (55.9–59.9) |

[All 63 observations](runs/sign-in.json.gz) include nine offline opens, 18 exploratory trials and 36 online opens from the three actual builds. Service workers were blocked. No external service supplied the menu.
