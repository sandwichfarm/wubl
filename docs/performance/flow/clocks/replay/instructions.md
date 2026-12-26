# Reproduce the editor and footprint supplement

Run these commands from this directory using Node.js 26.14.0, used for the published replay. Only built-in Node modules and the pinned W8 decoder files are loaded. The tool does not launch a browser, access the network, inspect live processes, execute study files or modify either input.

Use the stock operator’s verified public unpack as **UNPACKED**. Point **W8** at the Wubl checkout containing the recorder and graph decoder from commit **acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4**. Choose a new **OUT** directory outside both trees with an existing parent.

~~~sh
shasum -a 256 -c SHA256SUMS
(cd .. && shasum -a 256 -c SHA256SUMS)
node diagnose.mjs --study "$UNPACKED" --wubl "$W8" --out "$OUT"
cmp ../SHA256SUMS "$OUT/SHA256SUMS"
node check.mjs --study "$UNPACKED" --wubl "$W8" --results "$OUT"
~~~

The last command checks deliberately damaged in-memory copies and independently regenerates and compares every published result byte. Omit **--results** for only the targeted regressions. Successful checks are silent. Exit status 2 from the diagnostic means replay could not authenticate, validate or write the release. A successful replay can contain excluded positions and unsuccessful operator results.

The result README links back to this verifier under **replay/** in the published directory. The regenerated output contains only analytical results. It does not duplicate this source directory.

## Checks and boundaries

- **pins.json** fixes the public plan, journal, operator report, application revision, harness digest and every imported W8 decoder dependency. The verifier checks the 344 planned capacity and sustained attempts and all of their sealed file digests. It requires the public post-scrub bytes. Keep the upstream archive and transformation receipts for provenance.
- **evidence.mjs** verifies registered builds, 48 kHz stereo output, 512-frame blocks, projection pins, placement, relay treatment, native signature, graph replay, reference PCM and stage counts. It requires a clean recorded trial from startup and the original operator’s verified work and timing. All four phase stamps must agree exactly with the process marks, using the worklet cursor on Web and the page frame on desktop. The consumed slice remains distinct from the native observation bracket.
- **diagnostics.mjs** retains the original terminal gate and reconciled total. It checks editor identity, CDP and Darwin thread deltas, and each point independently. The point check uses the labelled cut and its immediate native neighbors. It checks every known live identity, parent, helper and browser entry. A zero memory counter is treated as unknown. Each cut and its preceding confirmation scan must fit the native request. Each of the three scans must be positive and no longer than 25 ms. The full bracket must fit the three-period 150 ms limit. No alternate sample is selected.
- **study.mjs** uses the operator’s matched positions and requires clean paired playback, matching score, PCM, runtime and flags. The control treatment also needs unchanged artifacts. R needs the same worker placement as I. At 32 modules the published IP comparison is expressed as PI here so I is consistently the candidate. A and D are the original INC and regressed FLOW controls. P varies placement and R adds the relay. W and M are the new WASM and mixed executions. E and F are their respective earlier controls.
- **publish.mjs** keeps capacities and sustained trials separate. It computes signed candidate-minus-control differences and percentage savings as 100 times the control-minus-candidate difference divided by the control. Each paired median uses just the named repeats. Whole-tree CPU already contains editor work. Never add either thread clock to it.

## Reading the files

**Positions.csv** is the operator context. Each session has a stable trial identifier. **Clocks.csv** gives raw ThreadTime in seconds, Darwin main counters in nanoseconds and deltas in milliseconds. Counter origins differ. The auxiliary ProcessTime checks use raw edge gaps and the registered uncertainty. A refused row can retain raw counters through the operator alias. It cannot supply an eligible per-audio-second estimate.

**Points.csv** gives exact byte sums and scan durations only at the two registered marks. Physical footprint, RSS and virtual reservations are separate. GPU columns are already included in their tree totals. A missing value is never replaced with zero. Pair and median tables include signed byte differences, percentages and denominators.

**Lifetime.csv** reports active-tree wait4 separately from the detached-handler census. The floor is the larger of the sum of maximum self counters and the largest complete concurrent active-tree sum of live self and credited waits. A positive deficit over 0.002 ms fails the W8 floor. The observed cut difference and browser and task references are recorded to explain disagreement. They do not restore refused totals. Exit timestamps record notification delivery in the observer, with unknown delays. The largest non-editor renderer is chosen using W8’s recorded alias and browser roles at both marks. Neither its purpose nor its final CPU charge is inferred.

The two original supplemental plans are [editor clocks](clock-supplement.md) and [concurrent footprint](footprint-supplement.md). The [results](../README.md) keep both analyses separate from the registered application verdict.
