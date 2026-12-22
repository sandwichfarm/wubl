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
