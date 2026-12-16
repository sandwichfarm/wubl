# The feedback loop: measurement you can trust

These changes make create → render → analyse → experiment → compare → refine → preserve more reliable. They add little new surface.

| Area | What changed | Where |
|---|---|---|
| Objective directions | Every criterion has a direction: increase, decrease, preserve, target, min, max or range. It comes from structured input, the wording ("keep", "below -1", "more"), a hint word ("punch" → crest ↑) or the metric's default. Loudness defaults to **preserve**. Each criterion reports where its direction came from. | `apps/studio/src/analysis/metrics.ts`, `objectives.ts` |
| Metric registry | Canonical ids with aliases (`crest`, `crest factor`, `PLR`-style names, `LUFS`, `dBTP`, `mono compatibility`…), units, valid directions, noise floors and default tolerances. `objective metrics` lists them. | `analysis/metrics.ts` |
| Objective tracking | Per-iteration verdicts that respect noise floors (improved / within noise / regressed, held / drifted, met / closer / further). Also weighted scores, trade-offs, judgements by ear counted alongside the numbers, and advice to stop once everything is met or nothing has moved for `patience` iterations. The advice never picks a winner. | `objectives.ts` |
| Module health | `reload` waits until blocks come back. Concurrent reloads wait for the mount already in flight. Our own page stalls no longer trip the watchdog. Stopped modules restart on their own, at most twice a minute. Renders recover stopped modules first and list any that were not running. `module_health` checks, recovers one at a time, and tells a silent renderer from silent music. The status bar has RECOVER. | `audio/studio.ts`, `agent/tools-health.ts`, `ui/Status.svelte` |
| Stereo | Width, correlation and mono loss per band, how much each band weighs, and per track the share of the side and mid energy, all in words in render_preview and EARS. | `analysis/audio.ts` (`stereoBands`, `stereoByStem`, `widthStory`) |
| Masking | Read over time: how often both sound together, the level gap (compete vs buries), attacks landing together, how much of the quieter track is at stake, and band sensitivity. Labelled uncalibrated. | `analysis/audio.ts` (`maskingInTime`) |
| CPU profiling | A warm-up run, rotated repeats, then median, p10, p90 and a bootstrap 95 % interval. Voice cost is fitted at a matched pitch and reported only when significant, with plateaus called out. Messaging overhead is measured and subtracted. | `bench/profile.ts` |
| DSP regression | `compare_modules preserve` checks loudness, timbre, crest, width, envelope and CPU between revisions against tolerances you can set. | `bench/regress.ts` |
| Caching | An identical render (same music, range and modules) reuses its audio and analysis. Only the assessment is redone, because it reads the brief. Live input and stopped modules are never cached, and `fresh: true` forces a new render. The cache is in memory for the session. | `ears.ts` |

Not in this change: cross-project creative libraries (recommendation 9). They are a new feature, and this pass put reliability first.
