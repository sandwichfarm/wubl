# Ubuntu browser failures

The first 64-module scene stopped **before Play** on three consecutive corrective builds. The smaller editing scene lost audio during **active playback** with both bindings. The Workbench warning concerns a separate isolated callback test. None of these CI jobs is a paired application trial.

| Revision | Site job | FLOW editing counter | Napplet editing counter | Saturate test |
| --- | --- | ---: | ---: | --- |
| [7b8c8f9b](https://github.com/sandwichfarm/wubl/actions/runs/51837243225) | [30 s after Play in the headroom fixture](dparent-site.txt) | [0](dparent-journey1.txt) | [240](dparent-journey2.txt) | [Pass](dparent-modules.txt) |
| [81748594](https://github.com/sandwichfarm/wubl/actions/runs/51932069477) | [Acid stopped after 1,520 ms](w3-site.txt) | [800](w3-journey1.txt) | [260](w3-journey2.txt) | [Pass](w3-modules.txt) |
| [3b59dea8](https://github.com/sandwichfarm/wubl/actions/runs/51937446940) | [Acid stopped after 1,517 ms](w4-site.txt) | [224](w4-journey1.txt) | [188](w4-journey2.txt) | [Pass](w4-modules.txt) |
| [acd831bf](https://github.com/sandwichfarm/wubl/actions/runs/51957953965) | [Acid stopped after 1,500 ms](w8-site.txt) | [136](w8-journey1.txt) | [388](w8-journey2.txt) | [CPU warning](w8-modules.txt) |

## 64 processors during admission

[The site fixture](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/e2e/flow-processor.mjs#L95-L116) wakes the audio clock, selects MIX, and loads 32 pinned Acid instruments with Saturate inserts. The first Chromium attempt found a stopped instrument while waiting for all 64 published states to read streaming. Earlier WebKit output belongs to the previous fixture. The test stopped before checking placement, exporting or editing. The 8 s admission guard did not expire.

The [watchdog](../../../../../apps/studio/src/audio/health.ts) requires a ready processor with local work outstanding. It measures time without accepted progress. Dispatch from idle and long meter gaps can move its baseline. Once the mount map empties, a lapse strictly over 1,500 ms can trigger a stop even during stopped audition. The text rounds to the nearest millisecond. An audio job ending more than one second behind the audible clock can also lose its owner. A reply can then reach Studio without counting as progress.

None of these three site jobs used the page coverage profiler. The [instrumented incident](../ubuntu/) shows the same symptom in a different job. The observations rule out profiling as a necessary condition. The site logs do not distinguish a stuck guest, a queue delay and an expired job. [Issue 223](https://github.com/sandwichfarm/wubl/issues/223) tracks readiness. The [Linux desktop failure](https://github.com/sandwichfarm/wubl/issues/226) occurred after startup in a different scene.

## 24 processors during editing

[The journey](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/e2e/acceptance.mjs#L152-L206) switches editors, selects tracks and changes filters for 30 nominal seconds. Each track runs Poly, Delay and Reverb. The gate permits at most three starvation increments. A separate gate permits two main-thread tasks over 50 ms.

On the three corrective revisions all six jobs saw a counter increase between the first two samples in Tracker, from track index 6 to 7. The [recorded intervals](intervals.csv) contain every increase, including four in other views across the corrective revisions. On acd831bf the first Tracker interval contributed 104 of 136 increments with FLOW and 268 of 388 with legacy pins. Both recorded zero long tasks. The observation happens before an edit. These intervals include the effects of earlier display, audio and input work. They cannot isolate the cost of a view, identify the individual missing mixer callbacks or show that one transport is faster. A single time step can increment several rings.

All 24 devices reported streaming. Initial quiet periods can hide missed startup work from the displayed counter. An empty long-task list also leaves shorter stalls unresolved. The [application operator](../../../../../tests/bench/standalone/) records actual graph and sink outcomes separately. [Issue 197](https://github.com/sandwichfarm/wubl/issues/197) predates standalone FLOW.

## Saturate in Workbench

On acd831bf the live seven-effect chain added zero underruns in the sampled window. The [isolated test](w8-modules.txt) passed ten Saturate checks and warned on CPU. [Scoring](../../../../../apps/studio/src/bench/suite.ts) places the largest rounded scenario mean above 0.750 and at most 1.500 ms per 512 frames. The original log lacks the numeric score and the scenario. It does not show a breach of the 1.5 ms ceiling. The stricter journey still failed. [Issue 231](https://github.com/sandwichfarm/wubl/issues/231) tracks the warning.

## Verification and limits

Run `shasum -a 256 -c SHA256SUMS`. [The 12 receipts](receipts.jsonl) include each workflow job URL, head and tested merge, runner image and cloud, Studio artifact digest, downloaded job log digest, and the original line numbers for every excerpt. Each group of three jobs used the same Studio artifact. GitHub assigned separate runners. On acd831bf AWS ran the FLOW journey and Azure ran the Napplet journey. Neither is the original JS engine baseline. The first row is an earlier PR candidate, separate from the retained regression build.

The journey excerpts preserve bytes from the verified ZIP member `e2e/journeys.log`, including all emitted timing samples. Site excerpts preserve the original error line, with the stack location recorded separately. Unrelated output, runner identifiers, absolute paths and screenshots are excluded. The zero-counter run emitted no timing series. The 81748594 workflow was cancelled later, after these three jobs had already failed. No failure was replaced with a retry.

The [separate W8 application coverage job](https://github.com/sandwichfarm/wubl/actions/runs/51957953965/job/160648128931) also [lost Acid on track 13 after 1,507 ms](w8-application.txt). The uninstrumented site job above recorded 1,500 ms. They are separate observations on the same build.
