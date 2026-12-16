# wubl real-model bench · 2026-12-16T01:18:36.548Z

Targets: ollama:qwen2.5:7b · tasks: drums · variants: audio, spectrogram · repeats: 1

- Variants are an instruction to the model about render_preview's attach argument; "variant followed" says whether every render_preview call matched it.
- Local (Ollama) runs cost nothing per token and are priced at $0; tokens are as the server reported them in usage.
- Claude takes no audio: on the audio variant the studio sends a text note instead ("audio withheld"), so Claude audio runs are not an audio measurement.

## Summary

| provider | model | variant | runs | failed | score | in tok | out tok | cache read | cost/run | tools | s | variant followed | media reached model | audio withheld |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ollama | qwen2.5:7b | audio | 1 | 0 | 0.60 | 395650 | 5311 | 73% | $0.0000 | 33.0 | 368.5 | 1/1 | 0/1 | 1/1 |
| ollama | qwen2.5:7b | spectrogram | 1 | 0 | 1.00 | 213492 | 1286 | 88% | $0.0000 | 7.0 | 86.3 | 1/1 | 0/1 | 0/1 |

## Runs

| # | task | provider:model | variant | ok | score | in | out | cache r/w | cost | calls | renders | images | audio | s | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | drums | ollama:qwen2.5:7b | audio | yes | 0.60 (3/5) | 395650 | 5311 | 287181/0 | $0.0000 | 33 | 20 | 0 | 0 (+20 withheld) | 368.5 | 2 media refused; stale render; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |
| 2 | drums | ollama:qwen2.5:7b | spectrogram | yes | 1.00 (5/5) | 213492 | 1286 | 188177/0 | $0.0000 | 7 | 4 | 0 (+4 withheld) | 0 | 86.3 | 1 media refused; 400: {"error":{"message":"Multimodal data provided, but model does not support multimodal requests.","type":"invalid_request_error","param":null,"code":null}}  |

## Criteria

- **#1 drums · ollama:qwen2.5:7b · audio**: met notes = 17 (≥ 8); met voices = 3 (≥ 3 drum voices); met on_grid = 1 (every hit on the 1/16 grid); missed bar_spread = n/a (≤ 1.5 LU) [no render_preview after the refine turn]; missed true_peak = n/a (≤ -1 dBTP) [no render_preview after the refine turn]
- **#2 drums · ollama:qwen2.5:7b · spectrogram**: met notes = 27 (≥ 8); met voices = 3 (≥ 3 drum voices); met on_grid = 1 (every hit on the 1/16 grid); met bar_spread = 1 (≤ 1.5 LU between bars); met true_peak = -5.7 (≤ -1 dBTP)

Costs are estimates from the price table in the JSON (approximate; "reported" means the provider stated the charge). Runs share a cache within the prompt-cache lifetime: later runs of the same model can read what earlier ones wrote, so `order` matters.
