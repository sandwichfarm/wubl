# Agents in wubl

wubl can be driven by an AI agent, and an agent can write new modules that load while the studio runs. Every path
uses one set of tools (`apps/studio/src/agent/tools.ts`), and every module an agent supplies goes through the same
quarantine as **LOAD**.

| | Browser (wubl.one) | Desktop app |
|---|---|---|
| **Built-in agent** (Claude, AGENT tab in the sidebar) | yes | yes |
| **Connect an outside agent** | WebMCP, experimental, off by default | local MCP endpoint, off by default |
| **Agent-written modules** | yes | yes |

## The built-in agent

Open the sidebar's **AGENT** view (or FIND → "Sidebar: AGENT"), open **MODEL**, pick a provider and paste its key.

| Provider | API | Default model |
|---|---|---|
| Claude | Anthropic Messages (`@anthropic-ai/sdk`), effort selectable | `claude-opus-5-5` |
| OpenRouter | OpenAI chat completions, `openrouter.ai/api/v1` | `openrouter/auto` |
| ChatGPT | OpenAI, `api.openai.com/v1` | `gpt-5` |
| Gemini | Gemini's OpenAI-compatible endpoint, with tool schemas reduced to what it accepts | `gemini-2.5-pro` |
| Grok | xAI, `api.x.ai/v1` | `grok-4` |
| Groq · Mistral · DeepSeek | their OpenAI-compatible APIs | see the picker |
| Ollama (local) | `localhost:11434/v1`, no key; set `OLLAMA_ORIGINS` to allow the studio's origin | `qwen3` |
| Custom | any OpenAI-compatible server: set ENDPOINT and MODEL | |

The ↻ button next to MODEL lists the provider's own models (`GET /models`). Each provider keeps its own key and
model, and switching providers starts a new conversation. **ENDPOINT** overrides the provider's URL, for a
gateway or proxy that speaks the same API. The key is stored in this browser's (or app's) local storage and is sent only to that
endpoint; requests go straight from the page and are billed to the key. The agent reads the session and then acts:
it places modules, sets parameters, writes and launches clips, and writes modules.

## Modules written at runtime

The agent writes plain JavaScript against the device SDK, which the studio exposes as the global `wubl`. The SDK
is prebuilt to `generated/device-runtime.ts` by `scripts/build-devices.mjs`, from `packages/device/src/global.ts`.
The studio wraps that script into a single-file module and checks it in quarantine. On top of LOAD's checks
(handshake, configure, one silent block, exactly one reply), the module is also **played**: an instrument gets a
held note, an effect gets a 220 Hz tone. Its output must stay finite and under 4. The result goes back to the agent:
the reason if the module was refused, or the peak level if it was placed. A refused module never touches a track.

A module that passes is **content addressed**: the project refers to it as `sha256:<hex of its HTML>`, and its bytes
live in IndexedDB `wubl-modules` in this profile. It is listed in the browser with ✦ and comes back after a reload.
A project file that uses one plays on another machine only once the same bytes are there too. Until then the module
shows as stopped ("module bytes are not on this machine"). `load_module` also accepts a complete module HTML (or an
address) from any connected agent.

## Connecting an outside agent

**Browser: WebMCP (experimental).** CONNECT AN AGENT → WEBMCP ON registers the tools with
`document.modelContext.registerTool` (or `navigator.modelContext` before Chrome 152), each named `wubl_<tool>`.
Read-only tools carry `readOnlyHint`. `create_module` and `load_module` carry `consequentialHint`, so a browser
that supports it asks before they run. Turning it off aborts every registration. It needs a Chrome with WebMCP
(flag or origin trial); elsewhere the switch is disabled. The desktop app never offers it.

**Desktop: local MCP endpoint.** CONNECT AN AGENT → MCP ENDPOINT ON serves MCP (streamable HTTP, JSON responses)
at `http://127.0.0.1:<port>/mcp`. The port and a bearer token are kept in the app profile (`mcp-port`, `mcp-token`,
mode 0600), so a configured agent keeps working. **COPY claude mcp add …** gives the Claude Code command. Requests
without the token, with another Host, or with an Origin header (any web page) are refused. Tool calls are relayed
to the studio window over the preload bridge, and only the window runs them.

## Tools

`get_session`, `list_modules`, `describe_module`, `read_clip` (read only) · `add_module`, `remove_module`,
`set_param`, `set_track`, `write_clip`, `transport` · `create_module`, `load_module` · `sample`, `record`, and the `clip` `audio` and `track` `bounce` actions for audio (see [audio.md](audio.md#agent-tools)). Tracks, chain slots, clip
slots and scenes count from 1, and clip times are in beats. Returns are `"A"` and `"B"` and the master chain is `"master"`: `add_module`, `remove_module`,
`describe_module`, `set_param`, `select`, `presets` and `module` take them as `track` (effects only), `set_track`
sets a return's strip and a track's `sends`, and `get_session` reads the sends, returns and master chain. Every handler validates its own input, and errors go
back to the agent as text.

## Tests

`node tests/e2e/agent.mjs` (headless, part of `pnpm test:e2e`) stubs the Messages API in the page, so it needs no
key and makes no network requests. It covers:

- **Built-in agent:** a refused module and the reason sent back, then a working module placed and heard, a clip
  written and launched, and the module mounting again after a reload.
- **WebMCP:** against a stub `document.modelContext`, the tools register with the right hints, run, report errors
  and are withdrawn when it is turned off.
- **Desktop endpoint:** the real `apps/desktop/mcp.cjs` with the page standing in for the window, driven by an MCP
  client over HTTP.

`node --test apps/desktop/test/mcp.test.cjs` covers the endpoint's auth, Host and Origin checks, and its JSON-RPC.

Not exercised: a real model from any provider writing modules (and each provider's CORS policy for calls from a page), a native WebMCP browser (Playwright's Chromium has none), and the
Electron IPC hop itself.
