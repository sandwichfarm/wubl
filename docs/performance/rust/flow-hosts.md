# Choosing the FLOW host

Keep Kehto Web in the parent for FLOW on all three targets. It used less main-thread CPU in 21 of 24 paced pairs. Both hosts delivered every block before 40 ms. Kehto Rust continues to verify published modules natively and in the browser Wasm worker.

[Kehto Web](https://github.com/kehto/web/commit/2c51137c137fd9fff0124160fe7c755e4ce8dcdd) runs its session checks in JavaScript. [Kehto Rust](https://github.com/kehto/rust/commit/b05f31eb67641a06eac37c14af18dbc4289cf251) calls a Rust scheduler compiled to Wasm. Each host authenticates the same signed publication, binds one private port to each opaque frame and grants only FLOW. Both use the same [guest binding](https://github.com/napplet/web/commit/08cd0ade620126edac8a1ea089c4583a261d2100). The guest transfers the actual Float32 buffers. Both receive paths validate ownership, capacity and pending IDs. Neither uses the former INC router.

## Results

The tables give **Kehto Web / Kehto Rust**. Each value is the median across eight trials per host except where noted. A CPU reading of 100% corresponds to one logical core. Δ is the median of paired changes from Web to Rust. The “Rust lower” column counts pairs with less main-thread CPU for Rust.

### Paced processing

A 512-frame block is due every 10.67 ms at 48 kHz. Each frame in the table is a sandboxed module. Chain time runs from dispatch of the source pull to completion of the effect. Ready time starts at the nominal deadline for dispatch, so it includes delays in the timer delivering the next batch. Each p99 is calculated per trial. The final column totals all chains that exceeded a 40 ms lead.

| Frames | Main CPU % | Δ | Rust lower | Chromium CPU % | Pairs | Chain p99 ms | Ready p99 ms | Past 40 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 4.71 / 5.07 | +0.14 | 1/8 | 14.80 / 15.65 | 8 | 0.80 / 0.80 | 2.35 / 2.35 | 0 / 0 |
| 64 | 14.01 / 14.84 | +1.01 | 2/8 | 55.16 / 56.45 | 8 | 2.90 / 2.80 | 4.33 / 4.27 | 0 / 0 |
| 128 | 26.65 / 29.20 | +1.94 | 0/8 | 127.45 / 132.91 | 4 | 7.45 / 7.55 | 8.47 / 8.60 | 0 / 0 |

At 16 and 64 modules every chain was ready within one 10.67 ms interval. With 128 modules, 696 of 384,000 chains exceeded that interval on Web and 476 on Rust. Rust had fewer in four of eight pairs. The largest elapsed times from the nominal dispatch were 14.4 ms on Web and 12.9 ms on Rust. The aggregate counts favor Rust. They did not translate into a consistent reduction in 99th-percentile latency.

### Continuous processing

Each chain requests another block immediately after consuming its previous result. Each trial counts 32,768 replies, half from sources and half from effects. The last column counts chains that took over 10.67 ms. There is no playback clock in this phase.

| Frames | Main µs/reply | Δ | Rust lower | Chromium µs/reply | Pairs | Chain p99 ms | Replies/s | Slower than one block |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 17.73 / 18.64 | +1.01 | 1/8 | 61.83 / 63.34 | 8 | 0.70 / 0.90 | 50879 / 49201 | 0 / 0 |
| 64 | 20.25 / 21.43 | +1.21 | 0/8 | 81.85 / 84.60 | 8 | 3.85 / 3.85 | 29887 / 29600 | 6 / 0 |
| 128 | 21.76 / 23.44 | +1.25 | 1/8 | 99.88 / 103.37 | 4 | 11.10 / 11.40 | 18822 / 18640 | 1748 / 1626 |

### Byte checks and cleanup

| Host | Paced replies | Burst replies | All outputs including warmup | Effect inputs | Retired registrations | Frames remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Kehto Web | 1,248,000 | 786,432 | 2,182,656 | 1,091,328 | 1,688 | 0 |
| Kehto Rust | 1,248,000 | 786,432 | 2,182,656 | 1,091,328 | 1,688 | 0 |

The fixture verified every 32-bit sample in 4,365,312 output buffers and checked the sender's buffer was detached. Every input passed to an effect also transferred ownership. Before timing, each process rejected a changed publication, changed bytes and an unauthorized format. It tested a capacity of two, cancelled one request, refused a late reply, reused credit, preserved two references to the same offset view and its buffer, then revoked a registration with pending work. A replacement registration with the same name had to succeed. Every measured handle drained.

## Method and limitations

[Run the comparison](../../../tests/bench/flow-hosts/README.md). Each arm launched a fresh, muted Chromium 159.0.8154.6 process on an Apple M4 Max running macOS 15.6. Playwright fulfilled a fixed set of static files. The browser then went offline before verification and frame registration. Service workers were blocked. No external relay or signer took part. All 48 launches completed. Pairs alternated host order, rotated module counts and balanced which phase ran first.

The signed guest is a small test processor using the upstream binding directly. Source and effect run in separate frames, so 64 frames represent 32 independent chains. Sources fill a 4,096-byte stereo buffer with a deterministic pattern. Effects invert the sign bit. The parent checks every word of both outputs, verifies the interval and records timestamps. These checks are included in both CPU totals. Each flow permits 256 outstanding pulls. The paced phase issues 750 batches. The browser's high-resolution clock measures processing time. No device driver, host mixer, Studio interface, legacy adapter or physical audio device participates. A 40 ms miss here measures a late chain in this fixture. Actual mixer starvation has a separate counter.

The [Rust parent](https://github.com/kehto/rust/blob/b05f31eb67641a06eac37c14af18dbc4289cf251/crates/shell/src/projection/flow.js) checks payload shape and transfers in JavaScript. It passes metadata including IDs and byte counts to [the scheduler](https://github.com/kehto/rust/blob/b05f31eb67641a06eac37c14af18dbc4289cf251/examples/flow-web/src/lib.rs) for each pull and each result. The [Web parent](https://github.com/kehto/web/blob/2c51137c137fd9fff0124160fe7c755e4ce8dcdd/packages/runtime/src/flow/processor.ts) can inspect pending IDs and update the byte budget inside JavaScript. The trial measures the entire path. It cannot attribute a difference to a single call, data structure or language.

Import time below measures loading the fixture and host modules from local responses. Registration includes verification of the signed processor bytes, frame creation and handshakes. Configuration opens the flows and waits for each processor to confirm its role in the chain. These three measurements happen once per launch, outside either processing phase. The Web fixture's host bundle was 259,981 bytes. The sample Rust host, bindings and Wasm totaled 3,425,608 bytes. These are uncompressed sizes for the two standalone fixtures. The shipped Studio already includes some of the code used here.

Chromium's main-thread clock supplied per-thread time. Chromium's process counters and independent operating-system process snapshots supplied whole-browser time. Both count CPU spent by the measured processes during the interval. Total resident memory sums the process tree and may count shared pages more than once. We retained main-thread and timing observations for every trial. The process set changed during paced trials 13, 14, 23, 24, 41, 42, 45, 46 and burst trials 5, 6, 9, 10, 27, 28, 31, 32. We excluded a pair from the aggregate CPU statistic whenever either arm had an incomplete process count. The number of contributing pairs appears beside the aggregate CPU values.

At 128 frames, a renderer exited during the second phase of each launch. This left four complete first-phase pairs per mode for whole-browser CPU and all eight pairs for main-thread CPU. Rust configured 128 flows faster in all eight trials, with medians of 40.35 ms versus 84.15 ms. Importing the larger host and registering the frames took longer. Adding those three steps together gave Web a median paired advantage of 10.95 ms. The Rust host used more resident memory in all 24 paced pairs, with median paired increases of 34.3, 43.4 and 66.5 MiB at 16, 64 and 128 frames.

[All 48 measurements](runs/flow-hosts.jsonl.gz) retain the outcomes, CPU summaries, process change counts and latency distributions. [Build and trial metadata](runs/flow-hosts.json.gz) include commits, asset hashes, source hashes and the order of every arm. Deltas are Rust minus Web. The last column below counts pairs where Rust had lower cost, lower latency or greater throughput. Equal values count for neither host.

## All paired measurements

### Paced at 48 kHz with 16 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 4.71 | 4.32–5.75 | 5.07 | 4.63–5.63 | +0.14 | +2.9% | 1/8 |
| Chromium CPU % | 14.80 | 14.29–17.14 | 15.65 | 13.58–16.92 | −0.29 | −1.8% | 5/8 |
| OS tree CPU % | 14.79 | 14.36–17.11 | 15.47 | 13.61–16.60 | −0.50 | −3.2% | 5/8 |
| Main µs per reply | 31.37 | 28.76–38.35 | 33.79 | 30.84–37.50 | +0.93 | +2.9% | 1/8 |
| Chromium µs per reply | 98.59 | 95.17–114.47 | 104.23 | 90.46–112.72 | −1.91 | −1.8% | 5/8 |
| RSS at end, MiB | 980.9 | 929.4–1059.9 | 1014.5 | 964.6–1093.7 | +34.3 | +3.6% | 0/8 |
| Chain p99 ms | 0.80 | 0.70–0.90 | 0.80 | 0.70–0.80 | −0.00 | −0.0% | 3/8 |
| Ready p99 ms | 2.35 | 2.23–2.57 | 2.35 | 2.23–2.40 | −0.03 | −1.4% | 5/8 |
| Maximum ready ms | 2.73 | 2.47–3.20 | 2.82 | 2.53–3.27 | +0.12 | +4.2% | 3/8 |
| Timer p99 ms | 1.68 | 1.60–1.77 | 1.67 | 1.60–1.70 | −0.02 | −1.0% | 4/8 |
| Replies/s | 1501.7 | 1501.6–1501.9 | 1501.7 | 1501.5–1501.8 | −0.0 | −0.0% | 3/8 |
| Registration ms | 55.3 | 53.9–56.7 | 55.2 | 53.2–58.0 | +0.1 | +0.1% | 4/8 |
| Configure ms | 4.70 | 3.80–6.90 | 3.75 | 3.50–4.20 | −0.85 | −18.3% | 8/8 |
| Import ms | 9.50 | 8.40–15.60 | 37.40 | 35.50–47.80 | +27.30 | +296.8% | 0/8 |
| Import + register + configure ms | 69.55 | 67.30–79.20 | 96.25 | 93.60–107.20 | +26.60 | +38.9% | 0/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Ready p99 ms | Ready after 10.67 ms | Ready after 40 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 · Web first | 4.39 / 5.16 | 14.62 / 16.25 | 0.80 / 0.80 | 2.23 / 2.40 | 0 / 0 | 0 / 0 |
| 2 · Rust first | 5.05 / 5.16 | 16.49 / 16.12 | 0.80 / 0.80 | 2.40 / 2.37 | 0 / 0 | 0 / 0 |
| 3 · Web first | 4.70 / 5.63 | 14.47 / 16.92 | 0.80 / 0.80 | 2.33 / 2.40 | 0 / 0 | 0 / 0 |
| 4 · Rust first | 4.60 / 4.63 | 14.29 / 13.58 | 0.70 / 0.70 | 2.30 / 2.23 | 0 / 0 | 0 / 0 |
| 5 · Web first | 4.32 / 4.71 | 14.46 / 15.01 | 0.80 / 0.70 | 2.23 / 2.23 | 0 / 0 | 0 / 0 |
| 6 · Rust first | 4.88 / 4.99 | 16.01 / 15.80 | 0.80 / 0.80 | 2.37 / 2.33 | 0 / 0 | 0 / 0 |
| 7 · Web first | 4.72 / 4.89 | 14.98 / 14.50 | 0.80 / 0.70 | 2.37 / 2.27 | 0 / 0 | 0 / 0 |
| 8 · Rust first | 5.75 / 5.36 | 17.14 / 15.49 | 0.90 / 0.80 | 2.57 / 2.40 | 0 / 0 | 0 / 0 |

</details>

### Paced at 48 kHz with 64 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 14.01 | 13.50–14.74 | 14.84 | 14.30–16.96 | +1.01 | +7.2% | 2/8 |
| Chromium CPU % | 55.16 | 52.25–58.04 | 56.45 | 51.23–64.81 | +0.79 | +1.4% | 2/8 |
| OS tree CPU % | 55.04 | 51.91–57.79 | 56.36 | 51.06–64.65 | +1.07 | +1.9% | 2/8 |
| Main µs per reply | 23.33 | 22.49–24.55 | 24.71 | 23.82–28.25 | +1.68 | +7.2% | 2/8 |
| Chromium µs per reply | 91.86 | 87.03–96.67 | 94.01 | 85.30–107.95 | +1.31 | +1.4% | 2/8 |
| RSS at end, MiB | 1250.6 | 1223.9–1295.1 | 1303.7 | 1270.9–1349.0 | +43.4 | +3.5% | 0/8 |
| Chain p99 ms | 2.90 | 2.80–3.00 | 2.80 | 2.70–3.00 | −0.05 | −1.7% | 4/8 |
| Ready p99 ms | 4.33 | 4.23–4.47 | 4.27 | 4.17–4.60 | −0.02 | −0.4% | 4/8 |
| Maximum ready ms | 8.03 | 6.90–8.87 | 7.73 | 6.83–8.40 | −0.28 | −3.3% | 5/8 |
| Timer p99 ms | 1.70 | 1.60–1.77 | 1.63 | 1.57–1.83 | −0.08 | −4.8% | 5/8 |
| Replies/s | 6005.4 | 6005.0–6006.1 | 6005.6 | 6005.3–6006.6 | +0.2 | +0.0% | 6/8 |
| Registration ms | 185.4 | 181.5–188.6 | 184.1 | 177.0–188.8 | −2.1 | −1.1% | 6/8 |
| Configure ms | 15.20 | 9.50–22.20 | 17.70 | 14.90–20.30 | +2.35 | +15.4% | 2/8 |
| Import ms | 8.90 | 8.60–10.80 | 36.15 | 35.10–39.20 | +26.95 | +308.1% | 0/8 |
| Import + register + configure ms | 208.20 | 204.90–214.40 | 237.40 | 233.20–240.90 | +29.40 | +14.1% | 0/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Ready p99 ms | Ready after 10.67 ms | Ready after 40 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 · Rust first | 14.38 / 14.30 | 52.95 / 51.23 | 2.80 / 2.70 | 4.33 / 4.23 | 0 / 0 | 0 / 0 |
| 2 · Web first | 14.60 / 15.51 | 54.01 / 54.65 | 2.90 / 2.90 | 4.47 / 4.47 | 0 / 0 | 0 / 0 |
| 3 · Rust first | 13.90 / 16.96 | 57.43 / 64.81 | 2.90 / 3.00 | 4.33 / 4.60 | 0 / 0 | 0 / 0 |
| 4 · Web first | 13.50 / 14.86 | 55.94 / 58.43 | 2.80 / 2.80 | 4.23 / 4.23 | 0 / 0 | 0 / 0 |
| 5 · Rust first | 14.74 / 14.34 | 54.37 / 51.99 | 2.90 / 2.70 | 4.40 / 4.17 | 0 / 0 | 0 / 0 |
| 6 · Web first | 13.76 / 14.87 | 52.25 / 52.74 | 2.90 / 2.70 | 4.43 / 4.17 | 0 / 0 | 0 / 0 |
| 7 · Rust first | 14.11 / 14.81 | 58.04 / 58.98 | 3.00 / 2.90 | 4.33 / 4.30 | 0 / 0 | 0 / 0 |
| 8 · Web first | 13.51 / 14.71 | 56.26 / 58.25 | 2.80 / 2.80 | 4.23 / 4.30 | 0 / 0 | 0 / 0 |

</details>

### Paced at 48 kHz with 128 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 26.65 | 25.72–29.06 | 29.20 | 27.58–31.92 | +1.94 | +7.4% | 0/8 |
| Chromium CPU % | 127.45 | 126.18–134.36 | 132.91 | 129.36–135.76 | +3.93 | +3.1% | 1/4 |
| OS tree CPU % | 127.37 | 126.23–134.04 | 132.61 | 129.02–135.50 | +3.65 | +2.9% | 1/4 |
| Main µs per reply | 22.20 | 21.43–24.21 | 24.32 | 22.98–26.60 | +1.61 | +7.4% | 0/8 |
| Chromium µs per reply | 106.20 | 105.14–111.96 | 110.73 | 107.77–113.10 | +3.26 | +3.1% | 1/4 |
| RSS at end, MiB | 1573.7 | 1533.2–1600.8 | 1648.4 | 1620.5–1675.7 | +66.5 | +4.2% | 0/8 |
| Chain p99 ms | 7.45 | 7.30–8.40 | 7.55 | 7.40–8.00 | +0.10 | +1.4% | 3/8 |
| Ready p99 ms | 8.47 | 8.30–9.07 | 8.60 | 8.47–8.87 | +0.17 | +2.0% | 2/8 |
| Maximum ready ms | 12.42 | 11.90–14.37 | 11.88 | 11.23–12.90 | −0.93 | −7.5% | 6/8 |
| Timer p99 ms | 1.40 | 1.37–1.43 | 1.37 | 1.33–1.47 | −0.03 | −2.4% | 5/8 |
| Replies/s | 12004.7 | 12003.5–12005.1 | 12004.7 | 12001.2–12006.5 | +0.2 | +0.0% | 5/8 |
| Registration ms | 394.4 | 383.1–403.2 | 417.6 | 405.3–447.3 | +28.6 | +7.3% | 0/8 |
| Configure ms | 84.15 | 67.50–89.90 | 40.35 | 36.40–55.20 | −43.05 | −52.3% | 8/8 |
| Import ms | 9.25 | 8.90–13.20 | 36.30 | 34.10–40.20 | +27.15 | +299.4% | 0/8 |
| Import + register + configure ms | 486.70 | 474.00–496.10 | 493.00 | 486.30–542.70 | +10.95 | +2.3% | 1/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Ready p99 ms | Ready after 10.67 ms | Ready after 40 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 · Web first | 27.15 / 30.25 | 127.53 / 135.76 | 7.50 / 8.00 | 8.50 / 8.83 | 82 / 108 | 0 / 0 |
| 2 · Rust first | 29.06 / 29.78 | 134.36 / 133.76 | 7.80 / 7.50 | 8.67 / 8.63 | 103 / 60 | 0 / 0 |
| 3 · Web first | 27.83 / 31.92 | — / — | 8.30 / 8.00 | 8.83 / 8.87 | 150 / 108 | 0 / 0 |
| 4 · Rust first | 25.88 / 27.75 | — / — | 7.40 / 7.60 | 8.33 / 8.50 | 43 / 56 | 0 / 0 |
| 5 · Web first | 25.72 / 29.19 | 126.18 / 132.05 | 7.40 / 7.60 | 8.43 / 8.67 | 64 / 68 | 0 / 0 |
| 6 · Rust first | 26.15 / 28.16 | 127.37 / 129.36 | 7.30 / 7.40 | 8.40 / 8.57 | 32 / 33 | 0 / 0 |
| 7 · Web first | 26.07 / 27.58 | — / — | 7.30 / 7.40 | 8.30 / 8.47 | 36 / 15 | 0 / 0 |
| 8 · Rust first | 28.69 / 29.21 | — / — | 8.40 / 7.40 | 9.07 / 8.50 | 186 / 28 | 0 / 0 |

</details>

### Continuous bursts with 16 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 89.32 | 86.62–90.51 | 91.29 | 89.83–92.55 | +2.71 | +3.1% | 1/8 |
| Chromium CPU % | 308.69 | 304.95–317.14 | 310.60 | 308.25–317.49 | +1.86 | +0.6% | 2/8 |
| OS tree CPU % | 300.95 | 298.58–310.21 | 303.23 | 300.32–311.09 | +0.94 | +0.3% | 2/8 |
| Main µs per reply | 17.73 | 17.15–18.83 | 18.64 | 17.64–18.87 | +1.01 | +5.7% | 1/8 |
| Chromium µs per reply | 61.83 | 58.93–66.91 | 63.34 | 58.99–66.19 | +2.16 | +3.5% | 2/8 |
| RSS at end, MiB | 1011.9 | 988.3–1060.3 | 1040.1 | 996.5–1086.0 | +23.7 | +2.2% | 0/8 |
| Chain p99 ms | 0.70 | 0.60–1.00 | 0.90 | 0.80–1.00 | +0.20 | +29.2% | 2/8 |
| Replies/s | 50878.6 | 46100.2–52707.1 | 49201.4 | 48103.3–52563.4 | −847.0 | −1.7% | 2/8 |
| Registration ms | 55.3 | 53.9–56.7 | 55.2 | 53.2–58.0 | +0.1 | +0.1% | 4/8 |
| Configure ms | 4.70 | 3.80–6.90 | 3.75 | 3.50–4.20 | −0.85 | −18.3% | 8/8 |
| Import ms | 9.50 | 8.40–15.60 | 37.40 | 35.50–47.80 | +27.30 | +296.8% | 0/8 |
| Import + register + configure ms | 69.55 | 67.30–79.20 | 96.25 | 93.60–107.20 | +26.60 | +38.9% | 0/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Replies/s | Chain over 10.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · Web first | 88.98 / 92.55 | 306.47 / 309.11 | 0.60 / 1.00 | 51048.4 / 52563.4 | 0 / 0 |
| 2 · Rust first | 90.22 / 91.57 | 309.77 / 311.71 | 0.60 / 0.90 | 52707.1 / 49304.8 | 0 / 0 |
| 3 · Web first | 87.74 / 91.11 | 310.26 / 315.90 | 1.00 / 0.90 | 49379.1 / 48387.5 | 0 / 0 |
| 4 · Rust first | 86.66 / 90.62 | 304.95 / 317.49 | 0.80 / 1.00 | 48812.8 / 48110.4 | 0 / 0 |
| 5 · Web first | 90.24 / 92.45 | 307.16 / 308.94 | 0.60 / 0.80 | 51611.3 / 51352.5 | 0 / 0 |
| 6 · Rust first | 89.67 / 91.47 | 310.47 / 309.50 | 0.60 / 1.00 | 50716.6 / 49098.0 | 0 / 0 |
| 7 · Web first | 90.51 / 90.40 | 317.14 / 315.65 | 0.90 / 0.90 | 51040.5 / 48103.3 | 0 / 0 |
| 8 · Rust first | 86.62 / 89.83 | 307.61 / 308.25 | 1.00 / 0.90 | 46100.2 / 50004.6 | 0 / 0 |

</details>

### Continuous bursts with 64 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 60.55 | 58.05–62.66 | 64.18 | 61.56–65.84 | +3.70 | +6.2% | 0/8 |
| Chromium CPU % | 244.75 | 237.88–252.79 | 247.42 | 237.53–261.78 | +1.42 | +0.6% | 1/8 |
| OS tree CPU % | 240.83 | 234.05–248.59 | 243.98 | 233.50–258.19 | +2.36 | +1.0% | 1/8 |
| Main µs per reply | 20.25 | 19.69–20.79 | 21.43 | 20.64–22.18 | +1.21 | +6.0% | 0/8 |
| Chromium µs per reply | 81.85 | 76.24–88.51 | 84.60 | 75.59–91.16 | +1.63 | +1.9% | 2/8 |
| RSS at end, MiB | 1249.3 | 1237.0–1268.9 | 1304.4 | 1298.5–1310.5 | +56.4 | +4.5% | 0/8 |
| Chain p99 ms | 3.85 | 2.90–4.70 | 3.85 | 3.00–4.30 | −0.15 | −3.4% | 5/8 |
| Replies/s | 29887.4 | 28454.3–31492.6 | 29600.0 | 27830.8–31937.6 | −61.7 | −0.2% | 3/8 |
| Registration ms | 185.4 | 181.5–188.6 | 184.1 | 177.0–188.8 | −2.1 | −1.1% | 6/8 |
| Configure ms | 15.20 | 9.50–22.20 | 17.70 | 14.90–20.30 | +2.35 | +15.4% | 2/8 |
| Import ms | 8.90 | 8.60–10.80 | 36.15 | 35.10–39.20 | +26.95 | +308.1% | 0/8 |
| Import + register + configure ms | 208.20 | 204.90–214.40 | 237.40 | 233.20–240.90 | +29.40 | +14.1% | 0/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Replies/s | Chain over 10.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · Rust first | 59.10 / 63.74 | 248.91 / 261.78 | 4.40 / 4.30 | 28936.8 / 29914.2 | 6 / 0 |
| 2 · Web first | 59.15 / 61.56 | 251.63 / 253.26 | 4.50 / 4.30 | 28476.6 / 27830.8 | 0 / 0 |
| 3 · Rust first | 62.29 / 64.89 | 237.88 / 238.41 | 3.00 / 3.60 | 30727.7 / 29285.9 | 0 / 0 |
| 4 · Web first | 62.66 / 64.63 | 238.55 / 237.53 | 3.30 / 3.00 | 31053.8 / 31027.4 | 0 / 0 |
| 5 · Rust first | 58.17 / 61.80 | 252.79 / 257.53 | 4.70 / 4.20 | 29047.1 / 28728.7 | 0 / 0 |
| 6 · Web first | 58.05 / 62.11 | 249.14 / 257.52 | 4.70 / 4.10 | 28454.3 / 28847.6 | 0 / 0 |
| 7 · Rust first | 61.95 / 65.72 | 240.60 / 241.59 | 2.90 / 3.20 | 31077.4 / 30980.4 | 0 / 0 |
| 8 · Web first | 61.94 / 65.84 | 239.74 / 240.94 | 2.90 / 3.00 | 31492.6 / 31937.6 | 0 / 0 |

</details>

### Continuous bursts with 128 frames

| Metric | Web | Web range | Rust | Rust range | Paired Δ | Paired Δ % | Rust better |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Main CPU % | 40.02 | 39.42–43.94 | 43.73 | 42.19–46.45 | +2.62 | +6.6% | 0/8 |
| Chromium CPU % | 181.71 | 181.46–182.40 | 185.85 | 184.45–187.09 | +4.16 | +2.3% | 0/4 |
| OS tree CPU % | 179.84 | 179.75–180.27 | 184.28 | 183.04–184.89 | +4.20 | +2.3% | 0/4 |
| Main µs per reply | 21.76 | 21.00–23.31 | 23.44 | 22.19–26.83 | +1.25 | +5.8% | 1/8 |
| Chromium µs per reply | 99.88 | 96.75–101.66 | 103.37 | 102.22–112.05 | +5.14 | +5.3% | 0/4 |
| RSS at end, MiB | 1477.6 | 1412.7–1542.7 | 1567.7 | 1514.0–1611.7 | +86.3 | +5.9% | 0/8 |
| Chain p99 ms | 11.10 | 9.90–11.80 | 11.40 | 10.70–11.90 | +0.25 | +2.2% | 4/8 |
| Replies/s | 18822.0 | 17869.9–19176.0 | 18640.4 | 16713.3–19719.6 | +82.9 | +0.4% | 5/8 |
| Registration ms | 394.4 | 383.1–403.2 | 417.6 | 405.3–447.3 | +28.6 | +7.3% | 0/8 |
| Configure ms | 84.15 | 67.50–89.90 | 40.35 | 36.40–55.20 | −43.05 | −52.3% | 8/8 |
| Import ms | 9.25 | 8.90–13.20 | 36.30 | 34.10–40.20 | +27.15 | +299.4% | 0/8 |
| Import + register + configure ms | 486.70 | 474.00–496.10 | 493.00 | 486.30–542.70 | +10.95 | +2.3% | 1/8 |

<details>
<summary>All eight pairs, Web / Rust</summary>

| Pair | Main CPU % | Chromium CPU % | Chain p99 ms | Replies/s | Chain over 10.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · Web first | 43.94 / 46.45 | — / — | 11.50 / 10.80 | 18869.1 / 19036.8 | 256 / 204 |
| 2 · Rust first | 42.67 / 44.01 | — / — | 11.10 / 10.70 | 19084.4 / 19719.6 | 243 / 185 |
| 3 · Web first | 39.62 / 44.81 | 181.50 / 187.09 | 11.20 / 11.90 | 17869.9 / 16713.3 | 168 / 238 |
| 4 · Rust first | 39.79 / 42.29 | 181.92 / 186.29 | 9.90 / 11.90 | 18206.5 / 18244.0 | 154 / 203 |
| 5 · Web first | 41.40 / 43.74 | — / — | 11.10 / 10.90 | 19144.7 / 19273.0 | 255 / 190 |
| 6 · Rust first | 40.25 / 43.73 | — / — | 11.80 / 10.80 | 19176.0 / 19719.6 | 354 / 192 |
| 7 · Web first | 39.46 / 42.19 | 182.40 / 184.45 | 11.00 / 11.90 | 18311.3 / 17818.4 | 174 / 207 |
| 8 · Rust first | 39.42 / 42.93 | 181.46 / 185.41 | 10.20 / 11.90 | 18775.0 / 17998.5 | 144 / 207 |

</details>
