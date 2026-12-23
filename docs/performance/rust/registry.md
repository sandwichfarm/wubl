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
