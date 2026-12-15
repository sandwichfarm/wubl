# Real-model bench (issue #49)

`tests/bench/real-models.mjs` runs real models through the studio's own agent on fixed compose → render_preview →
refine tasks. It records what each run cost in tokens and money, how prompt caching behaved, whether spectrogram and
audio attachments reached the model, and how well the result met the task's goal by the studio's own measurements.

**No real-model run has been done yet.** No model API keys were available when the harness was written, so there are
no results to report. Every number you see from it so far came from the stub self-test (below), which measures the
harness, not a model.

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
| `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `DEEPSEEK_API_KEY` | A provider takes part when its key is set. Ollama and custom endpoints are not benchmarked. |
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

## Tasks

Each run starts with scene 1 empty on the starter tracks (1 KIT, 2 SUB, 3 KEYS, 4 PAD). It then sends two user
messages. The goals are stated in the prompt in the same numbers the scorer reads (`tests/bench/lib/tasks.mjs`).

| task | compose turn | refine turn |
|---|---|---|
| `bass` | a 4-bar A-minor bassline on SUB, then `render_preview` | Low end: true peak ≤ −1 dBTP, −18 to −10 LUFS integrated, sub band (20–60 Hz) no louder than bass band (60–250 Hz). |
| `drums` | a 2-bar kick/snare/hat groove on KIT, a little loose, then `render_preview` | Tighten: every hit on the 1/16 grid, bars within 1.5 LU of each other, true peak ≤ −1 dBTP. |
| `pad` | Am–F–C–G, one bar each, on PAD, then `render_preview` | Brighten: centroid ≥ 1.2× the first render, air band +1 dB or more, true peak ≤ −1 dBTP. |

## Variants

The studio has no setting that controls media. `attach` is an argument the model passes to `render_preview` (and to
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
- **audio withheld**: Claude takes no audio, so the studio sends a text note in place of the WAV. Claude runs on the
  `audio` variant are therefore not an audio measurement. A provider that rejects media shows up as a provider error
  on the run (status and message, key redacted). This is how the "how do non-Claude providers handle media" question
  gets answered.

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
  media through to the model, and how many had audio withheld.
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
