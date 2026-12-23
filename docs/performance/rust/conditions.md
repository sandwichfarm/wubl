# Conditions during local performance comparisons

The local comparisons use the same Apple M4 Max and macOS 15.6. A separate process samples power source, thermal state, low power mode, one-minute load and CPU counters every five seconds and at the end of each run. Its record includes the output sizes at each sample. When a condition changes we can locate the affected trials by the number of bytes written. Measurements can miss shorter changes.

The thermal and low power columns give the highest recorded values. Zero means nominal thermal state and low power mode off, respectively. CPU gives the percentage of non-idle ticks across the whole computer, including unrelated activity, over each interval. Load gives the median one-minute load average. Capture gives the median time spent reading the counters and power state, before writing the record. Elapsed time includes any wait for load to fall.

## Visits and publishing after packing the registry

| Comparison | Seconds | Power | Samples | Thermal | Low power | CPU median / peak % | Load | Capture µs |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Startup | 90.9 | battery | 20 | 0 | 0 | 35.3 / 42.1 | 8.2 | 205 |
| Community | 772.9 | battery | 156 | 0 | 0 | 15.0 / 32.4 | 3.5 | 230 |
| Compressed visits | 145.9 | battery | 31 | 0 | 0 | 17.6 / 30.5 | 4.9 | 221 |

The [startup](registry.md#earlier-registry-comparison), [publishing](publishing.md#earlier-registry-comparison) and [compressed visits](registry.md#compressed-visits) compare the same two Studio builds. All 207 [condition samples](runs/visit-conditions.json.gz) recorded battery power, nominal temperature and low power mode off. In the first row the output columns track the local and delayed visits. The last row tracks 100, 20 and 5 Mbit/s in that order.

## Initial visits and publishing

| Comparison | Seconds | Power | Samples | Thermal | Low power | CPU median / peak % | Load | Capture µs |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Startup | 90.0 | battery | 19 | 0 | 0 | 45.3 / 65.2 | 9.1 | 197 |
| Community | 922.5 | AC + battery | 185 | 0 | 0 | 38.5 / 99.0 | 7.7 | 223 |

The [first startup series](startup.md#initial-document-comparison) ran on battery. In the [publishing comparison](publishing.md#initial-document-comparison) the Mac returned to AC power between 175.1 and 180.1 seconds, during the port’s first 15-second control period. Both bounding samples show 1,386 bytes of output. The reference had already completed its first session on battery. Both later pairs ran on AC. The initial comparison is kept separate so the change in power is visible.

[All 204 condition samples](runs/initial-conditions.json.gz) include elapsed times and output sizes. The startup columns correspond to the local and delayed files, in that order. The publishing column follows the original log, including the fixture announcement and session headers.
