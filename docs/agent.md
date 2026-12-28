# Agents in wubl

wubl can be driven by an AI agent, and an agent can write new modules that load while the studio runs. Every path
uses one set of tools (`apps/studio/src/agent/tools.ts`), and every module an agent supplies goes through the same
quarantine as **LOAD**.

| | Browser (wubl.one) | Desktop app |
|---|---|---|
| **Built-in agent** (Claude, AGENT tab in the sidebar) | yes | yes |
| **Connect an outside agent** | WebMCP, experimental, off by default | local MCP endpoint, off by default |
| **Agent-written modules** | yes | yes |
| **ChatGPT plan** (Sign in with ChatGPT) | no: use a ChatGPT API key | yes |

## The built-in agent

Open the sidebar's **AGENT** view (or FIND → "Sidebar: AGENT") and add a **connection**: a provider, its key, a
model, and optionally an endpoint and (Claude) an effort.

| Provider | API | Default model |
|---|---|---|
| Claude | Anthropic Messages (`@anthropic-ai/sdk`), effort selectable | `claude-opus-5-5` |
| OpenRouter | OpenAI chat completions, `openrouter.ai/api/v1` | `openrouter/auto` |
| ChatGPT plan (desktop app) | Sign in with ChatGPT; OpenAI Responses API, `api.openai.com/v1/responses`, billed to your ChatGPT plan | the first model in your account's list |
| ChatGPT | OpenAI, `api.openai.com/v1` | `gpt-5` |
| Gemini | Gemini's OpenAI-compatible endpoint, with tool schemas reduced to what it accepts | `gemini-2.5-pro` |
| Grok | xAI, `api.x.ai/v1` | `grok-4` |
| Groq · Mistral · DeepSeek | their OpenAI-compatible APIs | see the picker |
| Ollama (local) | `localhost:11434/v1`, no key; set `OLLAMA_ORIGINS` to allow the studio's origin | `qwen3` |
| Custom | any OpenAI-compatible server: set ENDPOINT and MODEL | |

### ChatGPT plan (desktop app)

The **ChatGPT plan** provider runs the agent on the usage included in your ChatGPT plan, through OpenAI's
[Sign in with ChatGPT, ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source) route for
open-source, locally hosted apps. It sits beside the API-key **ChatGPT** provider, which is unchanged.

- **Sign in:** NEW CONNECTION → ChatGPT plan → **Continue with ChatGPT**. Your browser opens at OpenAI; choose the
  account and workspace, name the app and allow plan usage. The reply comes back to the app on `127.0.0.1`
  (port 1455, or another free port). The first sign-in registers wubl with your account (an `oaiapp_…` client id,
  bound to that account and workspace); later sign-ins reuse it.
- **Keys first:** the sign-in is encrypted with your other keys (sealed by this computer's keystore, or by the keys
  passphrase where there is none), and the desktop app keeps the encrypted record in a file only your user can read.
  Tokens never go into the page's storage.
- **Models:** the MODEL list is your account's catalog (`GET /v1/models`). It is not a promise of access: a model is
  confirmed when a reply completes.
- **Requests:** `POST /v1/responses`, streamed, with nothing stored at OpenAI (`store: false`), so the whole
  conversation is sent each time. wubl's tools go in as function tools in one `wubl` namespace.
- **Through the app, not the page:** the desktop app's main process makes the sign-in calls and the two API calls (the
  model list and replies) and streams each reply back to the panel. Stop cancels the request there.
- **Limits:** when the plan's limit (or one you set for wubl) is reached, requests pause and the panel shows
  **Manage usage**, which opens ChatGPT settings → Usage. wubl doesn't retry and doesn't guess a reset time. If a
  model isn't on your plan, pick another from the list and resend.
- **Sign out** (in the connection's edit form) revokes the session with OpenAI and deletes the tokens; signing in
  again reuses the registration. To cut wubl off from elsewhere, disconnect it in ChatGPT settings.
- **Not on wubl.one:** OpenAI's rules cover open-source, locally hosted apps; the sign-in needs a `127.0.0.1`
  callback; and tokens must stay out of browser storage. In the browser, use a ChatGPT API key.

### Connections

You can have any number of connections, several per provider too (two Claude keys, a work gateway, a local Ollama).
The **connection chip** under the message box shows which one the next message goes to. Click it, press **⌥1–9**
while typing, or use FIND "Agent: use connection …" to switch. Each conversation keeps its own connection, and
a new one starts on the default (★). **CONNECTIONS** at the foot of the view lists them: right-click or ⋯ to edit,
make default, duplicate, reorder (the ⌥ order) or delete. In the edit form, **TEST** (or ↻ next to MODEL) lists
the provider's models (`GET /models`), which also checks the key. Once a key is saved it is shown as `•••• 8f3Q` and
can be replaced, never read back. **ENDPOINT** overrides the provider's URL, for a gateway or proxy that speaks the
same API. Requests go straight from the page to that endpoint and are billed to the key.

Settings from before connections (`wubl.agent`: one key per provider and a shared endpoint) are moved into
connections on first load, and the old entry is deleted.

### Keys: encrypted, unlocked once per session

The first time keys exist, the view offers to protect them (**SKIP** keeps them unencrypted, as before).

- **Sealing:** each key is sealed with AES-256-GCM under a random 256-bit vault key. The connection id is the
  additional data, so a sealed key can't be moved to another connection.
- **Unwrapping:** the vault key is stored only wrapped. A passphrase unwraps it through Argon2id (64 MiB, 3 passes,
  `@noble/hashes`, since WebCrypto has no Argon2). Where the browser has WebAuthn PRF, a passkey can unwrap it too,
  through HKDF-SHA-256. The passkey's secret never leaves the authenticator.
- **Quantum resistance:** only symmetric 256-bit primitives are used, no RSA and no elliptic curves. Against
  Grover's algorithm that still leaves 128-bit strength. There is no public-key step that ML-KEM could protect.
- **Per session:** a new session starts locked. Past conversations can be read, and local keyless connections
  still work, but nothing is sent with a key until it is unlocked.
  - Once unlocked, the vault key is held in this tab's memory as a non-extractable `CryptoKey`.
  - Each key is opened just before its request.
  - Keys never go into projects, exports, history, conversations or tool results.
  - **🔓 → Lock now** drops the key at once, after stopping any running turn.
  - **LOCK AFTER** can also lock after 15 minutes or an hour without input.
- **Forgot the passphrase:** **RESET KEYS** deletes only the sealed keys. Connections, models and conversations stay.
- **Not protected:** code that runs inside the page while it is unlocked, such as a malicious extension.

### Keys on desktop: the system keystore, nothing to type

The desktop app keeps every secret the same way: API keys, the ChatGPT sign-in, sound provider keys and a nostr key
kept on this computer are all sealed under the one vault key (`apps/studio/src/secrets.ts`). Only how that key is
kept differs:

- **With a system keystore** (the macOS Keychain, Windows DPAPI, the Secret Service on Linux): the keystore seals the
  vault key (Electron `safeStorage`, `apps/desktop/keystore.cjs`), in a file only your user can read. The vault opens
  when the app starts. There is no passphrase, no lock and no setup page.
- **Without one** (Linux with no keyring: `safeStorage`'s `basic_text` backend is a fixed password, so it does not
  count): one passphrase, as in the browser, for all of the same secrets. Signing in with a key on this computer
  sets it up or unlocks it; unlocking in the agent panel unlocks the nostr key too.

What existed before moves in on its own:

| Before | What happens |
| --- | --- |
| Keys stored unencrypted (**SKIP**) | Sealed at the next start. **KEYS** says so once. |
| A passphrase vault | Asked for the passphrase one last time. The vault key is sealed in the keystore, read back, and only then is the passphrase wrap removed. Nothing is re-encrypted: every sealed secret stays valid. |
| A nostr key in the app's own keystore file (`nostr-keys/<pubkey>`) | Sealed into the vault the first time the account loads; the old file is removed. |
| A nostr key as an ncryptsec (no keystore at the time) | Moves into the vault when it is next unlocked with its passphrase. |
| A forgotten passphrase | **RESET KEYS**, as before. A new keystore vault is ready at once. |

If the keystore no longer has the key (a deleted Keychain entry, a profile copied to another computer), the app says
so instead of asking for a passphrase, and **RESET KEYS** starts again. **RESET KEYS** deletes every sealed secret,
a nostr key kept on this computer included: keep a copy of an nsec you care about.

### Conversations

Every conversation is saved in IndexedDB `wubl-agent`. Each one has a small `meta` record for the list, with its
`body` (the log and the model's history) stored apart.

- **The list:** **☰** lists conversations for this project (or **ALL**), pinned first, then by day. Search covers
  titles and your messages. Rows open on click and rename on double-click. Right-click or ⋯ to pin, export as JSON
  or delete. **+ NEW** starts a conversation. A conversation still running keeps going when you open another.
- **Resuming:** the history is kept in one neutral form (`apps/studio/src/agent/history.ts`), tool calls and
  results included, and converted for whichever API the next message goes to. A resumed conversation goes on with
  its context, and the log marks where it was picked up (`RESUMED · N MESSAGES KEPT`). Claude's own blocks,
  thinking included, are sent back verbatim while it stays on Claude. Switching connection mid-conversation
  carries the context over and draws a line in the log. UNDO THIS TURN is offered only for turns of this session.
- **While it works:** the last row of the log shows what the agent is doing (`thinking…`, or the tool it is
  running) and for how long, with an animated level meter. The header and the **AGENT** tab show a smaller meter or
  a pulsing dot, so a turn running behind another view is still visible. Animations stop under
  `prefers-reduced-motion`.
- **When a turn ends:** the log scrolls down only as far as the top of the agent's last reply (or error), so a long
  reply or a big turn card never hides it. The turn card lists up to four calls and folds the rest behind
  **+ N MORE**. Scrolling up while the agent works stops the log from following; sending a message starts it again.
- **Clearing:** conversations have a **BUDGET** (10, 50 or 200 MB, or AUTO; 50 MB by default). The least recently
  used ones are cleared:
  - when the conversations go past the budget;
  - when a write fails with `QuotaExceededError` (cleared, then the write is retried);
  - when `navigator.storage.estimate()` reports wubl's storage over 90% full.

  The open, running and pinned conversations are never cleared, and neither are modules, projects or samples. A
  cleared conversation leaves its title under STORAGE › CLEARED (the newest 20). The view asks
  `navigator.storage.persist()` once, so the browser doesn't clear wubl's data on its own.

## Modules written at runtime

Give `create_module` a name, `format: "flow"`, the complete [FLOW](https://flow.wubl.one/) HTML document in
`code` and an optional track. The tool includes a working instrument you can also edit in **BENCH › + FLOW**.
`test_module`, `analyse_module`, `profile_module` and `compare_modules` accept drafts in the same format.
`load_module` accepts a complete FLOW document in `html` or a signed address in `address`.

Studio checks new documents in quarantine and plays a held note or a 220 Hz tone. Output must be finite and
peak at or below 4. On success the agent receives the peak level and the local ID `flow:<sha256 of the HTML>`.
The original source stays available through `get_module_source`. A `.wubl.zip` carries the installed module
with the project for offline use in another profile.

Existing JavaScript modules use the global `wubl` SDK and a `sha256:` ID. Omitting `format` on creation keeps
this path for older clients. `get_session` and `describe_module` can flag historical bindings, including direct
guests that already report `transport: "flow"`. Check for editable source first. A [Workbench fork](module-workbench.md#fork-a-historical-module)
needs a complete rewrite and the musician's approval. Switching one slot requires a separate comparison and
approval. The signed original stays intact.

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
slots and scenes count from 1, and clip times are in beats. A session holds up to 64 tracks, including nested groups.
Each instrument track has 16 Groove slots. Groups take their input from other tracks and have no clips.
Each track or group can hold up to 8 effects (chain slots 1–8). Returns are `"A"` to `"H"` (up to 8, as many
as exist) and the master chain is `"master"`: `add_module`, `remove_module`, `describe_module`, `set_param`, `select`,
`presets` and `module` take them as `track` (effects only), `set_track` sets a return's strip and a track's `sends` (to any
return), and `get_session` reads each track's group, output, frozen state and sends, every return and the master chain.
Structure is `track` `add`, `add_group`, `delete`, `group` (a list of tracks into a new group), `ungroup`, `output` (a
group's track number or `"master"`), `freeze` and `unfreeze`; returns are `returns` `list` / `add` / `remove`. Strip
automation is the `automation` tool with `chain: "mix"` on a track or return and `param` `volume` (dB), `pan` (-1..1) or
`send:A`…`send:H` (dB); its values are clamped to the range. Every handler validates its own input, and errors go back to
the agent as text.

### Live listening

With playback running, use `listen_live` to capture a stereo passage directly from the web or desktop mixer.
The default is four seconds, with a maximum of twelve. Omit `track` for the master, or pass a one-based track
number for its post-fader strip before downstream bus and master processing. Listening leaves the transport
running. The chat model needs an audio-capable connection to receive the WAV. The desktop MCP endpoint can
also return the audio attachment.

### Levels: `get_levels`

Use `get_levels` for a technical signal check. It measures for `seconds` (default 2, at most 10) and
reports, per track:

- the notes that reached the instrument;
- the peak in dBFS out of every module in the chain (chain 0 is the instrument, then each effect; `null` is
  silence);
- the level before and after the fader;
- a `problem` sentence naming where the sound stops.

The returns, the master chain and the master output come back the same way. Typical problems: a module that
turns sound into silence or takes most of the level off (`lost at chain 1 (fx-filter)…`, or `too quiet to hear …
mostly because of chain 1 (fx-filter)`), an instrument that got notes but made no sound, and a chain that is
loud before the fader but silent after it (muted, another track soloed, volume at -70). If nothing played, it
says so rather than reporting a fault. `audition` (a pitch) with `track` holds a note on that track while it
listens, so a track can be checked with the transport stopped.

The levels come from taps in the studio's chain runner (`Studio.openLevels`, `apps/studio/src/audio/levels.ts`).
They see every block a module returns and each chain's input and output, so they work the same in the browser
and in the desktop app. The post-fader figures are the mixer's own meters, held at their peak for the window.
Exports are never measured. The system prompt tells the agent to check a track it has built, and to measure
before guessing when something is silent.

## Meter and timeline clips

Open **TIMELINE → METER** to set a signature at a bar. Grouping controls the beat accents, such as `3+3` in 6/8
or `2+2+3` in 7/8. The ruler, metronome and timeline tools follow the meter changes. Tempo points and ramps use
quarter-note BPM. Changing the meter preserves the tick positions of existing material.

The **New timeline clip here** lane action creates a note clip without occupying a Groove slot. **Make unique**
detaches a linked note clip from its slot. Agents can pass `at_bar` to `write_clip` to create independent notes
or a `region` ID to read and edit them. A clip can have its own meter while being arranged against the song's grid.

## Composition scripts

Use `composition_script` to generate regular editable notes, arrange clips and write automation together. A program is a JSON array with calls (`tool`, `input`, optional `as`) and loops (`each`, `in`, `do`). It can call the studio's musical edit and read tools. It has no access to the operating system, network or audio runtime. The studio applies a program as one undo step. Set `dry_run: true` to check the calls and roll back the edit.

For example, write a repeating motif on track 1 and place it twice.

```json
{
  "label": "Lay out the bass motif",
  "program": [
    {
      "tool": "write_clip",
      "input": {
        "track": 1,
        "slot": 1,
        "bars": 1,
        "notes": {
          "$map": {
            "var": "i",
            "in": { "$range": [0, 4] },
            "value": { "start": { "$var": "i" }, "length": 0.75, "pitch": 48 }
          }
        }
      }
    },
    {
      "each": "bar",
      "in": [1, 5],
      "do": [
        { "tool": "timeline", "input": { "action": "place_clip", "track": 1, "slot": 1, "bar": { "$var": "bar" } } }
      ]
    }
  ]
}
```

`$range` takes an inclusive start, exclusive end and optional step. `$map` applies a template to each member of an array. A variable can refer to an object field, as in `{"$var":"note.pitch"}`. Use `{"$calc":["+",1,{"$var":"i"}]}` for arithmetic with `+`, `-`, `*`, `/` or `%`. A call can refer to an earlier result with the same `"$name.field"` syntax as `batch_edit`. The expanded program can call up to 200 operations.

### Try 192 measures of 6/8

Start with a blank timeline and a drum kit on track 1. Pass [the downbeat script](agent-chat/compound-pulse.json)
to `composition_script`. It sets the meter and writes a single independent region with a kick on each downbeat.
Note positions count quarter notes, so each measure spans three units. At 120 BPM the part lasts 4 minutes
and 48 seconds. Undo once to remove the part and restore the previous meter.

For a full arrangement, download [Tidal Atlas](agent-chat/tidal-atlas.wubl.json) and open it with
**FILE → Import → Song file**. It uses seven built-in instruments, 45 independent regions and six tempo ramps.
Select the first FELT PIANO region to see the two groups of three eighth notes in the piano roll.

![Tidal Atlas in Studio, with 192 measures of 6/8, eight sections and the felt piano part open](screenshots/compound-arrangement.png)

## Musical memory

Open **AGENT → MUSICAL MEMORY** to edit the preferences, feedback and techniques you want the agent to carry across projects. **Save & share** stores the notes in this browser or desktop profile and includes them with future requests to the selected chat model. **Clear** stops sending the saved profile. The profile lives outside song and conversation files.

You can also ask the agent to remember a preference. Its suggestion appears in chat and becomes part of musical memory when you press **Save & share** on the card.

## Tests

`node tests/e2e/levels.mjs` (headless) closes the starter's SUB filter (low-pass at 20 Hz). A scripted agent
then finds it with `get_levels`, opens the cutoff with `set_param` and measures again. Next it silences the
instrument itself (POLY's oscillator mix at 0), and `get_levels` must blame POLY's own settings. The screenshots
below come from that run (`WUBL_SHOTS=1`).

![get_levels finding a closed filter](screenshots/agent-levels.png)
![get_levels blaming a silent instrument](screenshots/agent-levels-instrument.png)

`node tests/e2e/agent.mjs` (headless, part of `pnpm test:e2e`) stubs the Messages API in the page, so it needs no
key and makes no network requests. It covers:

- **Built-in agent:** a refused module and the reason sent back, then a working module placed and heard, a clip
  written and launched, and the module mounting again after a reload.
- **Connections, keys and conversations:**
  - the old single key is moved into a connection and encrypted;
  - every provider is added as a connection in one conversation, which switches connection with its context
    carried over;
  - a reload starts locked, a wrong passphrase is refused, and the resumed conversation's next request carries the
    earlier context with the key opened from the vault;
  - Lock now works;
  - past a 10 MB budget, the oldest unpinned conversation is cleared.
- `tests/e2e/keystore.mjs`: the desktop's system keystore against a stand-in bridge: a key saved and reopened with
  nothing typed, unencrypted keys and a passphrase vault moving in, a nostr key in the same vault, one passphrase
  for everything without a keystore, a lost key, and the browser unchanged.
- `tests/e2e/agent-passkey.mjs`: unlocking with a passkey, against Chromium's virtual WebAuthn authenticator with
  PRF.
- `apps/studio/test/agent-vault.test.ts` and `agent-conversations.test.ts` (unit) cover:
  - the vault: sealing, binding to a connection, lock and unlock, passphrase change, passkeys, reset;
  - the system keystore: a new vault with nothing to type, a passphrase vault moving in at its next unlock, a
    keystore that fails or loses the key, and nostr keys in the vault;
  - migration and connection status;
  - history conversion both ways;
  - clearing by budget, by quota and by the storage estimate.
- **WebMCP:** against a stub `document.modelContext`, the tools register with the right hints, run, report errors
  and are withdrawn when it is turned off.
- **Desktop endpoint:** the real `apps/desktop/mcp.cjs` with the page standing in for the window, driven by an MCP
  client over HTTP.

`node --test apps/desktop/test/mcp.test.cjs` covers the endpoint's auth, Host and Origin checks, and its JSON-RPC.

Not exercised: a real model from any provider writing modules (and each provider's CORS policy for calls from a page), a native WebMCP browser (Playwright's Chromium has none), and the
Electron IPC hop itself.
