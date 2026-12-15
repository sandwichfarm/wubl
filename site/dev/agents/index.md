---
title: "Driving the studio"
description: "One tool set drives the wubl studio: from its built-in agent, from a browser agent over WebMCP, or from a local MCP client on the desktop app."
---

# Driving the studio

```console
claude mcp add --transport http wubl http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"
```

The command the desktop app copies under CONNECT AN AGENT → MCP ENDPOINT ON → COPY claude mcp add ….

The studio exposes one set of tools, defined once in `apps/studio/src/agent/tools.ts` (`TOOLS`, run by `runTool`). Three adapters offer them; each tool, its input schema and its `readOnly` and `consequential` flags are on the [agent tools reference](/reference/agent-tools).

| Path | Where | Adapter | Default |
|---|---|---|---|
| built-in agent | browser and desktop | `apps/studio/src/agent/claude.ts`, `providers.ts` | needs a key (or a keyless provider) |
| WebMCP | browser only, experimental | `apps/studio/src/agent/webmcp.ts` | off |
| local MCP endpoint | desktop app only | `apps/studio/src/agent/desktop.ts`, `apps/desktop/mcp.cjs` | off |

The user-facing overview is `docs/agent.md`.

## The tools

Tracks, chain slots (0 is the instrument, 1–2 the effects), clip slots and scenes count from 1, as the musician sees them. Clip times are in beats and timeline positions in bars. Returns are `"A"` and `"B"` and the master chain is `"master"`: tools that take a chain accept them as `track` (effects only). Every handler validates its own input, because a connected agent is not the UI. A wrong input comes back as `{ error: "<message>" }` so the agent can fix the call; it is never thrown at the transport.

`TOOLS` in `tools.ts` is assembled from four files; helpers are shared from two more:

| File | Tools | Covers |
|---|---|---|
| `tools.ts` | [`get_session`](/reference/agent-tools#get-session), [`list_modules`](/reference/agent-tools#list-modules), [`describe_module`](/reference/agent-tools#describe-module), [`add_module`](/reference/agent-tools#add-module), [`remove_module`](/reference/agent-tools#remove-module), [`set_param`](/reference/agent-tools#set-param), [`set_track`](/reference/agent-tools#set-track), [`write_clip`](/reference/agent-tools#write-clip), [`read_clip`](/reference/agent-tools#read-clip), [`transport`](/reference/agent-tools#transport), [`create_module`](/reference/agent-tools#create-module), [`load_module`](/reference/agent-tools#load-module); `runTool` | the session, modules and chains, clips, the transport, runtime modules |
| `tools-studio.ts` (`STUDIO_TOOLS`) | `history`, `select`, `clip`, `write_torus`, `scene`, `track`, `module`, `get_timeline`, `timeline`, `set_studio`, `play_notes`, `project`, `layout` | undo and redo, selection, clip and scene editing, the timeline, studio settings, live notes, panes |
| `tools-arrange.ts` (`ARRANGE_TOOLS`) | `tempo`, `automation`, `scene_follow` | tempo automation, parameter automation, follow actions |
| `tools-library.ts` (`LIBRARY_TOOLS`) | `projects`, `export_stems`, `presets`, `preview`, `midi_map` | the projects library, stem export, presets, previews, MIDI learn |
| `args.ts` | — | `AgentTool`, `ToolError` and the input checkers (`intIn`, `numIn`, `str`, `oneOf`, `track0`, `slot0`, `barTicks`, …) |
| `routing.ts` | — | chain arguments (`CHAIN_ARG`, `chain0`), sends and return strips (`parseSends`, `setStrip`), and how `get_session` reports them |

Each entry is an `AgentTool` (`args.ts`): `name`, `description`, `inputSchema`, `run(store, input)`, and two optional flags. `readOnly` marks a tool that only reads. `consequential` marks a tool that runs code the studio did not ship; only `create_module` and `load_module` set it (see [Modules written at runtime](/agents/runtime-modules)). The [reference](/reference/agent-tools) lists both flags per tool.

Many tools take an `action` (`clip` with `create`, `delete`, `duplicate`, …); the reference has each schema. Which tool and action matches each thing a person can do is in [Human and agent parity](/agents/parity).

### Undo

`runTool` runs every tool that is not `readOnly` inside `store.transact(…, { actor: 'agent' })`, so one call is one undo step, marked as the agent's in the history. The built-in agent records the undo position before and after each turn (`AgentSession.turn` in `claude.ts`), and its **UNDO THIS TURN** card jumps back to before the turn while the history is still where the turn left it (`turnState` in `apps/studio/src/history-view.ts`). An agent can move through the history itself with the `history` tool.

A good session reads with `get_session` before it changes anything. The studio shows each call as a flash ("agent · set param").

## Built-in agent

In the studio: the sidebar's **AGENT** view → **MODEL**: pick a provider, paste its key, pick a model. Settings live in `localStorage` under `wubl.agent`, with one key and one model per provider. Requests go straight from the page to the provider (or to **ENDPOINT**, which overrides the provider's URL for a gateway or proxy that speaks the same API) and are billed to the key.

| Provider (`ProviderId`) | API | Default model |
|---|---|---|
| Claude (`anthropic`) | Anthropic Messages via `@anthropic-ai/sdk`; **EFFORT** selectable | `claude-opus-5-5` |
| OpenRouter (`openrouter`) | OpenAI chat completions, `https://openrouter.ai/api/v1` | `openrouter/auto` |
| ChatGPT (`openai`) | `https://api.openai.com/v1` | `gpt-5` |
| Gemini (`gemini`) | Gemini's OpenAI-compatible endpoint; tool schemas reduced to the subset it accepts | `gemini-2.5-pro` |
| Grok (`xai`) | `https://api.x.ai/v1` | `grok-4` |
| Groq (`groq`) | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
| Mistral (`mistral`) | `https://api.mistral.ai/v1` | `mistral-large-latest` |
| DeepSeek (`deepseek`) | `https://api.deepseek.com/v1` | `deepseek-chat` |
| Ollama (`ollama`) | `http://localhost:11434/v1`, no key; set `OLLAMA_ORIGINS` to allow the studio's origin | `qwen3` |
| Custom (`custom`) | any OpenAI-compatible server; set ENDPOINT and MODEL | — |

The defaults come from `PROVIDERS` in `providers.ts`; the ↻ button lists the provider's own models (`GET /models`). Claude runs the Messages API tool loop in `AgentSession.send`; every other provider shares one chat-completions tool loop. Either loop stops after 40 turns per message. The system prompt is `SYSTEM_PROMPT` in `apps/studio/src/agent/prompt.ts`.

The built-in agent calls `runTool` directly and does not ask before `create_module` or `load_module`; those still go through the quarantine.

## WebMCP (browser, experimental)

**CONNECT AN AGENT → WEBMCP ON** calls `setWebMcp` (`webmcp.ts`), which registers every tool with the page's model context: `document.modelContext.registerTool`, or `navigator.modelContext` in Chrome before 152. The choice is kept in `localStorage` as `wubl.webmcp`.

- Each tool is registered with its name prefixed `wubl_`, its description and its input schema.
- Annotations: `readOnlyHint` for the read-only tools, `consequentialHint` for `create_module` and `load_module`, so a browser that supports it asks the user before they run.
- `execute` returns the tool's result as a JSON string, or `{ "error": … }`.
- Turning it off aborts every registration through one `AbortController`.

The switch is disabled where there is no model context (Chrome exposes it behind a flag or an origin trial), and the desktop app never offers WebMCP.

## Local MCP endpoint (desktop app)

**CONNECT AN AGENT → MCP ENDPOINT ON** calls `setMcp` (`desktop.ts`), which asks the Electron main process to start `mcpEndpoint` (`apps/desktop/mcp.cjs`) with the tool list.

| Property | Value |
|---|---|
| URL | `http://127.0.0.1:<port>/mcp`, POST only |
| Transport | MCP streamable HTTP, JSON responses only (no SSE) |
| Protocol versions | `2025-11-25`, `2025-06-18`, `2025-03-26` (the client's if listed, else the newest) |
| Methods | `initialize`, `ping`, `tools/list`, `tools/call`; notifications get 202 |
| Auth | `Authorization: Bearer <token>`, compared in constant time; otherwise 401 |
| Refused | any `Origin` header (403, so no web page can call it), a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (404), bodies over 16 MiB (413) |
| Persistence | `mcp-port` and `mcp-token` in the app profile, mode 0600, so a configured agent keeps working; a busy saved port falls back to a free one |
| Call timeout | 120 s per tool call |

The endpoint never interprets a call. It relays it over IPC to the studio window, which runs it with `runTool` and sends the result back; if the window is closed or reloads, pending calls fail with a reason. `tools/call` results are one text content item holding the JSON result, with `isError` set on failure.

The UI shows the URL and token and copies a ready `claude mcp add` command (top of this page). Any MCP client that speaks streamable HTTP with a bearer header works the same way.

Tool annotations here are `readOnlyHint`, `destructiveHint: false` and `openWorldHint: false`. The endpoint does not ask before `create_module` or `load_module`; confirmation, if any, is the MCP client's.

## Tests

`node tests/e2e/agent.mjs` (part of `pnpm test:e2e`, headless) stubs the Messages API in the page and covers the built-in agent, WebMCP against a stub model context, and the real `mcp.cjs` driven by an MCP client. `node --test apps/desktop/test/mcp.test.cjs` covers the endpoint's auth, Host and Origin checks and its JSON-RPC.
