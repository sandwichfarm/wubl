# Cost of processing FLOW messages

These paired measurements on an Apple M4 Max separate two costs in the browser path. All times are medians, in nanoseconds per operation. The change column takes the median of `100 × (after / before − 1)` within each pair. The two time columns take medians independently. [All rounds](runs/flow-processing.json.gz) include the slower cases.

For the cost of checking the source, registration and port on each reply, see
[Validating a reply from a module frame](frame-port.md). Those trials include
the transport and keep delivery separate from synchronous handler time.

## Payload inspection

The guest and the host both check FLOW payloads. We compared the generated inspector and binding from [87363c0](https://github.com/napplet/web/commit/87363c0fe5223bc885071a18f7788522c756e068) and [a13fa53](https://github.com/napplet/web/commit/a13fa53547e782bab995919bf5b6b8508c148dc9) in Chromium 149.0.7827.55. The new inspector handles one backing store without allocating the collection needed for multiple stores. It still validates aliases, transfer ownership, structural limits and byte counts.

The primary set rotates through 64 messages including 512-frame blocks with two interleaved Float32 channels, a control record, offset views, separate stores, events and parameters. The binding case includes a synchronous pull and reply. The second set starts in reverse order and probes small scalars and larger structures.

| Set | Fixture | Calls per arm per pair | Before ns | After ns | Paired change | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| primary | rawView | 90,000 | 76.67 | 68.89 | -10.14% | 20/20 |
| primary | moveView | 90,000 | 95.56 | 71.11 | -25.14% | 20/20 |
| primary | controls | 30,000 | 320.00 | 280.00 | -11.98% | 20/20 |
| primary | oneMove | 30,000 | 326.67 | 265.00 | -19.00% | 20/20 |
| primary | oneCount | 30,000 | 313.33 | 281.67 | -11.11% | 20/20 |
| primary | oneCountMove | 30,000 | 330.00 | 281.67 | -15.31% | 20/20 |
| primary | nested | 15,000 | 1386.67 | 1190.00 | -14.25% | 20/20 |
| primary | aliases | 30,000 | 403.33 | 346.67 | -14.05% | 20/20 |
| primary | two | 15,000 | 1080.00 | 980.00 | -10.09% | 20/20 |
| primary | mixed | 30,000 | 718.33 | 630.00 | -12.87% | 20/20 |
| primary | binding | 15,000 | 1966.67 | 1713.33 | -13.12% | 19/20 |
| tail | scalar | 200,000 | 17.00 | 19.50 | +13.03% | 2/16 |
| tail | shortText | 200,000 | 30.00 | 32.50 | +9.01% | 1/16 |
| tail | nested16 | 2,000 | 2750.00 | 2200.00 | -20.00% | 16/16 |
| tail | nested31 | 2,000 | 4850.00 | 4125.00 | -14.94% | 16/16 |
| tail | wide | 2,000 | 13000.00 | 11050.00 | -14.97% | 16/16 |
| tail | manyViews | 2,000 | 5350.00 | 5225.00 | -2.77% | 15/16 |
| tail | deepMany | 400 | 36250.00 | 27000.00 | -25.52% | 16/16 |
| tail | flatLarge | 2,000 | 7600.00 | 7400.00 | -2.67% | 16/16 |
| tail | longText | 2,000 | 10125.00 | 10275.00 | -0.48% | 9/16 |
| tail | binding | 2,000 | 2000.00 | 1725.00 | -9.71% | 14/16 |

Mixed inputs took about 13% less time. For individual numbers, nulls and short strings the new code needed about 2.5 ns more. The generated inspector and binding each grew by 638 uncompressed bytes. A separate differential check compared verdicts, store order, byte counts, getter handling, detached views, limits and transfer behavior on 20,560 deterministic inputs.

## Preparing requests in Studio

The [normalizer](../../../packages/protocol/src/flow.ts) tracks the first two containers directly. More complex inputs allocate a map. The [pending pull](../../../packages/host/src/device-flow.ts) copies the validated start and length fields directly. We compared the files from [8817575](https://github.com/sandwichfarm/wubl/commit/8817575f053f83c750049ac6a5a2beb0b6f770a2) and [f525a1e](https://github.com/sandwichfarm/wubl/commit/f525a1e4e7abbfacbdd1feefbe422cc0d1d6f56f). A separate set of 8,192 seeded comparisons matched on all 4,820 accepted and 3,372 rejected payloads, including identity, aliasing and byte offsets.

The driver rotated through 640 prepared requests for 512 frames. The mixed fixture has input on half of the blocks and a note on every tenth block. The sparse case includes omitted fields, repeated references and offset views. The final three fixtures include Kehto validation, transfer intent and completion through a synchronous recording target. The host case uses one active window. The many and sink cases submit 64 pulls, one per window, before resolving them. The sink adds numbered chain jobs.

| Engine | Fixture | Calls per arm per pair | Before ns | After ns | Paired change | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| chromium 159.0.8154.6 | clean | 128,000 | 86.72 | 71.09 | -18.67% | 32/32 |
| chromium 159.0.8154.6 | fx | 128,000 | 96.88 | 83.98 | -13.71% | 32/32 |
| chromium 159.0.8154.6 | event | 55,680 | 158.05 | 120.33 | -23.33% | 32/32 |
| chromium 159.0.8154.6 | sparse | 32,000 | 600.00 | 525.00 | -13.09% | 32/32 |
| chromium 159.0.8154.6 | mixed | 128,000 | 108.59 | 86.72 | -20.07% | 32/32 |
| chromium 159.0.8154.6 | host | 10,240 | 1484.37 | 1440.43 | -2.69% | 25/32 |
| chromium 159.0.8154.6 | many | 10,240 | 1464.84 | 1406.25 | -3.38% | 26/32 |
| chromium 159.0.8154.6 | sink | 10,240 | 1425.78 | 1386.72 | -2.75% | 27/32 |
| node v26.14.0 | clean | 128,000 | 103.70 | 80.07 | -22.94% | 32/32 |
| node v26.14.0 | fx | 128,000 | 116.50 | 93.50 | -19.88% | 32/32 |
| node v26.14.0 | event | 55,680 | 179.38 | 143.78 | -20.26% | 32/32 |
| node v26.14.0 | sparse | 32,000 | 738.13 | 643.22 | -13.18% | 32/32 |
| node v26.14.0 | mixed | 128,000 | 126.84 | 103.89 | -17.91% | 31/32 |
| node v26.14.0 | host | 10,240 | 1874.75 | 1829.44 | -1.55% | 22/32 |
| node v26.14.0 | many | 10,240 | 1802.35 | 1750.84 | -3.19% | 26/32 |
| node v26.14.0 | sink | 10,240 | 1798.48 | 1742.55 | -2.09% | 24/32 |

The normalizer saved 20% on the mixed fixture. Across the 64-window service in Chromium, the normalizer and the change to pending pull fields together saved 3.38%. This experiment excludes browser delivery, frame registration, transfers, worker scheduling, guest DSP and painting. Even a 60 ns saving at 6,000 blocks per second amounts to 0.36 ms per second. System CPU and audio deadlines need a separate playback measurement.

## Inspect the samples

From the repository root, run

```sh
gzip -dc docs/performance/rust/runs/flow-processing.json.gz | less
```

For each payload fixture, pair the `base` and `final` timings in each item of `payload[set].measurements[fixture].trials`. For the host, pair the same indices of the `base` and `scratch` arrays in `host[engine].results[fixture].records`. The timing units in both series are nanoseconds per operation.
