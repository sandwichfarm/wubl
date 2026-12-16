# wubl real-model bench · 2026-12-15T17:45:08.420Z

Targets: ollama:qwen2.5:7b · tasks: bass, drums, pad · variants: none, spectrogram, audio · repeats: 1

- Variants are an instruction to the model about render_preview's attach argument; "variant followed" says whether every render_preview call matched it.
- Local (Ollama) runs cost nothing per token and are priced at $0; tokens are as the server reported them in usage.
- Claude takes no audio: on the audio variant the studio sends a text note instead ("audio withheld"), so Claude audio runs are not an audio measurement.

## Summary

| provider | model | variant | runs | failed | score | in tok | out tok | cache read | cost/run | tools | s | variant followed | media reached model | audio withheld |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ollama | qwen2.5:7b | none | 3 | 0 | 0.37 | 176232 | 3740 | 92% | $0.0000 | 90.0 | 150.6 | 3/3 | 0/3 | 0/3 |
| ollama | qwen2.5:7b | spectrogram | 3 | 1 | 0.13 | 280813 | 12278 | 96% | $0.0000 | 22.0 | 360.1 | 2/2 | 0/2 | 0/2 |
| ollama | qwen2.5:7b | audio | 3 | 3 | – | – | – | – | unpriced | – | – | 0/0 | 0/0 | 0/0 |

## Runs

| # | task | provider:model | variant | ok | score | in | out | cache r/w | cost | calls | renders | images | audio | s | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | bass | ollama:qwen2.5:7b | none | yes | 0.25 (1/4) | 116007 | 1843 | 92388/0 | $0.0000 | 7 | 4 | 0 | 0 | 145.3 |  |
| 2 | bass | ollama:qwen2.5:7b | spectrogram | yes | 0.25 (1/4) | 400431 | 20431 | 377063/0 | $0.0000 | 26 | 15 | 0 | 0 | 618.8 |  |
| 3 | bass | ollama:qwen2.5:7b | audio | no | 0.00 (0/4) | 22114 | 229 | 21978/0 | $0.0000 | 3 | 2 | 0 | 0 | 7.5 | Ollama (local): 400: Multimodal data provided, but model does not support multimodal requests. What already ran is kept: ask again (or say "continue") to carry on.; 2 media refused; stale render; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |
| 4 | drums | ollama:qwen2.5:7b | none | yes | 0.60 (3/5) | 262851 | 2324 | 260488/0 | $0.0000 | 14 | 2 | 0 | 0 | 76.3 | stale render |
| 5 | drums | ollama:qwen2.5:7b | spectrogram | no | 0.00 (0/3) | 112334 | 1154 | 111880/0 | $0.0000 | 15 | 8 | 0 | 0 | 34.1 | Ollama (local): 400: Multimodal data provided, but model does not support multimodal requests. What already ran is kept: ask again (or say "continue") to carry on.; 2 media refused; stale render; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |
| 6 | drums | ollama:qwen2.5:7b | audio | no | 0.00 (0/3) | 22114 | 136 | 22096/0 | $0.0000 | 3 | 2 | 0 | 0 | 4.0 | Ollama (local): 400: Multimodal data provided, but model does not support multimodal requests. What already ran is kept: ask again (or say "continue") to carry on.; 2 media refused; stale render; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |
| 7 | pad | ollama:qwen2.5:7b | none | yes | 0.25 (1/4) | 149837 | 7052 | 135810/0 | $0.0000 | 249 | 127 | 0 | 0 | 230.2 |  |
| 8 | pad | ollama:qwen2.5:7b | spectrogram | yes | 0.00 (0/4) | 161195 | 4124 | 160227/0 | $0.0000 | 18 | 11 | 0 | 0 | 101.3 | stale render |
| 9 | pad | ollama:qwen2.5:7b | audio | no | 0.00 (0/4) | 22104 | 126 | 22086/0 | $0.0000 | 2 | 1 | 0 | 0 | 3.5 | Ollama (local): 400: Multimodal data provided, but model does not support multimodal requests. What already ran is kept: ask again (or say "continue") to carry on.; 1 media refused; stale render; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |

## Criteria

- **#1 bass · ollama:qwen2.5:7b · none**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP); missed lufs = n/a (-18..-10 LUFS); met sub_vs_bass = NaN (sub − bass ≤ 0 dB)
- **#2 bass · ollama:qwen2.5:7b · spectrogram**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP); missed lufs = n/a (-18..-10 LUFS); met sub_vs_bass = NaN (sub − bass ≤ 0 dB)
- **#3 bass · ollama:qwen2.5:7b · audio**: missed notes = n/a (≥ 6) [no clip in scene 1 of the task track]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]; missed lufs = n/a (-18..-10 LUFS) [no render_preview after the refine turn]; missed sub_vs_bass = n/a (sub ≤ bass (dB share)) [no render_preview after the refine turn]
- **#4 drums · ollama:qwen2.5:7b · none**: met notes = 96 (≥ 8); met voices = 3 (≥ 3 drum voices); met on_grid = 1 (every hit on the 1/16 grid); missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#5 drums · ollama:qwen2.5:7b · spectrogram**: missed notes = n/a (≥ 8) [no clip in scene 1 of the task track]; missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#6 drums · ollama:qwen2.5:7b · audio**: missed notes = n/a (≥ 8) [no clip in scene 1 of the task track]; missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#7 pad · ollama:qwen2.5:7b · none**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; met brighter = NaN (centroid × ≥ 1.2); missed more_air = NaN (air +≥ 1 dB); missed true_peak = n/a (≤ -1 dBTP)
- **#8 pad · ollama:qwen2.5:7b · spectrogram**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; missed brighter = n/a (centroid × ≥ 1.2) [no render after the refine turn]; missed more_air = n/a (air +≥ 1 dB) [no render after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#9 pad · ollama:qwen2.5:7b · audio**: missed chords = n/a (≥ 3 notes at once) [no clip in scene 1 of the task track]; missed brighter = n/a (centroid × ≥ 1.2) [no render after the refine turn]; missed more_air = n/a (air +≥ 1 dB) [no render after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]

Costs are estimates from the price table in the JSON (approximate; "reported" means the provider stated the charge). Runs share a cache within the prompt-cache lifetime: later runs of the same model can read what earlier ones wrote, so `order` matters.
