# Capabilities, LLM sound providers and sub-agents: what the providers allow

Checked on 2026-12-16 against OpenRouter's live `/api/v1/models` and the provider docs. Mockups: `delegation-*.png` here (`node tests/e2e/mockups-delegation.mjs`).

## Do providers say a model can make sound?

- **OpenRouter: yes.** Each model has `architecture.input_modalities` and `output_modalities`, plus `supported_parameters`, where `tools` means it can call tools. The list can be filtered with `?output_modalities=audio|speech|all`.
  - The default list holds text-output models only, which is why sound models don't show up in a normal picker.
- **Other providers (checked 2026-12-16, now read too):**
  - Mistral's `/v1/models` has `capabilities` booleans (`audio_speech`, `function_calling`, `vision`).
  - DeepSeek's has `input_modalities` / `output_modalities` (text output only today).
  - OpenAI's lists ids only, but its `gpt-audio*` models take the same audio chat request directly, and its TTS models use `/audio/speech`. wubl knows them by id.
  - Anthropic's `capabilities` have no audio key. Gemini's OpenAI-compatible endpoint documents no audio output. xAI and Groq report no modalities (Groq's TTS is a separate `/audio/speech` endpoint, not read).
- **Everyone else wubl talks to** (Anthropic, OpenAI, Gemini's OpenAI-compatible endpoint, xAI, Groq, Mistral, DeepSeek, Ollama, custom servers) returns model ids only.
  - For these, capabilities come from three places, in order: what the person sets, what this session learned from a refusal, and a small table of known facts. That is the pattern `agent/media.ts` already uses.
  - Anything unknown is shown as unknown, never as yes.

## What the audio models on OpenRouter actually make

| Output | Models | Tools? | What it is |
|---|---|---|---|
| `audio` | `google/lyria-3-clip-preview` ($0.04/clip), `lyria-3-pro-preview` ($0.08/song), `lyria-4` ($0.10/song) | **no** | Music: 30 s clips or full songs (45 s–5 min) at 48 kHz |
| `audio` | `openai/gpt-audio`, `gpt-audio-mini` | yes | A voice: speech, and singing or vocalising when asked in words |
| `speech` | 51 text-to-speech models (ElevenLabs, Fish, Gemini TTS, …) | no | Speech via `POST /api/v1/audio/speech` |

- **None of these make drum hits or instrument one-shots on demand.** Lyria fits loops, textures, transitions and sustained beds. `gpt-audio` fits vocal one-shots and chops. TTS fits spoken words.
- **Lyria has no `tools`, so it can never be an agent or a sub-agent.** It can only be a sound provider.
- **Request path for `gpt-audio`:** chat completions with `modalities: ["text","audio"]`, `audio: { voice, format: "pcm16" }` and `stream: true` (required). The audio arrives as base64 PCM16 chunks in `choices[0].delta.audio.data`. That is a new streaming path; wubl's `chat()` today is non-streaming.
- **Checked live (2026-12-16):** Lyria clip → one streamed `delta.audio.data` chunk holding a 30.8 s MP3, $0.04; gpt-audio-mini → streamed PCM16, 1.6 s for a spoken "hey" at 24 kHz, $0.00012. Before that check these were undocumented: how Lyria's audio comes back through OpenRouter (its page shows only text parameters), the PCM16 sample rate, and any maximum duration.
  - These are marked "not verified live" until a real request is seen. Checking needs a key and a paid request, so it is the person's call.
- **Licence of generated audio** is not stated by the API. It stays `unknown`, as it does for ElevenLabs.

## ChatGPT plan (Sign in with ChatGPT)

- **Model per request.** Each request names its `model`, and the allowed set is the signed-in account's own catalog. "One model per connection" was wubl's choice, not OpenAI's, so one sign-in can run several plan models, in parallel too, with delegation done inside wubl.
- **No hosted multi-agent.** OpenAI's `multi_agent` field is on the plan route's forbidden list, so delegation has to be wubl's own loop.
- **Limits are undocumented and shared.** Concurrency and rate caps aren't documented. Every request (the chat agent, sub-agents, and ChatGPT itself) draws on one usage limit, and a `usage_limit_exceeded` means all plan requests pause together.
- **Text and pictures only.** "Audio/video input … not supported", and only `POST /v1/responses` with function tools is allowed. No audio output or TTS route is documented, so the plan is **never a sound provider** and its sub-agents can't hear renders.

## Constraints in wubl's code

- **Turns run one step at a time.** `Conversation.send` runs tool calls in sequence, so parallel work needs one blocking `delegate` call that takes several tasks and awaits them all. That keeps UNDO THIS TURN correct.
- **Tools can't reach connections.** `runTool(store, …)` has no access to connections or the vault, so delegation needs a way in from `AgentPanel`.
- **Sub-agents share one song.** Each owns the tracks it was handed, and writes to another track wait for its owner. Sub-agents cannot delegate further or approve paid sound.
- **The model picker keeps ids only.** `listModels` drops `architecture` and `supported_parameters`, so the capability data has to be kept from that same call.
- **New tools need parity entries.** A new tool goes in `agent/parity.ts` and `docs/parity.md`, and a new log entry kind must load old saved conversations.
