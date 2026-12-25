# Sharing a compiled engine with dedicated workers

A worker can start faster when the page sends it the already compiled WebAssembly module. Each worker still instantiates its own memory. In seven pairs per browser the first response arrived sooner for all four workers, with median savings from 3.8 to 16 ms compared with separately loading the same linked engine. The effect on whole-page startup was small and mixed.

The [linking experiment](linking.md) found that larger compiled units made some isolated workers slower. These follow-up builds use the original nine-file port [67e3256](https://github.com/sandwichfarm/wubl/commit/67e3256), the linked engine [0d87135](https://github.com/sandwichfarm/wubl/commit/0d87135) and the worker handoff [9c1a334](https://github.com/sandwichfarm/wubl/commit/9c1a334). The digests below identify the actual asset trees. All ran on an Apple M4 Max using fresh browser processes, alternating order and the same [static distribution](../../../tests/e2e/fixtures/static-distribution.mjs).

## What the timer includes

The [harness](../../../tests/bench/sweep/cold-studio.mjs) opens a fresh browser context for each worker. For the shared case, it compiles the page's engine first. The clock starts just before worker construction. It includes the request to the page, the response, instantiation, early message handling and the reply. The independent case includes the worker's own engine request. Playwright interception disables the HTTP cache. The test checks two early messages and a third warm request, including the transferred stretch sample and digest. The final comparison times a real Studio page from navigation.

Each value shows the median in the first and second builds in milliseconds. Changes are medians of the seven individual differences. Negative values favor the second build.

## One linked engine, with and without handoff

The first worker fetches and compiles its own code. The second asks the page for a module.

[Every trial](runs/applied-vs-shared-shared-workers-0.jsonl.gz)

| Browser | Worker | First reply | Median change | Three replies |
| --- | ---: | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 14.1 / 9.4 | −4.7 | 14.1 / 9.4 |
| Chromium | sink-worker | 13.7 / 7.2 | −6.5 | 13.9 / 7.3 |
| Chromium | stretch.worker | 11.3 / 6.7 | −3.8 | 11.4 / 6.8 |
| Chromium | wav.worker | 15.6 / 10.5 | −4.7 | 15.7 / 10.8 |
| Firefox | runtime-sink-worker | 33.0 / 28.0 | −7.0 | 34.0 / 28.0 |
| Firefox | sink-worker | 60.0 / 45.0 | −16.0 | 60.0 / 45.0 |
| Firefox | stretch.worker | 18.0 / 11.0 | −6.0 | 18.0 / 12.0 |
| Firefox | wav.worker | 25.0 / 18.0 | −7.0 | 25.0 / 18.0 |
| WebKit | runtime-sink-worker | 14.0 / 11.0 | −5.0 | 15.0 / 11.0 |
| WebKit | sink-worker | 14.0 / 8.0 | −7.0 | 14.0 / 8.0 |
| WebKit | stretch.worker | 12.0 / 7.0 | −5.0 | 12.0 / 8.0 |
| WebKit | wav.worker | 17.0 / 12.0 | −5.0 | 18.0 / 12.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Worker | First range | Each paired change |
| --- | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 12.8–15.1 / 9.0–9.8 | −5.7 · −5.2 · −4.7 · −4.6 · −4.9 · −4.2 · −3.4 |
| Chromium | sink-worker | 11.8–14.1 / 6.6–7.9 | −6.8 · −6.4 · −6.0 · −4.7 · −6.5 · −7.0 · −6.7 |
| Chromium | stretch.worker | 9.9–12.3 / 5.8–8.5 | −5.4 · −3.8 · −3.8 · −3.2 · −3.8 · −6.5 · −3.8 |
| Chromium | wav.worker | 13.9–16.6 / 10.0–12.0 | −4.7 · −5.9 · −4.6 · −3.9 · −3.7 · −5.4 · −4.7 |
| Firefox | runtime-sink-worker | 24.0–38.0 / 16.0–31.0 | −17.0 · +7.0 · −4.0 · −17.0 · −10.0 · −1.0 · −7.0 |
| Firefox | sink-worker | 57.0–63.0 / 42.0–48.0 | −18.0 · −20.0 · −16.0 · −9.0 · −12.0 · −13.0 · −18.0 |
| Firefox | stretch.worker | 17.0–19.0 / 10.0–13.0 | −6.0 · −8.0 · −4.0 · −7.0 · −6.0 · −7.0 · −6.0 |
| Firefox | wav.worker | 24.0–27.0 / 17.0–20.0 | −5.0 · −8.0 · −7.0 · −6.0 · −7.0 · −9.0 · −9.0 |
| WebKit | runtime-sink-worker | 14.0–20.0 / 9.0–12.0 | −5.0 · −8.0 · −2.0 · −3.0 · −5.0 · −4.0 · −5.0 |
| WebKit | sink-worker | 14.0–17.0 / 7.0–9.0 | −6.0 · −9.0 · −6.0 · −7.0 · −7.0 · −6.0 · −9.0 |
| WebKit | stretch.worker | 11.0–17.0 / 7.0–8.0 | −3.0 · −8.0 · −5.0 · −4.0 · −10.0 · −5.0 · −4.0 |
| WebKit | wav.worker | 16.0–22.0 / 11.0–14.0 | −5.0 · −5.0 · −6.0 · −5.0 · −5.0 · −8.0 · −8.0 |

Studio tree digests read in column order.

- `f62b300df055d8d88e3cebb92fb7db4818e5a0242fcf513ea9b6dbeeefa81106`
- `b27a248e93bbcbed3dbc76d02a06201916e82fa9085915812555c3872191778a`

</details>

## Original nine imports and the linked engine with handoff

The first build loads only the worker’s required libraries. The second receives a compiled engine from its parent.

[Every trial](runs/shared-shared-workers-0.jsonl.gz)

| Browser | Worker | First reply | Median change | Three replies |
| --- | ---: | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 11.9 / 9.2 | −2.2 | 12.0 / 9.3 |
| Chromium | sink-worker | 11.5 / 8.1 | −3.5 | 11.5 / 8.1 |
| Chromium | stretch.worker | 9.6 / 6.8 | −1.3 | 9.6 / 6.9 |
| Chromium | wav.worker | 17.9 / 10.6 | −7.3 | 18.1 / 10.8 |
| Firefox | runtime-sink-worker | 33.0 / 25.0 | −8.0 | 33.0 / 26.0 |
| Firefox | sink-worker | 54.0 / 45.0 | −11.0 | 54.0 / 45.0 |
| Firefox | stretch.worker | 13.0 / 11.0 | −2.0 | 13.0 / 12.0 |
| Firefox | wav.worker | 27.0 / 18.0 | −9.0 | 28.0 / 19.0 |
| WebKit | runtime-sink-worker | 12.0 / 10.0 | −1.0 | 12.0 / 10.0 |
| WebKit | sink-worker | 10.0 / 8.0 | −3.0 | 10.0 / 8.0 |
| WebKit | stretch.worker | 9.0 / 8.0 | −1.0 | 9.0 / 8.0 |
| WebKit | wav.worker | 25.0 / 13.0 | −12.0 | 25.0 / 13.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Worker | First range | Each paired change |
| --- | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 11.3–12.9 / 8.9–12.6 | −2.3 · −4.0 · −3.0 · −2.2 · −2.1 · 0 · −0.2 |
| Chromium | sink-worker | 10.9–15.3 / 6.6–11.4 | −2.8 · −3.5 · −2.5 · −4.1 · −4.8 · −1.8 · −7.1 |
| Chromium | stretch.worker | 7.7–10.1 / 6.4–10.2 | −1.3 · −2.8 · −1.1 · −0.6 · −3.4 · −2.5 · +0.1 |
| Chromium | wav.worker | 17.3–22.7 / 10.0–11.6 | −7.3 · −7.3 · −6.3 · −7.3 · −7.3 · −12.1 · −8.3 |
| Firefox | runtime-sink-worker | 28.0–40.0 / 20.0–30.0 | −8.0 · −8.0 · −6.0 · −13.0 · +1.0 · −12.0 · −5.0 |
| Firefox | sink-worker | 52.0–59.0 / 42.0–49.0 | −8.0 · −11.0 · −7.0 · −13.0 · −5.0 · −11.0 · −14.0 |
| Firefox | stretch.worker | 12.0–15.0 / 9.0–19.0 | −3.0 · −1.0 · +6.0 · −2.0 · −1.0 · −3.0 · −4.0 |
| Firefox | wav.worker | 27.0–30.0 / 18.0–19.0 | −10.0 · −8.0 · −9.0 · −9.0 · −9.0 · −12.0 · −9.0 |
| WebKit | runtime-sink-worker | 11.0–12.0 / 9.0–13.0 | +2.0 · −2.0 · −1.0 · −2.0 · −1.0 · −1.0 · −2.0 |
| WebKit | sink-worker | 10.0–17.0 / 7.0–9.0 | −2.0 · −2.0 · −10.0 · −2.0 · −3.0 · −3.0 · −3.0 |
| WebKit | stretch.worker | 8.0–10.0 / 7.0–8.0 | −1.0 · −1.0 · 0 · −1.0 · −1.0 · −2.0 · −1.0 |
| WebKit | wav.worker | 20.0–26.0 / 11.0–14.0 | −12.0 · −14.0 · −8.0 · −12.0 · −13.0 · −9.0 · −10.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `b27a248e93bbcbed3dbc76d02a06201916e82fa9085915812555c3872191778a`

</details>

## Same pair with each Wasm response delayed by 100 ms

This experiment adds delay to each Wasm response. A worker that fetches several imports in sequence can pay the penalty more than once. The artificial delay on the parent’s initial fetch precedes the worker timer.

[Every trial](runs/shared-shared-workers-100.jsonl.gz)

| Browser | Worker | First reply | Median change | Three replies |
| --- | ---: | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 114.1 / 9.3 | −104.3 | 114.1 / 9.3 |
| Chromium | sink-worker | 112.3 / 6.3 | −105.7 | 112.3 / 6.4 |
| Chromium | stretch.worker | 110.4 / 6.4 | −103.9 | 110.5 / 6.6 |
| Chromium | wav.worker | 322.9 / 10.4 | −312.7 | 323.1 / 10.5 |
| Firefox | runtime-sink-worker | 121.0 / 16.0 | −104.0 | 121.0 / 16.0 |
| Firefox | sink-worker | 207.0 / 14.0 | −193.0 | 207.0 / 14.0 |
| Firefox | stretch.worker | 115.0 / 11.0 | −104.0 | 115.0 / 11.0 |
| Firefox | wav.worker | 333.0 / 18.0 | −315.0 | 334.0 / 18.0 |
| WebKit | runtime-sink-worker | 113.0 / 10.0 | −102.0 | 113.0 / 10.0 |
| WebKit | sink-worker | 111.0 / 7.0 | −104.0 | 111.0 / 8.0 |
| WebKit | stretch.worker | 110.0 / 7.0 | −102.0 | 110.0 / 7.0 |
| WebKit | wav.worker | 326.0 / 12.0 | −314.0 | 326.0 / 12.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Worker | First range | Each paired change |
| --- | ---: | ---: | ---: |
| Chromium | runtime-sink-worker | 112.5–116.5 / 9.1–10.2 | −104.3 · −103.1 · −104.8 · −103.9 · −105.3 · −103.6 · −106.9 |
| Chromium | sink-worker | 109.6–113.0 / 5.9–6.8 | −106.6 · −104.5 · −104.9 · −106.1 · −106.7 · −103.7 · −105.7 |
| Chromium | stretch.worker | 109.4–113.0 / 6.0–6.8 | −106.3 · −103.5 · −104.4 · −103.9 · −103.0 · −103.7 · −104.8 |
| Chromium | wav.worker | 321.7–324.8 / 10.1–10.7 | −314.1 · −311.4 · −311.6 · −311.6 · −312.9 · −312.7 · −312.8 |
| Firefox | runtime-sink-worker | 119.0–122.0 / 15.0–19.0 | −104.0 · −104.0 · −103.0 · −104.0 · −107.0 · −103.0 · −102.0 |
| Firefox | sink-worker | 197.0–216.0 / 9.0–17.0 | −204.0 · −206.0 · −193.0 · −181.0 · −188.0 · −194.0 · −183.0 |
| Firefox | stretch.worker | 114.0–115.0 / 10.0–12.0 | −103.0 · −104.0 · −104.0 · −105.0 · −103.0 · −104.0 · −102.0 |
| Firefox | wav.worker | 330.0–335.0 / 17.0–19.0 | −315.0 · −314.0 · −313.0 · −317.0 · −315.0 · −317.0 · −316.0 |
| WebKit | runtime-sink-worker | 111.0–118.0 / 9.0–11.0 | −103.0 · −102.0 · −101.0 · −103.0 · −102.0 · −109.0 · −101.0 |
| WebKit | sink-worker | 111.0–112.0 / 7.0–9.0 | −104.0 · −103.0 · −104.0 · −104.0 · −104.0 · −104.0 · −104.0 |
| WebKit | stretch.worker | 109.0–111.0 / 7.0–8.0 | −104.0 · −102.0 · −102.0 · −102.0 · −101.0 · −102.0 · −103.0 |
| WebKit | wav.worker | 323.0–329.0 / 12.0–13.0 | −315.0 · −315.0 · −317.0 · −314.0 · −311.0 · −312.0 · −311.0 |

Studio tree digests read in column order.

- `f54754280e300869915144d362c49994d62e3ea184a8afdcbc4a0abb0830bda7`
- `b27a248e93bbcbed3dbc76d02a06201916e82fa9085915812555c3872191778a`

</details>

## Whole-page launch with and without handoff

Both builds use a linked engine. Context means the audio context exists. The last column pair measures time to 16 ready devices with the muted AudioWorklet clock advancing. The isolated worker savings do not translate into a consistent improvement here.

[Every trial](runs/applied-vs-shared-cold-0.jsonl.gz)

| Browser | Context | Median change | 16 ready | Median change |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 297.5 / 299.6 | +2.0 | 404.8 / 405.1 | −0.7 |
| Firefox | 339.0 / 346.0 | +6.0 | 608.0 / 619.0 | +4.0 |
| WebKit | 252.0 / 253.0 | 0 | 379.0 / 380.0 | +5.0 |

<details><summary>Ranges and matched timing differences</summary>

| Browser | Context range | 16 ready range | Each paired change in 16 ready |
| --- | ---: | ---: | ---: |
| Chromium | 293.0–324.5 / 295.0–310.7 | 403.6–421.8 / 400.8–437.2 | −21.0 · +33.6 · +17.3 · +1.7 · −0.7 · −1.3 · −0.9 |
| Firefox | 336.0–352.0 / 336.0–370.0 | 602.0–625.0 / 607.0–668.0 | +5.0 · +45.0 · +4.0 · −4.0 · +2.0 · +19.0 · 0 |
| WebKit | 247.0–282.0 / 246.0–255.0 | 372.0–410.0 / 376.0–395.0 | −32.0 · −30.0 · −2.0 · +16.0 · +19.0 · +5.0 · +11.0 |

Studio tree digests read in column order.

- `f62b300df055d8d88e3cebb92fb7db4818e5a0242fcf513ea9b6dbeeefa81106`
- `b27a248e93bbcbed3dbc76d02a06201916e82fa9085915812555c3872191778a`

</details>

## Reproduction and rejected runs

Build the three revisions separately with the [build instructions](../../rust.md#build-requirements). Run these commands from a checkout containing the updated measurement script. Set the three directory variables to the corresponding Studio distributions.

```sh
export TRIALS=7 WUBL_ENGINES=chromium,firefox,webkit
runner=tests/bench/sweep/cold-studio.mjs
node "$runner" "$linked" "$shared" handoff.jsonl --shared-workers
node "$runner" "$nine" "$shared" nine.jsonl --shared-workers
WASM_DELAY_MS=100 node "$runner" "$nine" "$shared" delayed.jsonl --shared-workers
node "$runner" "$linked" "$shared" page.jsonl
```

The first [linked comparison](runs/counter-applied-vs-shared-shared-workers-0.jsonl.gz) and [nine-file comparison](runs/counter-shared-shared-workers-0.jsonl.gz) were rejected. A download assertion counted previous worker contexts served from the same directory. The [updated check](../../../tests/e2e/fixtures/worker-exchange.mjs) counts the change for each fresh context. Both comparisons were repeated in full. The release checks also exercise a page that declines the request and a worker that starts alone.
