# How to return a block of audio

This experiment uses three isolated builds of [e83db17](https://github.com/sandwichfarm/wubl/commit/e83db170a61bc1093b079a9ad1c13671b951339a) on the same Apple M4 Max. It changes only how the guest hands a finished block to its private port. All three builds use FLOW, binary stereo Float32 audio, the same Rust engine, module DSP, UI and transport limits. All three matched the pre-port build over 50 devices and 150 scenarios each, with 1,286,400 stereo frames per transport.

| Arm | Output array | Post to the recipient | Purpose |
| --- | --- | --- | --- |
| fresh-transfer | A new exclusive array | Transfer its backing store | Control |
| fresh-clone | A new exclusive array | Clone it without a transfer list | Measure the effect of replacing ownership transfer with a copy |
| scratch-clone | A private array per processor, cleared before reuse | Same synchronous clone | Isolate allocation versus clearing and reuse |

The latter two builds differ from the control in [the guest runtime](https://github.com/sandwichfarm/wubl/blob/e83db170a61bc1093b079a9ad1c13671b951339a/packages/device/src/runtime.ts). Both clone builds call `active.reply(pull.id, message, undefined)` for a block, omitting transfer selection. The scratch build alone passes `'cloned-on-send'` as the fourth argument to `createDeviceCore`. Each build regenerates the devices and the inline runtime. The test code checks sender detachment or retention as appropriate, independent receiver samples, changing block sizes and unwritten frames.

Sharing scratch storage requires a binding that takes a complete snapshot before returning to the caller. A custom receiver can retain its argument, and sharing in that case would let later renders overwrite previous samples. Every arm retains the separate scheduled task for delivery into the sandbox.

## Playback results

Each trial used 64 modules for 15 measured seconds at a fixed 40 ms horizon. The six orders place each arm first, second and third twice on each host. Each run used a fresh process, with a simulated audio clock on desktop. Playback through startup and drain determines the clean count. CPU is measured across the process tree, with 100% equal to one logical core. Other load is the activity outside the measured processes. Time columns are medians. Replies and XRUNs are totals.

[Every measured run](runs/guest-buffers.jsonl.gz) includes the Studio, layout and helper digests. The two hosts used Chromium 159.0.8154.6 and Electron 45.7.0 with Chromium 156.0.8078.129.

| Host | Arm | Clean | Replies | CPU % | Other load % | Page ms/s | Busiest renderer ms/s | RSS MiB | Reply p99 ms | Margin p5 ms | XRUNs |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium | fresh-transfer | 6/6 | 542,720 | 100.48 | 282.80 | 216.29 | 642.64 | 1623.54 | 7.20 | 42.67 | 0 |
| Chromium | fresh-clone | 6/6 | 542,912 | 100.60 | 283.15 | 218.87 | 634.69 | 1569.74 | 7.10 | 40.00 | 0 |
| Chromium | scratch-clone | 6/6 | 542,912 | 100.02 | 288.50 | 218.16 | 630.58 | 1567.07 | 7.05 | 37.33 | 0 |
| Desktop | fresh-transfer | 6/6 | 542,656 | 127.16 | 278.55 | 235.40 | 716.42 | 1319.82 | 7.60 | 42.67 | 0 |
| Desktop | fresh-clone | 6/6 | 542,528 | 130.40 | 286.70 | 237.78 | 738.38 | 1269.55 | 7.55 | 42.67 | 0 |
| Desktop | scratch-clone | 6/6 | 542,592 | 127.38 | 291.00 | 239.00 | 707.81 | 1260.07 | 7.45 | 42.67 | 0 |

All 3,256,320 requests completed. Cloning a fresh buffer saved 51.5 MiB in Chromium and 53.4 MiB on desktop by paired median. Desktop CPU rose in five of six pairs, with a median increase of 2.84 points. Reusing the buffer saved about 57–60 MiB relative to transfer and left CPU close to even. Chromium's fifth-percentile deadline margin fell by 5.33 ms with reuse.

Keep exclusive transfers as the default. They preserve ownership for retaining receivers and left more headroom on the browser in these trials. The lower memory use of cloning is worth tracking. These short measurements cannot establish how memory behaves during a long session.

## Within-trial changes

Subtract the first arm in each row from the second. The first seven numeric change columns use medians of the six paired differences except the lower CPU count. CPU and other system activity are in percentage points. The last column preserves all process CPU differences in trial order.

| Host | Change | CPU pp | Lower CPU | Other load pp | Page ms/s | Busiest ms/s | RSS MiB | Reply p99 ms | Margin p5 ms | CPU pp per pair |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Chromium | fresh-transfer → fresh-clone | 0.10 | 2/6 | 2.70 | 1.69 | -8.39 | -51.52 | -0.10 | -2.67 | -0.1 / -0.2 / 0.5 / 0.0 / 0.6 / 0.2 |
| Chromium | fresh-clone → scratch-clone | -0.76 | 4/6 | 5.40 | -1.28 | -4.65 | -0.55 | -0.10 | 0.00 | -1.3 / 0.6 / -0.8 / 0.5 / -1.3 / -0.8 |
| Chromium | fresh-transfer → scratch-clone | -0.45 | 4/6 | 8.10 | 2.25 | -10.73 | -56.95 | -0.20 | -5.33 | -1.3 / 0.3 / -0.3 / 0.5 / -0.7 / -0.6 |
| Desktop | fresh-transfer → fresh-clone | 2.84 | 1/6 | 7.25 | 0.30 | 22.94 | -53.37 | -0.05 | 0.00 | 3.0 / 4.9 / 5.6 / 1.2 / -1.0 / 2.6 |
| Desktop | fresh-clone → scratch-clone | -2.73 | 5/6 | 5.00 | 0.15 | -29.41 | -7.74 | -0.10 | 0.00 | 1.1 / -5.2 / -5.3 / -0.6 / -1.4 / -4.1 |
| Desktop | fresh-transfer → scratch-clone | 0.02 | 3/6 | 16.00 | 3.69 | -8.73 | -60.10 | -0.10 | 0.00 | 4.1 / -0.2 / 0.2 / 0.6 / -2.4 / -1.4 |

<details>
<summary>All 36 observations</summary>

| Host | Trial | Arm | CPU % | Other load % | Page ms/s | Busiest ms/s | RSS MiB | Reply p99 ms | Margin p5 ms | Classification |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Chromium | 1 | fresh-transfer | 100.57 | 283.80 | 216.47 | 642.90 | 1590.30 | 7.50 | 42.67 | clean |
| Chromium | 1 | fresh-clone | 100.50 | 266.20 | 217.95 | 635.18 | 1569.77 | 7.40 | 37.33 | clean |
| Chromium | 1 | scratch-clone | 99.23 | 260.90 | 216.38 | 627.16 | 1571.16 | 7.20 | 42.67 | clean |
| Chromium | 2 | fresh-transfer | 100.37 | 288.80 | 217.03 | 643.13 | 1667.17 | 7.20 | 42.67 | clean |
| Chromium | 2 | fresh-clone | 100.14 | 287.30 | 218.31 | 634.07 | 1567.55 | 7.10 | 37.33 | clean |
| Chromium | 2 | scratch-clone | 100.70 | 301.00 | 220.11 | 633.85 | 1565.11 | 7.10 | 37.33 | clean |
| Chromium | 3 | fresh-transfer | 100.46 | 434.70 | 219.08 | 637.97 | 1602.19 | 7.30 | 42.67 | clean |
| Chromium | 3 | fresh-clone | 100.94 | 304.10 | 219.42 | 638.05 | 1567.69 | 7.10 | 42.67 | clean |
| Chromium | 3 | scratch-clone | 100.16 | 278.90 | 218.04 | 632.88 | 1569.03 | 6.90 | 42.67 | clean |
| Chromium | 4 | fresh-transfer | 99.59 | 265.70 | 215.27 | 638.36 | 1682.81 | 7.20 | 42.67 | clean |
| Chromium | 4 | fresh-clone | 99.64 | 272.60 | 217.18 | 628.97 | 1572.97 | 7.00 | 42.67 | clean |
| Chromium | 4 | scratch-clone | 100.10 | 269.70 | 217.61 | 630.95 | 1563.95 | 7.00 | 37.33 | clean |
| Chromium | 5 | fresh-transfer | 100.49 | 281.80 | 216.11 | 642.39 | 1586.47 | 7.20 | 42.67 | clean |
| Chromium | 5 | fresh-clone | 101.13 | 295.90 | 220.36 | 638.00 | 1569.72 | 7.20 | 42.67 | clean |
| Chromium | 5 | scratch-clone | 99.83 | 391.00 | 218.27 | 630.21 | 1607.45 | 7.00 | 37.33 | clean |
| Chromium | 6 | fresh-transfer | 100.54 | 269.50 | 215.36 | 644.67 | 1644.89 | 7.10 | 42.67 | clean |
| Chromium | 6 | fresh-clone | 100.69 | 279.00 | 219.59 | 634.21 | 1576.34 | 7.10 | 37.33 | clean |
| Chromium | 6 | scratch-clone | 99.94 | 298.10 | 218.41 | 630.08 | 1564.16 | 7.30 | 37.33 | clean |
| Desktop | 1 | fresh-transfer | 126.13 | 275.70 | 232.44 | 712.81 | 1309.95 | 7.60 | 42.67 | clean |
| Desktop | 1 | fresh-clone | 129.17 | 282.90 | 235.13 | 738.22 | 1246.03 | 7.60 | 42.67 | clean |
| Desktop | 1 | scratch-clone | 130.23 | 302.70 | 242.51 | 716.39 | 1356.72 | 7.50 | 42.67 | clean |
| Desktop | 2 | fresh-transfer | 127.20 | 273.30 | 233.15 | 718.06 | 1316.05 | 7.80 | 42.67 | clean |
| Desktop | 2 | fresh-clone | 132.14 | 300.30 | 243.53 | 738.53 | 1269.02 | 7.70 | 42.67 | clean |
| Desktop | 2 | scratch-clone | 126.99 | 338.00 | 239.24 | 701.74 | 1259.97 | 7.60 | 42.67 | clean |
| Desktop | 3 | fresh-transfer | 126.83 | 274.20 | 233.33 | 722.18 | 1328.42 | 7.70 | 42.67 | clean |
| Desktop | 3 | fresh-clone | 132.39 | 298.10 | 244.06 | 748.01 | 1289.52 | 7.60 | 42.67 | clean |
| Desktop | 3 | scratch-clone | 127.08 | 279.20 | 236.57 | 704.89 | 1260.17 | 7.70 | 42.67 | clean |
| Desktop | 4 | fresh-transfer | 127.13 | 281.40 | 237.47 | 714.79 | 1323.59 | 7.50 | 42.67 | clean |
| Desktop | 4 | fresh-clone | 128.37 | 282.00 | 235.37 | 731.54 | 1250.33 | 7.50 | 42.67 | clean |
| Desktop | 4 | scratch-clone | 127.74 | 416.30 | 241.62 | 703.92 | 1259.47 | 7.40 | 42.67 | clean |
| Desktop | 5 | fresh-transfer | 129.64 | 283.20 | 241.05 | 725.67 | 1300.83 | 7.40 | 42.67 | clean |
| Desktop | 5 | fresh-clone | 128.59 | 290.50 | 234.41 | 736.33 | 1275.73 | 7.50 | 42.67 | clean |
| Desktop | 5 | scratch-clone | 127.19 | 279.30 | 236.15 | 719.07 | 1246.42 | 7.40 | 42.67 | clean |
| Desktop | 6 | fresh-transfer | 128.99 | 283.30 | 242.36 | 710.81 | 1329.80 | 7.60 | 42.67 | clean |
| Desktop | 6 | fresh-clone | 131.62 | 277.00 | 240.20 | 741.92 | 1270.09 | 7.50 | 42.67 | clean |
| Desktop | 6 | scratch-clone | 127.57 | 267.20 | 238.75 | 710.72 | 1263.66 | 7.40 | 42.67 | clean |

</details>

## Repeat

Build three separate checkouts at the linked revision with the changes listed above. For each host run the [sweep](../../../tests/bench/sweep/README.md) with the same driver. Set `ARM` to the row label, `TRIAL` to the matched trial number, `OUT` to a new JSONL file shared by the runs and `DIST` to the respective Studio directory. Use `CHANNEL=chromium` for the browser. For desktop unset `CHANNEL` and set `TARGET=desktop` and `WUBL_BENCH_DIR` to the packaged directory.

```sh
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
export LAYOUT=dense TRACK_LIMIT=64 THROTTLE_SCOPE=page THROTTLE=1 MODE=lock
node tests/bench/sweep/sweep.mjs 64 1 15 lock
```

With A for fresh-transfer, B for fresh-clone and C for scratch-clone, run ABC, CBA, BCA, BAC, CAB, ACB. Within each trial complete the Chromium runs first and repeat the same order on desktop.
