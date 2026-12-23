# How the browser loads the Rust engine

The [first comparison](startup.md) found slower cold starts on every browser after the port. Linking the nine main libraries together reduced the number of Wasm requests to one and removed eight separate memories from the page. The median change in time to 16 streaming starter modules was −19 ms on Chromium, −22 ms on Firefox and −34 ms on WebKit, compared with the nine-library port. This comparison measures a prototype. It does not establish parity with the original TypeScript studio.

## Size and placement

These are private build variations of [67e3256](https://github.com/sandwichfarm/wubl/commit/67e325646432d7c7f0f767dd5d5aa39b1d638df3). Each link unit re-exports its member crates. A Vite resolver sends each member's imports to the shared initializer. The AudioWorklet, account client and lazy publication verifier stay separate. Bytes use independent gzip level 9 on each file. The engine column sums its Wasm and named JS chunks. Changes elsewhere in the graph, including worker dependencies, affect the complete studio.

| Variant | Composition | Engine bytes | All files | Studio bytes | Studio gzip |
| --- | --- | ---: | ---: | ---: | ---: |
| Nine imports | Original port | 336,192 | 217 | 14,813,719 | 5,453,745 |
| Engine | One library with thin LTO | 217,556 | 200 | 14,729,363 | 5,366,296 |
| Fat | One library with full LTO | 214,126 | 200 | 14,703,593 | 5,362,856 |
| Timeline + studio | Four clock and rendering crates, five editing and signal crates | 240,643 | 202 | 14,737,906 | 5,381,944 |
| Planning + studio | Same, with samples still independent | 251,742 | 204 | 14,742,937 | 5,388,952 |
| Timeline + editor + busses | Four clock and rendering crates, three editing crates, two signal crates | 253,589 | 204 | 14,757,446 | 5,391,228 |

The clock and rendering group contains time, planner, sample and export. The editor group contains arrangement, edits and project. The other group contains routing and signal. Full LTO saved another 3,440 compressed bytes but failed to show a consistent startup advantage over thin LTO. The two- and three-group options reduced the time to the first audio context. The single thin LTO library improved median time to streaming in all three browsers and retained the ordinary release profile.

## Measurements

The [same cold runner](../../../tests/bench/sweep/cold-studio.mjs) used seven alternating pairs per browser on the same M4 Max. It checks a muted, advancing audio clock on a static page at `/app/`. Each comparison used separate browser processes. Durations are milliseconds, first / second, with the median paired change shown separately. Time to context and time to 16 streaming modules both start at navigation. All Wasm requests in the linking comparisons were distinct. No artificial server delay was applied.

The worker probe runs in an empty document with no primed engine. Each case posts two messages immediately, checks both replies and sends a third. The worker must receive its own Wasm. This worst case adds up to 7 ms to the median first reply with a single engine. It makes a second full download visible even when the studio would already have the compiled code.

## Linking comparisons with nine separate imports

Each table uses the nine-import port first and the indicated prototype second.

### engine-cold-0

[Every trial](runs/engine-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 316.2 / 301.8 | −14.4 | 422.5 / 407.9 | −19.0 |
| Firefox | 361.0 / 344.0 | −19.0 | 653.0 / 621.0 | −22.0 |
| WebKit | 278.0 / 256.0 | −26.0 | 422.0 / 379.0 | −34.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 305.8–331.6 / 294.1–318.7 | 419.8–441.2 / 401.7–421.8 | −29.0 · −17.7 · −39.5 · −21.3 · +2.0 · −19.0 · −5.2 |
| Firefox | 352.0–364.0 / 337.0–360.0 | 629.0–657.0 / 600.0–656.0 | +3.0 · −22.0 · −24.0 · −32.0 · −13.0 · −1.0 · −53.0 |
| WebKit | 272.0–301.0 / 244.0–262.0 | 411.0–447.0 / 377.0–398.0 | −52.0 · −44.0 · −34.0 · −33.0 · −29.0 · −36.0 · −34.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `e0e4902a711e1afab2e00547d1b210bcab5a75893520dd1355c263430ea3524c`

</details>

### fat-cold-0

[Every trial](runs/fat-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 308.8 / 300.2 | −7.6 | 406.8 / 403.9 | −3.9 |
| Firefox | 350.0 / 339.0 | −11.0 | 624.0 / 604.0 | −15.0 |
| WebKit | 273.0 / 251.0 | −24.0 | 420.0 / 390.0 | −33.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 304.4–323.3 / 295.6–302.6 | 405.1–434.4 / 401.2–405.5 | −2.6 · −16.3 · −15.1 · −1.5 · −3.6 · −3.9 · −30.5 |
| Firefox | 341.0–366.0 / 333.0–342.0 | 617.0–634.0 / 588.0–625.0 | −30.0 · −22.0 · −11.0 · −41.0 · −15.0 · −14.0 · −2.0 |
| WebKit | 269.0–281.0 / 245.0–253.0 | 407.0–428.0 / 373.0–398.0 | −17.0 · −37.0 · −36.0 · −30.0 · −47.0 · −27.0 · −33.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `cb7ce869f93cfa7710a219c6e15d799aac82a38250f224d5fe07ff175241c6cc`

</details>

### timeline-studio-cold-0

[Every trial](runs/timeline-studio-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 300.1 / 299.1 | −3.9 | 406.7 / 402.0 | −5.0 |
| Firefox | 348.0 / 343.0 | −3.0 | 616.0 / 628.0 | +14.0 |
| WebKit | 272.0 / 251.0 | −20.0 | 407.0 / 386.0 | −22.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 295.5–313.4 / 290.6–313.5 | 405.0–418.5 / 388.7–422.7 | −10.1 · −5.0 · +14.3 · +17.0 · −18.0 · −6.1 · −3.4 |
| Firefox | 344.0–364.0 / 334.0–360.0 | 604.0–633.0 / 605.0–642.0 | −22.0 · +14.0 · +35.0 · −14.0 · +22.0 · +17.0 · −2.0 |
| WebKit | 268.0–278.0 / 249.0–263.0 | 389.0–419.0 / 373.0–397.0 | −36.0 · −21.0 · −22.0 · −15.0 · −33.0 · −3.0 · −27.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `2b22550427a16f98f7aa35c1ca3cbe9b11b2fc72668909a8e48e82f331039c22`

</details>

### planning-studio-cold-0

[Every trial](runs/planning-studio-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 302.4 / 298.7 | −7.1 | 405.8 / 405.2 | −4.0 |
| Firefox | 349.0 / 344.0 | −1.0 | 620.0 / 615.0 | −17.0 |
| WebKit | 274.0 / 257.0 | −19.0 | 408.0 / 391.0 | −30.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 298.0–324.0 / 293.2–312.8 | 403.5–436.8 / 401.8–422.4 | −31.1 · +3.1 · −4.3 · −4.0 · −13.4 · +17.4 · −0.4 |
| Firefox | 340.0–357.0 / 341.0–359.0 | 594.0–641.0 / 601.0–644.0 | −17.0 · −26.0 · −22.0 · +9.0 · −19.0 · +2.0 · +50.0 |
| WebKit | 270.0–283.0 / 248.0–258.0 | 396.0–427.0 / 369.0–394.0 | −30.0 · −36.0 · −51.0 · −33.0 · −11.0 · −17.0 · −18.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `bb13f4f4bcfbe967e4f312f732ea348fcc7bb582bf304c875bcd70935e33731d`

</details>

### timeline-editor-busses-cold-0

[Every trial](runs/timeline-editor-busses-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 305.3 / 304.3 | −3.2 | 406.2 / 405.2 | −1.1 |
| Firefox | 349.0 / 344.0 | −6.0 | 616.0 / 621.0 | +3.0 |
| WebKit | 273.0 / 251.0 | −21.0 | 419.0 / 377.0 | −43.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 297.8–320.7 / 296.7–310.8 | 401.9–425.1 / 403.4–437.4 | −16.7 · 0 · −21.6 · −2.8 · −1.1 · +29.2 · +20.1 |
| Firefox | 335.0–355.0 / 332.0–366.0 | 599.0–635.0 / 603.0–656.0 | +38.0 · −28.0 · +43.0 · +34.0 · −5.0 · −9.0 · +3.0 |
| WebKit | 268.0–281.0 / 247.0–257.0 | 404.0–429.0 / 375.0–395.0 | −30.0 · −9.0 · −44.0 · −32.0 · −44.0 · −43.0 · −44.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `d35dc87d1ec79a7d9d7fc6126e684aaf457d6f74052422fd3f43120bd76bd67f`

</details>

### engine-workers-0

[Every trial](runs/engine-workers-0.jsonl.gz)

| Browser | Worker | First reply | Median change | Three replies |
| --- | ---: | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 11.6 / 13.8 | +2.9 | 11.7 / 13.9 |
| Chromium | sink-worker | 10.2 / 13.1 | +2.4 | 10.3 / 13.3 |
| Chromium | stretch.worker | 10.2 / 11.4 | +0.9 | 10.3 / 11.5 |
| Chromium | wav.worker | 17.0 / 16.5 | −1.0 | 17.2 / 16.8 |
| Firefox | runtime-sink-worker | 30.0 / 37.0 | +5.0 | 30.0 / 37.0 |
| Firefox | sink-worker | 53.0 / 58.0 | +5.0 | 53.0 / 58.0 |
| Firefox | stretch.worker | 13.0 / 18.0 | +6.0 | 13.0 / 18.0 |
| Firefox | wav.worker | 28.0 / 25.0 | −4.0 | 28.0 / 25.0 |
| WebKit | runtime-sink-worker | 11.0 / 18.0 | +7.0 | 11.0 / 18.0 |
| WebKit | sink-worker | 10.0 / 14.0 | +4.0 | 10.0 / 14.0 |
| WebKit | stretch.worker | 8.0 / 13.0 | +4.0 | 8.0 / 13.0 |
| WebKit | wav.worker | 22.0 / 17.0 | −4.0 | 22.0 / 17.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Worker | First range | Each paired change |
| --- | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 10.5–17.6 / 13.3–15.0 | +3.0 · −4.1 · +1.2 · +2.9 · +2.8 · +3.1 · +3.4 |
| Chromium | sink-worker | 9.4–13.1 / 10.9–15.2 | +0.9 · +0.8 · +2.4 · +5.6 · +0.2 · +3.5 · +3.0 |
| Chromium | stretch.worker | 7.4–14.6 / 9.1–13.0 | +3.7 · +0.5 · −3.2 · −1.6 · +5.6 · +0.9 · +4.9 |
| Chromium | wav.worker | 16.1–19.3 / 14.4–17.4 | −4.9 · −1.6 · +0.4 · −2.4 · −0.2 · −1.0 · +0.5 |
| Firefox | runtime-sink-worker | 27.0–34.0 / 26.0–39.0 | −4.0 · +10.0 · +5.0 · +4.0 · −1.0 · +5.0 · +12.0 |
| Firefox | sink-worker | 51.0–62.0 / 57.0–66.0 | +13.0 · +4.0 · +5.0 · +7.0 · +12.0 · +3.0 · −4.0 |
| Firefox | stretch.worker | 11.0–14.0 / 17.0–19.0 | +6.0 · +6.0 · +6.0 · +7.0 · +4.0 · +6.0 · +4.0 |
| Firefox | wav.worker | 26.0–31.0 / 23.0–26.0 | −4.0 · −7.0 · 0 · −4.0 · 0 · 0 · −5.0 |
| WebKit | runtime-sink-worker | 10.0–11.0 / 14.0–19.0 | +7.0 · +9.0 · +7.0 · +7.0 · +5.0 · +3.0 · +3.0 |
| WebKit | sink-worker | 9.0–10.0 / 12.0–15.0 | +5.0 · +3.0 · +5.0 · +4.0 · +6.0 · +3.0 · +2.0 |
| WebKit | stretch.worker | 7.0–9.0 / 11.0–16.0 | +3.0 · +4.0 · +4.0 · +5.0 · +5.0 · +4.0 · +8.0 |
| WebKit | wav.worker | 18.0–25.0 / 16.0–22.0 | −2.0 · −5.0 · −4.0 · −6.0 · −4.0 · +3.0 · −6.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `e0e4902a711e1afab2e00547d1b210bcab5a75893520dd1355c263430ea3524c`

</details>

### timeline-studio-workers-0

[Every trial](runs/timeline-studio-workers-0.jsonl.gz)

| Browser | Worker | First reply | Median change | Three replies |
| --- | ---: | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 11.4 / 12.7 | +1.7 | 11.4 / 12.8 |
| Chromium | sink-worker | 11.1 / 12.1 | +0.1 | 11.2 / 12.1 |
| Chromium | stretch.worker | 8.9 / 10.2 | +1.5 | 9.1 / 10.3 |
| Chromium | wav.worker | 16.9 / 16.9 | −0.6 | 17.2 / 17.1 |
| Firefox | runtime-sink-worker | 31.0 / 35.0 | +3.0 | 31.0 / 35.0 |
| Firefox | sink-worker | 54.0 / 55.0 | +2.0 | 55.0 / 55.0 |
| Firefox | stretch.worker | 13.0 / 16.0 | +2.0 | 13.0 / 16.0 |
| Firefox | wav.worker | 28.0 / 29.0 | +1.0 | 28.0 / 29.0 |
| WebKit | runtime-sink-worker | 11.0 / 13.0 | +2.0 | 11.0 / 13.0 |
| WebKit | sink-worker | 10.0 / 12.0 | +2.0 | 10.0 / 12.0 |
| WebKit | stretch.worker | 8.0 / 11.0 | +3.0 | 8.0 / 11.0 |
| WebKit | wav.worker | 22.0 / 22.0 | +1.0 | 22.0 / 23.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Worker | First range | Each paired change |
| --- | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 10.5–12.2 / 12.0–16.1 | +4.7 · +0.2 · −0.2 · +1.7 · +1.8 · +1.2 · +1.9 |
| Chromium | sink-worker | 10.1–12.5 / 10.2–13.1 | +0.9 · −0.3 · +2.7 · +0.1 · −0.6 · +2.1 · −0.4 |
| Chromium | stretch.worker | 7.2–11.0 / 9.0–11.8 | −1.8 · −1.1 · +1.5 · +1.8 · +3.7 · +2.6 · +0.3 |
| Chromium | wav.worker | 16.0–20.4 / 15.6–18.2 | −2.2 · +0.9 · −0.6 · −0.4 · +2.2 · −1.0 · −1.8 |
| Firefox | runtime-sink-worker | 20.0–35.0 / 22.0–39.0 | 0 · −8.0 · +19.0 · +3.0 · +1.0 · +4.0 · +10.0 |
| Firefox | sink-worker | 49.0–59.0 / 52.0–61.0 | +6.0 · +7.0 · −3.0 · +2.0 · −1.0 · 0 · +2.0 |
| Firefox | stretch.worker | 12.0–14.0 / 14.0–16.0 | +2.0 · +2.0 · +2.0 · +3.0 · +3.0 · +2.0 · +3.0 |
| Firefox | wav.worker | 26.0–29.0 / 26.0–34.0 | 0 · +1.0 · −2.0 · +4.0 · +1.0 · −3.0 · +8.0 |
| WebKit | runtime-sink-worker | 10.0–12.0 / 13.0–16.0 | +2.0 · +5.0 · +3.0 · +2.0 · +2.0 · +3.0 · +2.0 |
| WebKit | sink-worker | 9.0–13.0 / 11.0–18.0 | −1.0 · +8.0 · +2.0 · +3.0 · −1.0 · +2.0 · +1.0 |
| WebKit | stretch.worker | 8.0–9.0 / 10.0–13.0 | +4.0 · +3.0 · +2.0 · +3.0 · +2.0 · +3.0 · +2.0 |
| WebKit | wav.worker | 20.0–23.0 / 21.0–23.0 | +1.0 · −1.0 · 0 · −2.0 · +2.0 · +2.0 · +2.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `2b22550427a16f98f7aa35c1ca3cbe9b11b2fc72668909a8e48e82f331039c22`

</details>

## Trying earlier requests

The earlier [a156c42](https://github.com/sandwichfarm/wubl/commit/a156c42) port made nine requests. The second arm inserted a head script to start each fetch as the page parsed. The compiled option also starts streaming compilation when the response MIME type allows it.

### early-fetch-cold-0

[Every trial](runs/early-fetch-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 306.2 / 314.3 | +10.3 | 406.7 / 405.8 | −0.7 |
| Firefox | 349.0 / 343.0 | −6.0 | 621.0 / 608.0 | −16.0 |
| WebKit | 272.0 / 274.0 | +3.0 | 409.0 / 415.0 | +10.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 299.8–314.9 / 313.0–320.3 | 402.3–421.1 / 403.0–422.3 | +1.7 · +14.5 · −18.1 · +4.8 · −0.9 · −1.8 · −0.7 |
| Firefox | 342.0–360.0 / 341.0–354.0 | 613.0–654.0 / 603.0–636.0 | −19.0 · −10.0 · −16.0 · −10.0 · −46.0 · +15.0 · −18.0 |
| WebKit | 271.0–276.0 / 269.0–287.0 | 405.0–412.0 / 406.0–427.0 | +18.0 · −6.0 · 0 · +10.0 · +3.0 · +14.0 · +16.0 |

Studio tree digests read in column order.

- `2dfd134cf9fa787565e492ea3171cde3d24559bfea177d0021451c79bd25e5d4`
- `e87d78ee260ab7bedfd684ef7cecb87b08175b7c965d3070b36d561ed4020180`

</details>

### early-compiled-cold-0

[Every trial](runs/early-compiled-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 304.0 / 314.9 | +5.6 | 406.4 / 413.8 | −1.1 |
| Firefox | 344.0 / 367.0 | +10.0 | 621.0 / 632.0 | +6.0 |
| WebKit | 273.0 / 269.0 | −2.0 | 422.0 / 417.0 | +1.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 300.0–321.1 / 305.6–325.3 | 401.8–423.2 / 404.0–422.8 | −1.9 · −15.1 · −1.1 · +8.5 · −1.9 · +16.4 · +3.5 |
| Firefox | 339.0–360.0 / 350.0–375.0 | 610.0–632.0 / 605.0–639.0 | +19.0 · +4.0 · −2.0 · +15.0 · +29.0 · −27.0 · +6.0 |
| WebKit | 267.0–278.0 / 239.0–281.0 | 408.0–426.0 / 411.0–432.0 | +1.0 · −1.0 · +10.0 · +4.0 · −11.0 · +2.0 · −2.0 |

Studio tree digests read in column order.

- `2dfd134cf9fa787565e492ea3171cde3d24559bfea177d0021451c79bd25e5d4`
- `d5520ec6d86bc6aa3c50adc1c3b1b300f13d9f142869eeb1d869a6b335e69399`

</details>

## Earlier requests with one engine

The first arm is the linked engine from the first experiment. The second arm adds the indicated startup hint. A separate async script evaluating the generated engine chunk failed initialization twice in Chromium and twice in Firefox with a constructor error. WebKit reached playback once. We stopped that option during the second round. [All nine rows including failures](runs/engine-vs-engine-import-cold-0.jsonl.gz) remain available.

Starting the fetch during HTML parsing or handing the streaming compiler its response showed inconsistent results. A preload link caused WebKit to request the same engine file twice on all seven trials. The selected build therefore lets the regular import initialize its own Wasm once.

### engine-vs-engine-fetch-cold-0

[Every trial](runs/engine-vs-engine-fetch-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 299.4 / 310.7 | +7.9 | 402.8 / 406.7 | −0.6 |
| Firefox | 345.0 / 348.0 | +2.0 | 612.0 / 610.0 | −2.0 |
| WebKit | 254.0 / 252.0 | −3.0 | 391.0 / 379.0 | −9.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 289.6–316.9 / 297.5–324.1 | 387.3–439.5 / 387.7–436.9 | −16.2 · +19.4 · −0.6 · −2.6 · +17.9 · +33.9 · −1.7 |
| Firefox | 336.0–350.0 / 338.0–360.0 | 606.0–635.0 / 606.0–621.0 | −11.0 · +15.0 · −22.0 · −2.0 · −24.0 · +2.0 · −2.0 |
| WebKit | 248.0–263.0 / 249.0–257.0 | 379.0–415.0 / 375.0–389.0 | −4.0 · −8.0 · −6.0 · −33.0 · −29.0 · −9.0 · −13.0 |

Studio tree digests read in column order.

- `e0e4902a711e1afab2e00547d1b210bcab5a75893520dd1355c263430ea3524c`
- `4b4aa663a09c222e9e2ad496b6765874279738a28acf3e645a0385e6bf0ebfba`

</details>

### engine-vs-engine-compiled-cold-0

[Every trial](runs/engine-vs-engine-compiled-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 302.2 / 313.8 | +8.8 | 406.1 / 406.3 | −0.6 |
| Firefox | 340.0 / 355.0 | +12.0 | 618.0 / 635.0 | +22.0 |
| WebKit | 254.0 / 252.0 | −2.0 | 394.0 / 382.0 | −11.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 293.4–327.8 / 302.2–331.9 | 404.8–453.7 / 391.1–437.2 | −29.9 · +1.8 · −5.1 · +31.1 · −0.6 · +1.4 · −39.0 |
| Firefox | 337.0–359.0 / 343.0–369.0 | 604.0–642.0 / 610.0–644.0 | +35.0 · +22.0 · +31.0 · +12.0 · −32.0 · +26.0 · +5.0 |
| WebKit | 245.0–262.0 / 249.0–254.0 | 370.0–412.0 / 375.0–392.0 | +3.0 · +20.0 · −15.0 · −37.0 · −11.0 · −18.0 · −4.0 |

Studio tree digests read in column order.

- `e0e4902a711e1afab2e00547d1b210bcab5a75893520dd1355c263430ea3524c`
- `abcebd06b012308dfe8a0a553ae043c08ab4ed58638d0c9613d4420ffe9e93e3`

</details>

### engine-vs-engine-link-cold-0

[Every trial](runs/engine-vs-engine-link-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 311.5 / 325.3 | +14.5 | 434.7 / 438.1 | +2.5 |
| Firefox | 357.0 / 357.0 | −5.0 | 639.0 / 642.0 | −3.0 |
| WebKit | 262.0 / 259.0 | −1.0 | 397.0 / 398.0 | −1.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 298.3–330.3 / 308.7–349.1 | 403.4–451.9 / 401.4–454.4 | −0.5 · −2.9 · +2.5 · +3.4 · −13.7 · +3.0 · +14.5 |
| Firefox | 346.0–376.0 / 342.0–370.0 | 627.0–670.0 / 615.0–672.0 | −21.0 · −3.0 · −9.0 · +9.0 · +31.0 · −4.0 · +15.0 |
| WebKit | 251.0–268.0 / 252.0–262.0 | 375.0–417.0 / 374.0–415.0 | −1.0 · −4.0 · +18.0 · +1.0 · −25.0 · +5.0 · −7.0 |

Studio tree digests read in column order.

- `e0e4902a711e1afab2e00547d1b210bcab5a75893520dd1355c263430ea3524c`
- `141dc08ebb0f8a99792fa27179afffda94ffc2b7ea0b9cd4b724fb3b5d5e1db9`

</details>

## Compiler settings for the browser engine

Keep the release setting of optimization level 3 with thin link-time optimization (LTO). Full LTO made repeated planning slightly faster, but increased the cost of editing automation in every process. Lower optimization levels reduced download size at a larger cost to playback planning.

Using [0e1f774](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) in an isolated checkout, we rebuilt the nine-crate browser engine with Rust 1.99.1 and five release settings. The default `3-thin` build reproduced the shipped engine byte for byte. All builds kept the same 349 Wasm exports and TypeScript declarations. Each matched [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) on 53,406 Rust plans and 5,870 checks in 24 traces. The size table counts the Wasm file alone, compressed at gzip level 9.

| Optimization and LTO | Wasm bytes | gzip bytes | gzip change |
| --- | ---: | ---: | ---: |
| 3-thin | 596,306 | 206,111 | 0.0% |
| 3-fat | 571,078 | 202,297 | −1.9% |
| 2-thin | 566,784 | 198,698 | −3.6% |
| s-thin | 570,062 | 190,565 | −7.5% |
| z-thin | 529,426 | 174,992 | −15.1% |

The smallest variant saved 31,119 compressed bytes and took 51–119% more thread CPU to plan a block. Full LTO saved 3,814 compressed bytes and reduced median paired planner CPU by 1.8–3.2%. That saves a fraction of a microsecond per block in these cases. We checked eight other operations in the same binary before deciding.

[Individual observations and build digests](runs/compiler-trials.json.gz) include 864 paired measurements. The [planner comparison](../../../tests/bench/sweep/planner.mjs) checked the event stream and observed 1,000 Wasm calls in a separate pass for each case. Each timed run then planned 1,000 blocks across 64 tracks with a seek after 400 blocks. The runner alternated which build ran first between successive pairs. Short and long clips use one region. The dense arrangement adds 2,048 automation points to its 512 regions per track.

Results show **3-thin / alternate**. Setup includes preparing the project and starting the transport. The other column reports mean time per 512-frame block in each run, summarized by the median across trials. Δ gives the median of paired percentage changes. The final column counts trials in which the alternate planned faster. The two tables come from separate runs on Node 26.14.0 on an M4 Max. They isolate planner work and exclude browser delivery, mixer and device costs.

### Elapsed time

| Profile | Material per track | Setup ms | Setup Δ | Plan µs per block | Plan Δ | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 3-fat | Short clip | 0.216 / 0.214 | −0.2% | 3.96 / 3.79 | −3.5% | 27/36 |
| 3-fat | 512 regions | 2.528 / 2.496 | +0.5% | 13.52 / 13.43 | −1.1% | 20/36 |
| 3-fat | 2,048 notes | 3.354 / 3.228 | +0.2% | 3.00 / 2.86 | −4.2% | 25/36 |
| 2-thin | Short clip | 0.209 / 0.215 | +7.5% | 3.94 / 4.40 | +10.0% | 1/36 |
| 2-thin | 512 regions | 2.499 / 2.494 | −0.9% | 13.79 / 14.27 | +2.6% | 8/36 |
| 2-thin | 2,048 notes | 3.463 / 3.512 | −1.7% | 3.03 / 3.70 | +21.5% | 1/36 |
| s-thin | Short clip | 0.230 / 0.272 | +26.7% | 4.04 / 5.11 | +26.9% | 1/36 |
| s-thin | 512 regions | 2.462 / 2.444 | −1.6% | 13.61 / 16.23 | +18.8% | 0/36 |
| s-thin | 2,048 notes | 3.562 / 4.166 | +17.0% | 3.07 / 4.43 | +43.8% | 1/36 |
| z-thin | Short clip | 0.215 / 0.358 | +68.5% | 3.99 / 8.63 | +118.5% | 0/36 |
| z-thin | 512 regions | 2.526 / 2.508 | −1.3% | 13.63 / 20.58 | +50.7% | 0/36 |
| z-thin | 2,048 notes | 3.720 / 4.315 | +22.7% | 3.04 / 5.15 | +70.7% | 0/36 |

### Main-thread CPU time

| Profile | Material per track | Setup ms | Setup Δ | Plan µs per block | Plan Δ | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 3-fat | Short clip | 0.219 / 0.232 | +5.6% | 3.92 / 3.79 | −2.6% | 30/36 |
| 3-fat | 512 regions | 2.512 / 2.499 | +0.1% | 13.45 / 13.21 | −1.8% | 26/36 |
| 3-fat | 2,048 notes | 3.572 / 3.325 | +0.3% | 3.02 / 2.92 | −3.2% | 25/36 |
| 2-thin | Short clip | 0.204 / 0.207 | −0.9% | 3.95 / 4.36 | +10.3% | 1/36 |
| 2-thin | 512 regions | 2.493 / 2.524 | −0.3% | 13.79 / 14.36 | +4.7% | 4/36 |
| 2-thin | 2,048 notes | 3.522 / 3.545 | −1.1% | 3.06 / 3.67 | +19.1% | 3/36 |
| s-thin | Short clip | 0.248 / 0.291 | +20.6% | 3.96 / 5.04 | +26.0% | 0/36 |
| s-thin | 512 regions | 2.490 / 2.503 | −0.1% | 13.65 / 16.20 | +18.1% | 0/36 |
| s-thin | 2,048 notes | 3.428 / 4.233 | +14.6% | 3.01 / 4.46 | +48.1% | 1/36 |
| z-thin | Short clip | 0.218 / 0.343 | +53.5% | 3.96 / 8.55 | +119.0% | 0/36 |
| z-thin | 512 regions | 2.528 / 2.543 | +0.9% | 13.79 / 20.65 | +51.0% | 0/36 |
| z-thin | 2,048 notes | 3.615 / 4.206 | +22.5% | 3.02 / 5.14 | +68.8% | 1/36 |

To compare two clean checkouts, generate the normal engine in the first. In the second, set `CARGO_PROFILE_RELEASE_OPT_LEVEL` and `CARGO_PROFILE_RELEASE_LTO` to the two parts of the profile name, then run `node scripts/build-rust.mjs --only engine --locked`. From the second checkout, run `TRIALS=12 node tests/bench/sweep/planner.mjs "$first" .` for elapsed time. The CPU pass used the sum of user and system microseconds from `process.threadCpuUsage()` divided by 1,000 for each clock reading.

### Other operations in the linked engine

The planner shares the same Wasm file with audio processing and project edits. We compared full LTO with the shipped thin LTO build in 4 new Node processes. Each discarded six warmup pairs per operation, then measured 20 alternating pairs. Adjacent processes reversed the operation order, which engine loaded first and which engine ran first. Both clocks sampled the same calls. We compared the output hashes of the first four calls and the final post-timing call for each operation. Each pair matched.

The bus and strip checks process 512 stereo frames. The sample and encoding checks use 48,000 stereo frames. The automation check normalizes 32 lanes of 256 points each. Times are microseconds per operation. The tables show **thin / full** medians. Δ is the median paired change. The faster count compares CPU time in each pair.

| Operation | Calls per batch | CPU µs | CPU Δ | Full faster | Elapsed µs | Elapsed Δ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 sources, four groups and eight returns | 24 | 236.04 / 233.29 | −0.6% | 44/80 | 237.74 / 234.08 | −0.8% |
| Two filters and stereo width | 500 | 3.97 / 4.00 | +0.6% | 30/80 | 4.00 / 4.02 | +0.7% |
| 16-bit WAV | 40 | 168.16 / 165.86 | −3.1% | 58/80 | 169.36 / 167.61 | −3.8% |
| Float32 WAV | 40 | 66.04 / 68.26 | +1.7% | 34/80 | 67.44 / 69.60 | +2.0% |
| Convert stereo to mono | 100 | 39.27 / 39.89 | +2.6% | 33/80 | 40.65 / 42.16 | +2.6% |
| Resample 44.1 kHz to 48 kHz | 24 | 142.31 / 138.88 | −0.9% | 44/80 | 142.84 / 139.24 | −1.1% |
| Stretch to 1.5× | 6 | 1022.83 / 1009.75 | −0.3% | 46/80 | 1024.74 / 1012.62 | −0.3% |
| Normalize automation lanes | 40 | 180.26 / 187.02 | +4.6% | 23/80 | 183.29 / 192.30 | +5.4% |

With full LTO, 16-bit WAV encoding used less CPU in all four processes. Automation normalization took 4.6% more CPU across paired batches and increased in all four processes. The bus sums showed a 0.6% reduction with different results across processes. Earlier browser comparisons also found no consistent startup improvement from full LTO. These results favor keeping thin LTO for the shared engine.

[Individual observations and output digests](runs/compiler-operations.json.gz) include the per-process changes. The [bus budget fixture](../../../packages/engine/test/bus-budget.test.ts) describes the routing graph.
