# Community catalogue and relay performance

All 16 runs delivered the expected 400 signed clips once each, in the correct slots. Fetching the complete result took **129.277 ms** on loopback with the Rust policy module, down from **133.561 ms**. The first result took **0.574 ms longer**. Both SQLite implementations had faster median full streams. Streaming the warm in-memory catalogue was slower.

These tests exercise the [Nostr package](../../packages/nostr/README.md) in Node, including the browser-compatible Applesauce client and the [Rust policies](../../rust/community/src/lib.rs) compiled to WebAssembly. They used no public relay or audio hardware. The timings exclude browser rendering, desktop native relay IPC and audio processing.

## Catalogue and loopback

Each cell gives a median in milliseconds followed by the minimum and maximum. Change compares the displayed medians. Negative values mean less elapsed time. The last column counts pairs in which the Rust build finished sooner. See the [individual trials](#catalogue-observations).

| Backend | Measurement | Baseline ms | Rust ms | Change | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| SQLite | Cold first | 3.590 (3.477–4.077) | 3.539 (3.398–3.740) | −1.4% | 4/8 |
| SQLite | Cold all | 118.718 (114.151–166.355) | 113.381 (111.969–114.831) | −4.5% | 8/8 |
| SQLite | Warm first | 0.700 (0.679–1.010) | 0.689 (0.663–0.716) | −1.6% | 5/8 |
| SQLite | Warm all | 24.458 (23.711–38.899) | 21.813 (21.382–22.496) | −10.8% | 8/8 |
| SQLite | Warm query | 19.160 (18.204–19.981) | 16.895 (16.017–17.194) | −11.8% | 8/8 |
| SQLite | One coordinate | 0.070 (0.067–0.072) | 0.062 (0.059–0.067) | −11.4% | 8/8 |
| sql.js | Cold first | 7.620 (7.341–8.032) | 7.504 (7.433–7.825) | −1.5% | 5/8 |
| sql.js | Cold all | 131.535 (130.846–149.363) | 127.709 (124.767–131.292) | −2.9% | 8/8 |
| sql.js | Warm first | 1.105 (1.065–1.180) | 1.118 (1.044–1.137) | +1.2% | 4/8 |
| sql.js | Warm all | 31.655 (30.362–40.140) | 28.830 (27.402–29.298) | −8.9% | 8/8 |
| sql.js | Warm query | 18.723 (18.415–19.272) | 16.953 (16.284–17.455) | −9.5% | 8/8 |
| sql.js | One coordinate | 0.096 (0.093–0.097) | 0.089 (0.089–0.098) | −7.3% | 7/8 |
| Memory | Warm first | 0.737 (0.698–0.767) | 1.136 (0.746–2.175) | +54.1% | 1/8 |
| Memory | Warm all | 9.020 (8.808–12.279) | 10.989 (9.031–12.123) | +21.8% | 2/8 |
| Memory | Warm query | 6.796 (6.541–7.915) | 6.809 (6.533–7.177) | +0.2% | 3/8 |
| Memory | One coordinate | 0.137 (0.131–0.141) | 0.134 (0.128–0.146) | −2.2% | 4/8 |
| Loopback | First | 14.753 (14.298–20.588) | 15.327 (14.620–15.932) | +3.9% | 2/8 |
| Loopback | All | 133.561 (130.170–154.973) | 129.277 (127.577–132.984) | −3.2% | 7/8 |

The [benchmark](../../packages/nostr/test/benchmark.mjs) generates 500 signed clips from eight identities. The A minor filter matches 400. Each process checks the complete result against the expected event IDs. SQLite uses `node:sqlite`. The sql.js run opens the same snapshot inside Node. Cold streams start with an empty verification cache. Warm streams run after verification. The in-memory store verifies during insertion, so it has only warm observations. Opening SQLite, signing the fixtures and initializing Wasm occur outside the timed streams. One coordinate is the median of 21 distinct warm lookups per process.

The loopback timer includes connection setup. One relay stays silent while the second sends 440 EVENT frames in oldest-first order, including 40 duplicates. The client must contact both relays, assign stable slots to all 400 unique events and return the correct newest-first order from its catalogue.

### Slower paths

The warm memory stream took an extra **0.399 ms** to the first result and **1.969 ms** through all results. The first result was slower in seven of eight pairs and the full stream in six. For scale, exploratory two-sided exact sign tests give `p = 0.0703` and `p = 0.2891` respectively, assuming independent pairs with equally likely directions. Eight pairs on one machine and multiple measured endpoints leave substantial uncertainty. These observed slowdowns merit follow-up. The synchronous warm memory query changed by only **0.013 ms**.

Other increases were **0.013 ms** to the first warm sql.js row and **0.574 ms** to the first loopback row. The range of first-row times overlapped for each backend. End-to-end performance depends on more than the isolated operations below.

A separate check with the [corrected module](https://github.com/sandwichfarm/wubl/commit/18211649b2df182484bd4629993531626014b91d) ran while other builds were active. The warm memory stream again took longer, from 0.732 to 0.827 ms for the first row and from 9.166 to 10.864 ms for all rows. Six and seven of the eight pairs were slower respectively. The different load conditions keep this check separate from the primary comparison.

## Individual operations

The same process alternated the order of two implementations over 16 pairs after a warm-up batch for each. The benchmark checks equal outputs before timing. Each observation is the elapsed batch time divided by the number of calls. Values are in microseconds per call. See the [individual batches](#operation-observations).

| Operation | Calls per batch | Baseline µs | Rust µs | Change | Faster pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Copy and check one envelope | 1000 | 9.431 (8.908–10.035) | 2.900 (2.608–3.403) | −69.3% | 16/16 |
| 20 authors, 10 connections | 120 | 34.814 (34.126–67.195) | 10.765 (8.094–13.908) | −69.1% | 16/16 |
| 1,000 authors, 20 connections | 5 | 1361.763 (1337.050–1570.608) | 187.083 (173.858–325.567) | −86.3% | 16/16 |

The envelope fixture contains Unicode text and 18 tags. Copying includes shape and size checks. A conservative upper bound lets ordinary events avoid serializing a second copy, while larger events receive an exact UTF-8 byte count. Signature verification is excluded here.

Relay selection compares Applesauce Core 7.2.0 with the [packed graph adapter](../../packages/nostr/src/outbox.ts) and [Rust selector](../../rust/community/src/outbox.rs). Each author lists seven relays from a pool of 417. Both implementations cap the result at four relays per author. The Rust timing includes packing, crossing the Wasm boundary and constructing the result.

## Repeat the comparison

The measured package sources correspond to [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and [40f72c8](https://github.com/sandwichfarm/wubl/commit/40f72c8bd0a2b2e5b2891204da9378a98f3b52b4). The measured 34,583-byte Wasm module predates [1821164](https://github.com/sandwichfarm/wubl/commit/18211649b2df182484bd4629993531626014b91d), which prevents malformed JavaScript numbers from matching public directory kinds after integer conversion. The fixtures use valid kinds.

The measurements used Node 26.14.0 on macOS arm64 and Applesauce Relay 7.3.0. Follow the [build requirements](../rust.md#build-requirements). From the current checkout, prepare two sibling worktrees and run the [comparison script](../../packages/nostr/test/compare-community.mjs) with other builds and benchmarks paused.

```sh
pnpm install --frozen-lockfile
git worktree add --detach ../wubl-before 7023da45137667b2fc06129a4b33eb51a95f6f21
git worktree add --detach ../wubl-measured 40f72c8bd0a2b2e5b2891204da9378a98f3b52b4
(cd ../wubl-before && pnpm install --frozen-lockfile)
(cd ../wubl-measured && pnpm install --frozen-lockfile && pnpm --filter @wubl/nostr build:community)
node packages/nostr/test/compare-community.mjs ../wubl-before ../wubl-measured > community.json
```

To compare the baseline against the current checkout instead, run these two commands.

```sh
pnpm --filter @wubl/nostr build:community
node packages/nostr/test/compare-community.mjs ../wubl-before > community-current.json
```

The script writes all pairs and summary statistics as JSON. It runs a new Node process per catalogue observation. Four groups alternate ABBA and BAAB. A denotes the baseline and B the Rust build. Each table below always displays A / B, regardless of execution order.

## Catalogue observations

All entries are in milliseconds. Each row represents two adjacent process runs.

<details>
<summary>SQLite through node:sqlite</summary>

| Pair | Order | Cold first | Cold all | Warm first | Warm all | Warm query | One coordinate |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | AB | 3.880 / 3.485 | 124.945 / 111.969 | 1.010 / 0.696 | 30.737 / 22.163 | 18.204 / 17.108 | 0.069 / 0.062 |
| 2 | BA | 3.593 / 3.469 | 117.127 / 112.838 | 0.691 / 0.702 | 26.216 / 21.391 | 19.131 / 16.927 | 0.071 / 0.061 |
| 3 | BA | 3.486 / 3.471 | 117.621 / 113.925 | 0.690 / 0.684 | 24.174 / 22.496 | 19.190 / 16.736 | 0.072 / 0.062 |
| 4 | AB | 3.477 / 3.594 | 114.878 / 114.050 | 0.704 / 0.716 | 24.086 / 21.832 | 19.238 / 16.862 | 0.071 / 0.059 |
| 5 | AB | 3.655 / 3.659 | 122.402 / 112.658 | 0.719 / 0.663 | 24.327 / 21.382 | 18.555 / 17.194 | 0.070 / 0.063 |
| 6 | BA | 3.587 / 3.740 | 119.814 / 113.996 | 0.696 / 0.691 | 24.588 / 21.793 | 19.981 / 16.997 | 0.067 / 0.059 |
| 7 | BA | 4.077 / 3.398 | 166.355 / 114.831 | 0.997 / 0.668 | 38.899 / 21.673 | 19.100 / 16.017 | 0.069 / 0.063 |
| 8 | AB | 3.477 / 3.593 | 114.151 / 112.573 | 0.679 / 0.686 | 23.711 / 21.927 | 19.502 / 16.269 | 0.069 / 0.067 |

</details>

<details>
<summary>sql.js in Node</summary>

| Pair | Order | Cold first | Cold all | Warm first | Warm all | Warm query | One coordinate |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | AB | 8.032 / 7.477 | 131.163 / 126.037 | 1.100 / 1.123 | 30.362 / 29.298 | 18.689 / 16.947 | 0.097 / 0.089 |
| 2 | BA | 7.456 / 7.825 | 134.844 / 131.292 | 1.109 / 1.129 | 33.206 / 28.904 | 19.272 / 17.076 | 0.097 / 0.091 |
| 3 | BA | 7.341 / 7.664 | 133.350 / 127.232 | 1.140 / 1.103 | 32.250 / 28.192 | 18.588 / 16.463 | 0.096 / 0.093 |
| 4 | AB | 7.609 / 7.643 | 130.846 / 128.401 | 1.065 / 1.044 | 31.425 / 28.805 | 18.681 / 17.455 | 0.093 / 0.098 |
| 5 | AB | 7.725 / 7.527 | 131.907 / 124.767 | 1.075 / 1.092 | 31.793 / 28.117 | 19.178 / 16.960 | 0.093 / 0.089 |
| 6 | BA | 7.551 / 7.475 | 130.935 / 129.549 | 1.123 / 1.113 | 31.384 / 28.855 | 19.179 / 16.893 | 0.097 / 0.089 |
| 7 | BA | 7.827 / 7.480 | 149.363 / 128.186 | 1.089 / 1.126 | 40.140 / 27.402 | 18.756 / 16.284 | 0.096 / 0.089 |
| 8 | AB | 7.632 / 7.433 | 131.107 / 125.933 | 1.180 / 1.137 | 31.517 / 29.021 | 18.415 / 17.015 | 0.094 / 0.089 |

</details>

<details>
<summary>Warm memory and loopback</summary>

| Pair | Order | Memory first | Memory all | Memory query | One coordinate | Loopback first | Loopback all |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | AB | 0.729 / 0.756 | 8.996 / 11.452 | 6.815 / 6.841 | 0.136 / 0.132 | 14.881 / 15.295 | 134.441 / 130.813 |
| 2 | BA | 0.740 / 2.175 | 9.002 / 12.123 | 6.697 / 7.177 | 0.131 / 0.135 | 14.351 / 15.599 | 131.178 / 129.947 |
| 3 | BA | 0.767 / 1.493 | 8.965 / 11.083 | 6.776 / 6.952 | 0.132 / 0.144 | 14.847 / 15.075 | 135.633 / 128.222 |
| 4 | AB | 0.725 / 1.696 | 9.215 / 10.192 | 6.631 / 6.689 | 0.141 / 0.132 | 14.659 / 15.621 | 130.455 / 132.984 |
| 5 | AB | 0.750 / 0.746 | 11.154 / 10.894 | 7.915 / 6.804 | 0.138 / 0.139 | 20.588 / 15.203 | 143.473 / 128.594 |
| 6 | BA | 0.734 / 0.779 | 9.038 / 10.792 | 6.541 / 6.814 | 0.131 / 0.128 | 14.298 / 15.932 | 130.170 / 129.843 |
| 7 | BA | 0.749 / 0.759 | 12.279 / 9.031 | 7.270 / 6.574 | 0.137 / 0.131 | 19.768 / 14.620 | 154.973 / 128.711 |
| 8 | AB | 0.698 / 2.008 | 8.808 / 11.438 | 7.013 / 6.533 | 0.138 / 0.146 | 14.534 / 15.359 | 132.681 / 127.577 |

</details>

<details>
<summary>Separate post-fix run during concurrent builds, in milliseconds</summary>

| Pair | Order | Memory first | Memory all | Memory query | Loopback first | Loopback all |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | AB | 0.910 / 0.793 | 10.727 / 10.833 | 7.139 / 9.874 | 14.676 / 16.803 | 142.257 / 142.040 |
| 2 | BA | 0.818 / 0.844 | 13.250 / 10.855 | 7.899 / 7.154 | 22.855 / 16.551 | 184.112 / 141.244 |
| 3 | BA | 0.698 / 0.827 | 8.915 / 11.046 | 6.566 / 6.756 | 14.960 / 15.361 | 137.150 / 132.983 |
| 4 | AB | 0.735 / 0.763 | 8.926 / 10.603 | 6.573 / 7.175 | 14.240 / 15.724 | 132.855 / 136.051 |
| 5 | AB | 0.843 / 0.826 | 9.203 / 10.873 | 7.027 / 10.673 | 14.599 / 16.087 | 137.686 / 137.418 |
| 6 | BA | 0.722 / 0.785 | 9.189 / 10.604 | 7.165 / 7.136 | 15.030 / 15.088 | 137.422 / 138.958 |
| 7 | BA | 0.730 / 2.138 | 9.143 / 11.877 | 6.996 / 7.102 | 15.473 / 15.815 | 138.036 / 134.859 |
| 8 | AB | 0.722 / 1.599 | 9.016 / 11.468 | 6.861 / 7.103 | 15.217 / 15.230 | 137.452 / 135.404 |

</details>

## Operation observations

<details>
<summary>Microseconds per call, rounded to six decimal places</summary>

| Pair | Order | Envelope | 20 authors | 1,000 authors |
| ---: | --- | ---: | ---: | ---: |
| 1 | AB | 10.035209 / 3.403000 | 67.194792 / 11.506600 | 1570.608400 / 311.258200 |
| 2 | BA | 9.468875 / 3.194792 | 67.010067 / 11.621875 | 1534.233400 / 325.566600 |
| 3 | AB | 9.376958 / 2.902167 | 58.197917 / 11.873608 | 1492.058400 / 208.700000 |
| 4 | BA | 9.306917 / 2.918417 | 36.353467 / 11.404858 | 1345.266800 / 182.000000 |
| 5 | AB | 9.311125 / 2.819334 | 37.381600 / 13.908333 | 1349.725000 / 243.250000 |
| 6 | BA | 9.093250 / 2.860667 | 34.816317 / 11.042358 | 1360.200000 / 187.025000 |
| 7 | AB | 9.560250 / 2.897334 | 34.289933 / 11.255208 | 1361.491800 / 183.675000 |
| 8 | BA | 9.584125 / 2.829417 | 34.186458 / 11.703475 | 1362.033400 / 178.500000 |
| 9 | AB | 9.473333 / 2.931000 | 34.363192 / 10.371875 | 1366.808400 / 187.141800 |
| 10 | BA | 8.907583 / 2.912792 | 35.678475 / 10.488192 | 1372.716800 / 179.650000 |
| 11 | AB | 9.601292 / 2.924167 | 34.668400 / 8.321875 | 1358.183400 / 209.233400 |
| 12 | BA | 9.324792 / 2.917583 | 34.125692 / 8.458675 | 1351.883400 / 212.766600 |
| 13 | AB | 9.393792 / 2.676083 | 34.587500 / 8.935075 | 1373.666600 / 179.250000 |
| 14 | BA | 9.596333 / 2.607833 | 34.967017 / 8.405558 | 1337.050000 / 173.858200 |
| 15 | AB | 9.174375 / 2.657084 | 34.811808 / 8.094442 | 1350.016800 / 217.991600 |
| 16 | BA | 9.485667 / 2.727458 | 34.728475 / 8.197567 | 1366.550000 / 186.308200 |

</details>
