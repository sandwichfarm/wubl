# Rust port assessment

**Keep the original release as the performance baseline.** The port exports audio faster and improves startup on slower links. It also uses more CPU during playback and more memory in the 64-module workload. Those costs and the intermittent Linux deadline misses leave the zero-regression goal unmet. The evidence supports keeping [PR #196](https://github.com/sandwichfarm/wubl/pull/196) open for review.

## What changed

The [Rust engine](../../rust.md) handles the project model, editing, scheduling, mixing, sample processing and export. The browser runs it as WebAssembly from static files, entirely on the client. Desktop keeps the Svelte interface in Electron and adds native Rust programs for audio, verification and relays. Live uses the Linux desktop build.

All 50 bundled modules use FLOW. Older guests have an adapter inside their sandbox. [Kehto Web](flow-hosts.md) handles processing on the private frame port. It used less main-thread CPU than the Rust host compiled to Wasm in 21 of 24 paced pairs. Kehto Rust verifies publications. Both the FLOW and Web transfer proposals closed unmerged, so binary transfer remains an experimental extension.

## What a musician would notice

These comparisons use the [original](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and the [tested port](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885). Most measurements use an M4 Max with muted browser audio or the packaged desktop app’s simulated audio clock. A CPU point is one percent of one core. Changes use the median of matched differences unless stated otherwise.

| Task | Result | Interpretation |
| --- | --- | --- |
| [16 modules on desktop](packaged.md#nine-pairs-together) | CPU rose in 9/9 pairs, by 2.70 points or 8.04% in relative terms. The 95th percentile reply time rose from 1.4 to 1.6 ms. | All 18 ordinary runs passed. A deliberate 50 ms UI stall cost the port three more missed ring intervals at the paired median. |
| [64 modules while editing and capturing](workload.md) | CPU rose in all six pairs. Web used 2.02 more points and desktop 3.85 more. RSS rose 49 and 60 MiB respectively. | Both builds passed all 12 five-minute runs combined. Reply time at the 99th percentile was unchanged on Web and 1.5 ms lower on desktop. |
| [Chromium graphics on macOS](rendering.md#memory-eligible-for-reclamation) | Nonpurgeable IOAccelerator memory rose 157–166 MiB in four pairs. Resident memory in that category rose 38–56 MiB. | Memory is less readily reclaimable. These counters overlap. Do not add them to RSS. The cause remains open. |
| [Live note response](live-notes.md) | Adaptive median engine onset changed from 32.46 to 27.13 ms on Web and 29.38 to 30.27 ms on desktop. | All 288 notes sounded. These measurements exclude physical audio hardware. |
| [Scene export](workload.md#reading-the-comparison) | Averaging two exports per five-minute run, Web saved 705 ms and desktop 894 ms. | All 72 scene WAVs across the three workloads matched byte for byte. The export covers a 17.48-second scene. |
| [First Web visit](startup.md) | Chromium reached 16 modules sooner on 20/21 simulated connections. It saved 348 ms at 5 Mbit/s. Local Chromium changed by +0.1 ms. | Signed-out transfer fell 5.83%. Total compressed Studio assets grew 3.22%. Delaying only Wasm by 100 ms put Chromium 50.7 ms behind the original. |
| [Switching editors on Linux](track-switching.md#original-release-port-and-four-changes) | The port passed 11/12 matched local trials against 5/12 on the original. One hosted release run missed 168 intervals across eight rings. | Reliability improved in the matched trial. The hosted failure still matters. The count cannot be read as a duration of silence. |

## Why the whole application can cost more

The [64-track planner](../rust-kernels.md#planner-setup-and-playback) took 4.05 µs per block in place of 8.69 µs in the sparse fixture. At 48 kHz with 512-frame blocks that saves about 0.44 ms of work per second. The [64-ring mixer](../rust-kernels.md#web-audio-mixer) roughly halved its median processing time in a synthetic host. These small operations share the budget with module DSP, frame messaging, the editor, rendering and the rest of the browser. The end-to-end comparison changed several of those together. It cannot assign the extra CPU to Rust or FLOW individually.

## Verification and limits

[Local checks](checks.md) passed 68/68 journeys. [Line coverage](coverage.md) reached 9,876/9,876 distinct Rust lines across native and Wasm and 59,535/59,535 application lines. The [Linux run on ee24d24d](linux.md#linux-run-with-the-acid-drawing-test) passed 67/68 release journeys and 57/57 profiled journeys. [Live](live.md) passed offline boot, playback and persistence checks. Coverage and playback capacity answer different questions.

One [immediate desktop start](startup-audio.md) recorded two late submissions. Six further pairs did not reproduce them. Some opening counters are masked during loading. The wider capacity sweep was stopped after 29 completed observations of 252 planned. It included an interactive app launch. The runner also recorded its interrupted attempt. This assessment excludes the partial sweep and makes no claim about maximum clean capacity or throttled performance.

## Open work

| Scope | Issues |
| --- | --- |
| Timing and resource use | [Linux editor switching #197](https://github.com/sandwichfarm/wubl/issues/197), [GPU memory #198](https://github.com/sandwichfarm/wubl/issues/198), [CPU and RSS #199](https://github.com/sandwichfarm/wubl/issues/199), [startup accounting #200](https://github.com/sandwichfarm/wubl/issues/200), [capacity #185](https://github.com/sandwichfarm/wubl/issues/185) |
| Also reproduced on the original | [Stale sample trim #201](https://github.com/sandwichfarm/wubl/issues/201), [Workbench undo #202](https://github.com/sandwichfarm/wubl/issues/202), [commission approval display #203](https://github.com/sandwichfarm/wubl/issues/203), [sample cleanup #204](https://github.com/sandwichfarm/wubl/issues/204) |
| Interoperability | [Experimental FLOW and pinned upstream fixes #205](https://github.com/sandwichfarm/wubl/issues/205) |
