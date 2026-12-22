# Transport status polling

The studio and hardware feedback loop ask which clip a listener hears at the current frame. The first Rust port allocated a vector and copied five numbers into JavaScript for each track. A single resident record now belongs to each planner. The JavaScript reader snapshots it into the same result object shape as before. If Wasm memory grows, the old typed view is detached and a later read establishes a fresh view. Output objects held by the editor remain independent.

With 64 tracks the initial Rust cost of a complete poll fell from **5.678 to 0.999 µs** in the paired comparison. In a separate comparison against the original TypeScript, the new median was 0.818 µs against 0.557 µs. A paired difference of 0.262 µs per refresh would amount to 0.016 ms of additional work per second at 60 Hz. This isolated measurement does not include layout, display or device traffic.

## Method

The [runner](../../../tests/bench/sweep/track-status.mjs) imports each worktree's own public engine. It schedules a scene, advances playback and queues stops on every third track. The correctness pass compares all fields at five frames for every track and one invalid index. A separate observed instance must enter Rust exactly once per read. The timed loop checks both arms' accumulated results and excludes initialization, instrumentation and explicit garbage collection.

Nine trials per pair and size ran on an M4 Max in Node 26.14.0. Each trial averages 16,000 complete sweeps. The order alternates. Columns show the median with minimum and maximum, followed by the median of the individual differences. All values are microseconds. The left column links the raw results. The reference is [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da4) and the original Rust port here is [67e3256](https://github.com/sandwichfarm/wubl/commit/67e3256).

## Reuse the five numbers

[The first change](https://github.com/sandwichfarm/wubl/commit/a90ce67) replaces the allocated vector. Its reader still obtains `memory.buffer` for every track.

| Reference | Tracks | Before | Resident result | Paired change |
| --- | ---: | ---: | ---: | ---: |
| [67e3256](runs/status-before.jsonl.gz) | 16 | 1.402 (1.360–1.443) | 0.454 (0.436–0.504) | -0.954 |
| [67e3256](runs/status-before.jsonl.gz) | 64 | 5.584 (5.517–5.818) | 1.833 (1.781–2.035) | -3.739 |
| [67e3256](runs/status-before.jsonl.gz) | 128 | 11.331 (11.128–12.271) | 3.602 (3.576–3.646) | -7.684 |
| [7023da4](runs/status-reference.jsonl.gz) | 16 | 0.152 (0.144–0.249) | 0.444 (0.423–0.527) | +0.288 |
| [7023da4](runs/status-reference.jsonl.gz) | 64 | 0.571 (0.536–0.704) | 1.751 (1.709–1.929) | +1.183 |
| [7023da4](runs/status-reference.jsonl.gz) | 128 | 1.125 (1.097–1.148) | 3.564 (3.542–3.696) | +2.455 |

## Check for detachment directly

[The second change](https://github.com/sandwichfarm/wubl/commit/17b72f8) tests the view length and reads the memory object again only for a detached view. It runs with the [linked engine](linking.md). The editor also reads the current track list and tick once per refresh. The scalar timing excludes that UI change. [Transport tests](../../../apps/studio/test/store-recording.test.ts) exercise both changes together and verify that unchanged track objects retain their identity.

| Reference | Tracks | Before | Linked engine | Paired change |
| --- | ---: | ---: | ---: | ---: |
| [67e3256](runs/refresh-before.jsonl.gz) | 16 | 1.424 (1.338–1.674) | 0.245 (0.213–0.325) | -1.156 |
| [67e3256](runs/refresh-before.jsonl.gz) | 64 | 5.678 (5.468–7.005) | 0.999 (0.878–1.661) | -4.653 |
| [67e3256](runs/refresh-before.jsonl.gz) | 128 | 11.020 (10.899–11.463) | 1.741 (1.708–1.847) | -9.242 |
| [7023da4](runs/refresh-reference.jsonl.gz) | 16 | 0.147 (0.140–0.188) | 0.206 (0.198–0.325) | +0.061 |
| [7023da4](runs/refresh-reference.jsonl.gz) | 64 | 0.557 (0.538–0.700) | 0.818 (0.800–0.940) | +0.262 |
| [7023da4](runs/refresh-reference.jsonl.gz) | 128 | 1.099 (1.072–1.147) | 1.642 (1.623–1.690) | +0.550 |

A separate exploratory experiment tried returning all track statuses in one Wasm call. The extra array was worth at most 0.11 µs per 64-track refresh in Node and Chromium, and increased cost on WebKit by up to 0.33 µs. Those observations used a synthetic frame position, isolated Svelte state and a shared test machine. They informed the decision to preserve the scalar API. They are outside the paired release results above.

## Reproduction

Build the frozen and candidate worktrees with their locked dependencies and run the [track status command](../../../tests/bench/sweep/README.md#playing-and-queued-clips) from the candidate. A reference checkout predating the Rust port needs only its ordinary JavaScript dependencies.
