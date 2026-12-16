# wubl real-model bench · 2026-12-15T17:43:20.672Z

Targets: ollama:qwen2.5-coder:7b · tasks: bass, drums, pad · variants: none, spectrogram, audio · repeats: 1

- Variants are an instruction to the model about render_preview's attach argument; "variant followed" says whether every render_preview call matched it.
- Local (Ollama) runs cost nothing per token and are priced at $0; tokens are as the server reported them in usage.
- Claude takes no audio: on the audio variant the studio sends a text note instead ("audio withheld"), so Claude audio runs are not an audio measurement.

## Summary

| provider | model | variant | runs | failed | score | in tok | out tok | cache read | cost/run | tools | s | variant followed | media reached model | audio withheld |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ollama | qwen2.5-coder:7b | none | 3 | 0 | 0.00 | 44836 | 741 | 100% | $0.0000 | 0.0 | 14.7 | 0/3 | 0/3 | 0/3 |
| ollama | qwen2.5-coder:7b | spectrogram | 3 | 0 | 0.00 | 44610 | 447 | 100% | $0.0000 | 0.0 | 11.2 | 0/3 | 0/3 | 0/3 |
| ollama | qwen2.5-coder:7b | audio | 3 | 0 | 0.00 | 44486 | 243 | 100% | $0.0000 | 0.0 | 6.2 | 0/3 | 0/3 | 0/3 |

## Runs

| # | task | provider:model | variant | ok | score | in | out | cache r/w | cost | calls | renders | images | audio | s | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | bass | ollama:qwen2.5-coder:7b | none | yes | 0.00 (0/4) | 44551 | 253 | 44419/0 | $0.0000 | 0 | 0 | 0 | 0 | 5.1 | stale render; variant not followed |
| 2 | bass | ollama:qwen2.5-coder:7b | spectrogram | yes | 0.00 (0/4) | 44464 | 105 | 44303/0 | $0.0000 | 0 | 0 | 0 | 0 | 2.5 | stale render; variant not followed |
| 3 | bass | ollama:qwen2.5-coder:7b | audio | yes | 0.00 (0/4) | 44460 | 103 | 44305/0 | $0.0000 | 0 | 0 | 0 | 0 | 2.5 | stale render; variant not followed |
| 4 | drums | ollama:qwen2.5-coder:7b | none | yes | 0.00 (0/3) | 45062 | 868 | 44835/0 | $0.0000 | 0 | 0 | 0 | 0 | 13.6 | stale render; variant not followed |
| 5 | drums | ollama:qwen2.5-coder:7b | spectrogram | yes | 0.00 (0/3) | 44536 | 367 | 44406/0 | $0.0000 | 0 | 0 | 0 | 0 | 7.0 | stale render; variant not followed |
| 6 | drums | ollama:qwen2.5-coder:7b | audio | yes | 0.00 (0/3) | 44471 | 220 | 44347/0 | $0.0000 | 0 | 0 | 0 | 0 | 4.0 | stale render; variant not followed |
| 7 | pad | ollama:qwen2.5-coder:7b | none | yes | 0.00 (0/4) | 44895 | 1102 | 44645/0 | $0.0000 | 0 | 0 | 0 | 0 | 25.6 | stale render; variant not followed |
| 8 | pad | ollama:qwen2.5-coder:7b | spectrogram | yes | 0.00 (0/4) | 44829 | 869 | 44666/0 | $0.0000 | 0 | 0 | 0 | 0 | 24.1 | stale render; variant not followed |
| 9 | pad | ollama:qwen2.5-coder:7b | audio | yes | 0.00 (0/4) | 44527 | 405 | 44370/0 | $0.0000 | 0 | 0 | 0 | 0 | 12.1 | stale render; variant not followed |

## Criteria

- **#1 bass · ollama:qwen2.5-coder:7b · none**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]; missed lufs = n/a (-18..-10 LUFS) [no render_preview after the refine turn]; missed sub_vs_bass = n/a (sub ≤ bass (dB share)) [no render_preview after the refine turn]
- **#2 bass · ollama:qwen2.5-coder:7b · spectrogram**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]; missed lufs = n/a (-18..-10 LUFS) [no render_preview after the refine turn]; missed sub_vs_bass = n/a (sub ≤ bass (dB share)) [no render_preview after the refine turn]
- **#3 bass · ollama:qwen2.5-coder:7b · audio**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]; missed lufs = n/a (-18..-10 LUFS) [no render_preview after the refine turn]; missed sub_vs_bass = n/a (sub ≤ bass (dB share)) [no render_preview after the refine turn]
- **#4 drums · ollama:qwen2.5-coder:7b · none**: missed notes = n/a (≥ 8) [no clip in scene 1 of the task track]; missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#5 drums · ollama:qwen2.5-coder:7b · spectrogram**: missed notes = n/a (≥ 8) [no clip in scene 1 of the task track]; missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#6 drums · ollama:qwen2.5-coder:7b · audio**: missed notes = n/a (≥ 8) [no clip in scene 1 of the task track]; missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#7 pad · ollama:qwen2.5-coder:7b · none**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; missed brighter = n/a (centroid × ≥ 1.2) [no render after the compose turn to compare with]; missed more_air = n/a (air +≥ 1 dB) [no render after the compose turn to compare with]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#8 pad · ollama:qwen2.5-coder:7b · spectrogram**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; missed brighter = n/a (centroid × ≥ 1.2) [no render after the compose turn to compare with]; missed more_air = n/a (air +≥ 1 dB) [no render after the compose turn to compare with]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#9 pad · ollama:qwen2.5-coder:7b · audio**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; missed brighter = n/a (centroid × ≥ 1.2) [no render after the compose turn to compare with]; missed more_air = n/a (air +≥ 1 dB) [no render after the compose turn to compare with]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]

Costs are estimates from the price table in the JSON (approximate; "reported" means the provider stated the charge). Runs share a cache within the prompt-cache lifetime: later runs of the same model can read what earlier ones wrote, so `order` matters.
