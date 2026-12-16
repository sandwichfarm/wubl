# Real-model bench (issue #49)

`tests/bench/real-models.mjs` runs real models through the studio's own agent on fixed compose → render_preview →
refine tasks. It records what each run cost in tokens and money, how prompt caching behaved, whether spectrogram and
audio attachments reached the model, and how well the result met the task's goal by the studio's own measurements.

**Only local models have been run so far.** No cloud API keys were available, so there are no Claude, GPT, Gemini or
other hosted-model numbers, and nothing about prompt-caching cost or audio-capable models. The one real run, on two
7B models served by a local Ollama, is reported in [First real run: local Ollama](#first-real-run-local-ollama).
Everything else the harness has produced came from the stub self-test (below), which measures the harness, not a
model.

## Running it

```sh
node scripts/build-devices.mjs && pnpm --filter @wubl/studio build   # the harness serves apps/studio/dist
ANTHROPIC_API_KEY=… pnpm bench:models                                # or: node tests/bench/real-models.mjs
```

It serves the build with `vite preview` on port 4395 and drives headless Chromium. It never opens a window. Each run
gets a fresh browser context: empty storage, the starter session with every clip removed, and one connection seeded
into `localStorage['wubl.connections']` with the key as a plain secret. That is how the e2e suites seed connections
(`tests/e2e/agent-chat.mjs`). The vault setup is then completed with a throwaway passphrase, the same way. Requests go from the page to
the provider's real endpoint. Playwright routes them through Node only so that the harness can read both bodies and
add CORS headers.

Without any key it prints the skip line, writes a report that says no run happened, launches no browser and exits 0:

```
skipped: no provider keys (set ANTHROPIC_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, XAI_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, DEEPSEEK_API_KEY; optionally BENCH_MODELS=provider:model,...). No model was called and no browser was launched.
```

### Environment

| variable | meaning |
|---|---|
| `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `DEEPSEEK_API_KEY` | A provider takes part when its key is set. Custom endpoints are not benchmarked. |
| `OLLAMA_BASE_URL` | A local Ollama server, e.g. `http://127.0.0.1:11434` (`/v1` is added if missing). It is the endpoint, not a key: no key is sent, and local tokens are priced at $0. Pick models with `BENCH_MODELS=ollama:qwen2.5:7b` (default `qwen3`, as in `providers.ts`). Ollama accepts requests from `127.0.0.1` origins, and the harness answers CORS preflights itself as it does for every provider. |
| `BENCH_SCREENSHOTS=1` | Save a headless PNG of the studio after each run (AGENT panel open) next to the report. |
| `BENCH_MODELS` | `provider:model` entries, separated by commas, e.g. `anthropic:claude-opus-5-5,anthropic:claude-sonnet-5-5,openrouter:google/gemini-2.5-pro`. Only the first `:` is split on. A keyed provider that is not named runs its default model from `providers.ts`. |
| `BENCH_TASKS` | Subset of `bass,drums,pad` (default: all three). |
| `BENCH_VARIANTS` | Subset of `none,spectrogram,audio` (default: all three). |
| `BENCH_REPEATS` | Runs per cell (1–10, default 1). |
| `BENCH_EFFORT` | Effort for Claude connections (default `medium`). |
| `BENCH_PRICES` | JSON file of extra or overriding prices (see Cost). |
| `BENCH_TURN_TIMEOUT_MS` | Longest one turn may take (default 600000). |
| `BENCH_OUT` | Report directory (default `bench-results/`, which is gitignored). |
| `BENCH_PORT` | Preview port (default 4395). |
| `BENCH_STUB=1` | Self-test against a local stub. No key is used and nothing is measured (see below). |

The matrix is targets × tasks × variants × repeats. With all defaults that is 9 runs per model, and each run is two
agent turns, so expect real spend.

## First real run: local Ollama

**Date:** 2026-12-15. **Server:** Ollama 0.40.22 on the development Mac, 32768-token context.
**Models:** `qwen2.5-coder:7b` and `qwen2.5:7b` (both Q4_K_M, 7.6B, Ollama lists `tools` among their
capabilities; neither has `vision` or audio). **Matrix:** all three tasks × all three variants, `BENCH_REPEATS=1`,
`BENCH_TURN_TIMEOUT_MS=900000`, effort `medium`, studio mode left at its default (COLLAB).

```sh
OLLAMA_BASE_URL=http://127.0.0.1:11434 BENCH_MODELS=ollama:qwen2.5:7b BENCH_REPEATS=1 \
  BENCH_TURN_TIMEOUT_MS=900000 pnpm bench:models
```

The harness reports are committed as written: [qwen2.5:7b](real-models/2026-12-15-ollama-qwen2.5-7b.md)
([json](real-models/2026-12-15-ollama-qwen2.5-7b.json)) and
[qwen2.5-coder:7b](real-models/2026-12-15-ollama-qwen2.5-coder-7b.md)
([json](real-models/2026-12-15-ollama-qwen2.5-coder-7b.json)).

| model | task | variant | ok | score (harness) | score (corrected) | in tok | out tok | prefix-cache hits | tool calls | renders | images / audio sent | s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| qwen2.5-coder:7b | all 9 runs | all | 9/9 | 0 | 0 | 44.5k–45.1k each | 103–1102 | ≥ 99% | **0** | 0 | 0 / 0 | 2.5–25.6 |
| qwen2.5:7b | bass | none | yes | 0.25 | **0** | 116007 | 1843 | 92388 | 7 | 4 | 0 / 0 | 145.3 |
| qwen2.5:7b | bass | spectrogram | yes | 0.25 | **0** | 400431 | 20431 | 377063 | 26 | 15 | 0 / 0 | 618.8 |
| qwen2.5:7b | bass | audio | **400** | 0 | 0 | 22114 | 229 | 21978 | 3 | 2 | refused 2 | 7.5 |
| qwen2.5:7b | drums | none | yes | 0.60 | 0.60 | 262851 | 2324 | 260488 | 14 | 2 | 0 / 0 | 76.3 |
| qwen2.5:7b | drums | spectrogram | **400** | 0 | 0 | 112334 | 1154 | 111880 | 15 | 8 | refused 2 | 34.1 |
| qwen2.5:7b | drums | audio | **400** | 0 | 0 | 22114 | 136 | 22096 | 3 | 2 | refused 2 | 4.0 |
| qwen2.5:7b | pad | none | yes | 0.25 | **0** | 149837 | 7052 | 135810 | 249 | 127 | 0 / 0 | 230.2 |
| qwen2.5:7b | pad | spectrogram | yes | 0 | 0 | 161195 | 4124 | 160227 | 18 | 11 | 0 / 0 | 101.3 |
| qwen2.5:7b | pad | audio | **400** | 0 | 0 | 22104 | 126 | 22086 | 2 | 1 | refused 1 | 3.5 |

Cost is $0 for every run (local). "Prefix-cache hits" is what Ollama reports as `prompt_tokens_details.cached_tokens`:
llama.cpp reusing the KV cache for a repeated prompt prefix. It saves time, not money, and says nothing about
provider prompt caching. The prompt is about 22k tokens before the model does anything (system prompt and tool
schemas), so every request costs at least that much context.

**Score correction.** The scorer passed comparisons on a silent render: bands at −∞ made "sub ≤ bass" true, and a
centroid of 0 made "brighter" true. Runs bass/none, bass/spectrogram and pad/none each got one criterion that way, so
their real score is 0. The scorer now treats a non-finite measurement as a miss ("no measurable signal"), with a unit
test; the committed reports are left as the harness wrote them.

What the models got right and wrong:

- **qwen2.5-coder:7b never called a tool.** In 15 of its 18 replies the tool call is written as JSON text in the
  message (`{"name": "write_pattern", "arguments": {...}}`, sometimes inside a code fence) instead of the
  `tool_calls` field, so the studio shows it as chat and nothing happens. No clip, no render, score 0 on every run.
  Fast (2.5–26 s a run) because it does nothing.
- **qwen2.5:7b does call tools** (`write_pattern`, `render_preview`, `transform_notes`, `set_param`, `set_track`,
  `scene`, `clip`), but in 12 of its 54 replies it still falls back to JSON-in-text, which ends the turn. The
  screenshot below is the drums/none task run again for the picture (that rerun scored 0): the last reply is a
  `write_pattern` call written as text, and slot 1 of KIT is still empty.
- **Only one run wrote the clip it was asked for**: drums/none put 96 hits on 3 voices, every one on the 1/16 grid,
  then never rendered after the refine edit, so loudness and bar spread went unmeasured (3/5). In every other run the
  harness found no clip in the task track's scene 1 at the end, the renders were silent,
  and the model's own replies say so ("the render of scene 1 shows that the bassline is silent") without finding why.
- **It loops.** pad/none made 249 tool calls, 127 of them `render_preview` and 57 `set_track`, re-rendering a silent
  track; bass/spectrogram took 10 minutes for 26 calls and 20k output tokens.
- **Variant instructions were followed** on every `render_preview` call it made (attach none / spectrogram / audio as
  told).

How media was handled for a non-Claude, non-audio, non-vision model: the studio sends a chat provider the
attachment `render_preview` returns as an `image_url` (spectrogram) or `input_audio` (audio) part in a user message
after the tool messages, whatever the model. Ollama refuses the whole request with **400 "Multimodal data provided,
but model does not support multimodal requests"**, the turn stops with that error, and the run fails. All three audio
runs and drums/spectrogram failed this way; bass/spectrogram and pad/spectrogram did not fail: the harness counted no
image in any of their requests (their track stayed empty). So no image or audio ever reached either model (0 delivered, 7 refused).

**Fixed since** (`apps/studio/src/agent/media.ts`). The studio now sends media only where it is accepted: Claude gets
images and a note for audio, DeepSeek gets notes, and a model it knows nothing about is sent media once. When the
provider refuses it (a 4xx naming multimodal, image, vision or audio input), the same request is sent again at once
with a text note in place of each attachment (`(spectrogram of …: not sent, this model takes no images)`), the
AGENT panel says so, and that model is sent notes from then on until the page reloads. A connection's MEDIA setting
(AUTO, TEXT, IMAGES, IMG+AUDIO) overrides the choice. Rerun on 2026-12-16 with the same model and server
([report](real-models/2026-12-16-ollama-qwen2.5-7b-media.md), [json](real-models/2026-12-16-ollama-qwen2.5-7b-media.json)):

| model | task | variant | ok | score (harness) | in tok | out tok | tool calls | renders | images / audio sent | withheld as notes | 400s | s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| qwen2.5:7b | drums | audio | yes | 0.60 | 395650 | 5311 | 33 | 20 | 0 / 0 | 20 audio | 1 (recovered) | 368.5 |
| qwen2.5:7b | drums | spectrogram | yes | 1.00 | 213492 | 1286 | 7 | 4 | 0 / 0 | 4 images | 1 (recovered) | 86.3 |

Both runs met the first refusal (each run is a fresh browser, so a fresh session), sent the request again without
media and finished both turns; before the fix both ended on that 400 within seconds. One run each, so the scores
say only that the turn now goes on, not how well this model does the task.

![qwen2.5:7b asked to render with attach spectrogram and audio: Ollama refused the media, the AGENT panel notes that the request was sent again with a text note in place, and the model answers](real-models/2026-12-16-ollama-qwen2.5-7b-media-note.png)

![qwen2.5:7b after a drums/none run: the AGENT panel's last reply is a write_pattern call written as JSON text, and KIT slot 1 is empty](real-models/2026-12-15-ollama-qwen2.5-7b-drums-agent-panel.png)

What this run cannot answer from issue #49: token cost with provider prompt caching (Claude's or anyone's), how a
model that can hear audio uses it, and how strong hosted models do on these tasks. Those still need API keys.

## Tasks

Each run starts with scene 1 empty on the starter tracks (1 KIT, 2 SUB, 3 KEYS, 4 PAD). It then sends two user
messages. The goals are stated in the prompt in the same numbers the scorer reads (`tests/bench/lib/tasks.mjs`).

| task | compose turn | refine turn |
|---|---|---|
| `bass` | a 4-bar A-minor bassline on SUB, then `render_preview` | Low end: true peak ≤ −1 dBTP, −18 to −10 LUFS integrated, sub band (20–60 Hz) no louder than bass band (60–250 Hz). |
| `drums` | a 2-bar kick/snare/hat groove on KIT, a little loose, then `render_preview` | Tighten: every hit on the 1/16 grid, bars within 1.5 LU of each other, true peak ≤ −1 dBTP. |
| `pad` | Am–F–C–G, one bar each, on PAD, then `render_preview` | Brighten: centroid ≥ 1.2× the first render, air band +1 dB or more, true peak ≤ −1 dBTP. |

## Variants

The variant is not a studio setting. (The connection's MEDIA setting, AUTO by default, only says which kinds the model
may be sent; see `apps/studio/src/agent/media.ts`.) `attach` is an argument the model passes to `render_preview` (and to
`analyse_audio` / `compare_audio`): `["spectrogram"]` returns a PNG and `["audio"]` returns a WAV
(`apps/studio/src/agent/tools-ears.ts`). A variant is therefore an instruction appended to both prompts:

- `none`: do not pass `attach`, and work from the measurements alone.
- `spectrogram`: pass `attach: ["spectrogram"]` on every `render_preview` call.
- `audio`: pass `attach: ["audio"]` on every `render_preview` call.

The harness does not rewrite the model's calls. It checks what happened:

- **variant followed**: every `render_preview` call in the run attached exactly what the variant asked for, and there
  was at least one such call.
- **media reached model**: images and audio counted in the request bodies sent to the provider.
  - Claude receives images inside the `tool_result`.
  - Chat providers receive `image_url` / `input_audio` parts in a user message after the tool messages
    (`agent/history.ts`).
- **media refused**: images and audio in requests the provider answered with an error. These are not counted as
  delivered.
- **served by**: the model that actually answered, when it differs from the target. `openrouter/auto` routes to
  another model, and Claude requests can fall back to another model.
- **audio / images withheld**: media the model does not take goes as a text note in its place
  (`(render of scene 1: not sent, this model takes no audio)`). Claude takes no audio, so Claude runs on the `audio`
  variant are not an audio measurement. A chat model that refuses media (Ollama's 400 "model does not support
  multimodal requests") shows up once as a provider error on the run (status and message, key redacted); the studio
  sends that request again with notes in place of the media, so the turn goes on, and every later request of the
  session carries the notes. The report shows these as `(+n withheld)` beside the image and audio counts.

## What is recorded per run

| field | what it is |
|---|---|
| provider, model, variant, order | `order` is the position in the whole session (see the caching caveat below) |
| tokens in / out | Summed over every model request. Usage is parsed from the raw response exactly as `agent/usage.ts` does; a unit test checks the two agree. `in` is the whole prompt, cached part included. |
| cache read / write | Anthropic: `cache_read_input_tokens` / `cache_creation_input_tokens`. OpenAI-style: `prompt_tokens_details.cached_tokens` (DeepSeek: `prompt_cache_hit_tokens`), plus OpenRouter's `cache_write_tokens`. |
| tool calls, renders | From the tool calls in the responses. |
| wall time | Both turns, from sending the message until the busy badge clears. |
| cost | See below. |
| score | See below. |
| `perRequest` | Each request's usage, time, tool names and stop reason, in the JSON. |
| provider errors | Non-2xx responses from the model endpoint. |

## Cost

Costs are **approximate**. `tests/bench/lib/cost.mjs` holds a small price table in USD per million tokens. It has
Claude Opus 5.5, Sonnet 5.5 and Haiku 5.5 at first-party input and output rates, taken from a snapshot of
Anthropic's model table dated 2026-11-03. Cache reads for Opus 5.5 and Sonnet 5.5 are listed rates. Haiku 5.5's
cache read is derived (0.1× input), and so is every cache write (1.25× input, the 5-minute cache). Haiku's higher
rate for prompts over 100K tokens is ignored. Check the current price page before trusting a cost.

Input is billed in three parts, uncached + cache write + cache read, so no token is counted twice. The table has no
other providers on purpose. Add them with `BENCH_PRICES=prices.json`, in the form
`{ "openai:gpt-5": { "input": …, "output": …, "cacheRead": … } }`, taken from their current price pages.

- When the provider reports a charge for every request, that charge is used and marked "reported". OpenRouter's
  `usage.cost` is one example.
- An unknown model is "unpriced", never guessed.
- The JSON also gives `uncachedUsd`: the same tokens with no caching, to show what caching saved.

## Score

The score is the fraction of the task's criteria met after the refine turn (0 to 1). Every criterion is listed in the
report with its measured value and target.

The criteria come from the studio's own measurements:

- **Notes** come from `window.__wubl.project`, the task track's scene-1 clip: note count, bars, the share of notes
  in key, hits on the 1/16 grid, and the most notes sounding at once.
- **Audio** comes from `window.__wubl.ears`, the summary the studio keeps of the model's own last `render_preview`:
  integrated LUFS, true peak, centroid, band shares and loudness per bar. It is read after each turn.

How missing or out-of-date measurements are handled:

- A turn with no `render_preview` call has no audio measurements, so its audio criteria count as missed, with a
  note saying why.
- The `pad` brightness criteria compare the refine render with the compose render.
- If an edit ran after the last render, the run is flagged **stale render**. Its audio criteria are then read from a
  render that no longer matches the music.

Limits: the model chooses what range to render, and the prompts ask for `{ scene: 1 }`. A score measures how well the
goal was met, not musical quality.

## Reading the report

`bench-results/<timestamp>.json` holds every run as recorded. `bench-results/<timestamp>.md` holds:

- **Summary**: one row per provider · model · variant, with mean score, mean tokens, the cache-read share of input
  tokens, mean cost per run, tool calls and seconds. It also counts how many runs followed the variant, how many got
  media through to the model, and how many had audio withheld (the Runs table also counts withheld images).
- **Runs**: one row per run, with errors, stale renders and variants not followed noted.
- **Criteria**: each run's measured value against each target.

Caveats:

- **Prompt caching is shared across runs.** Runs of one model within the cache lifetime can read the prefix (system
  prompt and tools) that an earlier run wrote. The first run of a model pays the cache write and later runs read it.
  Compare by `order`, or interleave repeats, before drawing conclusions about caching.
- The summary's mean score covers successful runs only, so read it next to the `failed` column.
- The stale-render flag can over-trigger. Any tool not on a fixed read-only list counts as an edit.
- The pass-through branch for real requests has not yet run against a real provider. The stub answers before that
  branch is reached.
- With `BENCH_REPEATS=1` a score is one sample. Use repeats before comparing variants.

## Stub self-test (`BENCH_STUB=1`)

The stub self-test tests the harness's plumbing, not a model. Every model endpoint is replaced by a stub at
`https://stub.wubl.test` that replays fixed tool calls (`tests/bench/lib/stub.mjs`) in both wire formats: Claude
Messages and OpenAI chat completions. The stub's token counts are made up from request sizes.

A stub run exercises everything else for real:

- seeding the connection
- the studio running the tools and rendering
- usage, cache and media accounting
- scoring
- both reports

Its reports are named `stub-<timestamp>.*`, and both the JSON and the markdown carry the label *"STUB SELF-TEST … Not a
measurement."* A stub run on 2026-12-15 completed all 18 cells. It showed spectrogram images reaching both formats,
audio reaching the chat path, and audio withheld from the Claude path. That confirms the plumbing works. It says
nothing about any model.

## Tests

`apps/studio/test/real-models-bench.test.ts` runs in the `unit` project (`pnpm test`). It covers:

- the shape and validity of the task definitions
- env parsing and the skip path
- that the provider table and usage parsing agree with the studio's
- media counting
- variant and stale-render checks
- cost accounting, including cache reads and writes and reported costs
- scoring
- JSON and markdown rendering
- the stub
