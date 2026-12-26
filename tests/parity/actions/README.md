# Musician and agent replay

## Reproduce

Use the [build prerequisites](../../../docs/rust.md#build-requirements) and [prepare both checkouts](../upgrade.md#reproduce) on the same host. Keep the clean reference at `7023da45137667b2fc06129a4b33eb51a95f6f21`. Build both checkouts with `pnpm desktop:build` for packaged comparisons or `pnpm build` for web alone. Run these commands from the port with Node 26 and Playwright Chromium installed. Set `base` to the prepared reference directory.

```sh
node tests/parity/actions.mjs --reference="$base" --platform=web --control
node tests/parity/actions.mjs --reference="$base" --platform=desktop --control
node tests/parity/actions.mjs --reference="$base"
```

Each control replays the reference twice. The last command compares the reference to the port on both platforms. Pass `--platform=web` or `--platform=desktop` to compare one platform.

The [browser coverage run](../../coverage/web-actions.mjs) uses the same [action sequence](replay.mjs) in one disposable Chromium process. It checks the candidate’s behavior, observed Rust calls and exercised registry rows. The commands above compare the full checkpoint traces and tool definitions across builds without coverage instrumentation.

## Standalone FLOW

The new comparison retains the frozen checkpoint sequence. The candidate must identify each bundled pin against the generated digest, each local pin against its content address and the signed instrument against the original event and artifact. The common snapshot omits those verified pins. Project saves first have to match the actual serialized byte count, then the common count after removing pins. Source format and upgrade hints are checked against the exact historical JavaScript path.

The [catalog check](bindings.mjs) requires unchanged tool ordering, annotations, required inputs and original field types. It separately pins the changed descriptions and additional fields of eight module tools. Keep the approved changes visible in the report. A change to this digest warrants inspection of the fields and their meaning.

Run `node --test tests/parity/actions/bindings.test.mjs` after building the devices to check the comparison itself. WebMCP tools share some schema objects. Desktop serializes each tool independently. The regression test requires both forms to report the same complete list of changes.

After the shared trace, Web also exercises five [Workbench actions](flow-draft.mjs). It auditions a single HTML document, compares it with an editable historical module, verifies a downloaded copy byte for byte, confirms a separate fork and confirms switching a single slot. The original slot must stay unchanged until that second confirmation. These steps count toward candidate registry coverage and have no counterpart in the old build.

## Historical Rust port results

These runs used Chromium and the packaged desktop app on Apple silicon. The reference was `7023da4` and the candidate application build was `378a8ed`. The [full matrix](../../../docs/performance/rust/actions.md) lists the checkpoint numbers for every action. One accepted example counts once per registry row, even when a row lists several gestures. The scope is the behavior exercised in these examples.

| Run | Common checkpoints matched | Tool definitions matched | Accepted rows | Person-only rows | Extra refusals on the port |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium | 540/540 | 67/67 | 301/303 | 24/26 | 4/4 |
| Packaged desktop | 539/539 | 67/67 | 300/303 | 23/26 | 4/4 |

Both repeat-reference controls also passed. Each comparison includes 390 accepted tool steps, 69 expected denials and 10 direct musician edits through the store. Chromium adds 71 interface steps and desktop adds 70. One step can cover several actions, and a single action can require several steps.

The following table gives **registry row numbers** for Chromium. Desktop has one difference. Row 15 resumes a suspended Web Audio context with a keystroke. The simulated desktop clock starts without this gesture. Both runs leave the live ChatGPT sign-in on row 184 and physical MIDI connection on row 191 untested. MIDI assignment, replacement and deletion use the studio mapping tools.

| Area | Accepted | Musician | Store | Tool | Denial only | Registry only | Person only |
| --- | ---: | --- | --- | --- | --- | --- | --- |
| Transport | 15/15 | 2, 7, 15 | — | 1–6, 8–14 | — | — | 15 |
| Clips | 13/13 | 24–26 | — | 16–28 | — | — | — |
| Notes | 10/10 | — | — | 29–37, 215 | — | — | — |
| Scenes | 8/8 | — | — | 38–45 | — | — | — |
| Timeline | 24/24 | 49, 56, 66 | — | 46–48, 50–65, 67, 262–263 | — | — | 66 |
| Tracks | 17/17 | — | — | 68–84 | — | — | — |
| Routing | 23/23 | — | — | 85–107 | — | — | — |
| Modules | 42/42 | 140 | — | 108–139, 141–149 | — | — | — |
| Project | 9/9 | 158 | — | 150–157 | — | — | — |
| History | 5/5 | 159–160, 216 | — | 159–162 | — | — | — |
| Arrangement | 21/21 | — | — | 163–178, 280–284 | — | — | — |
| Layout | 4/4 | 179, 182 | — | 179–181 | — | — | 182 |
| Agent | 6/7 | 183, 185–189 | — | — | — | 184 | 183–189 |
| Misc | 1/2 | 190 | — | — | — | 191 | 190–191 |
| Projects | 13/13 | 194–195, 204 | — | 192–193, 196–203 | — | — | 195, 204 |
| Export | 1/1 | — | — | 205 | — | — | — |
| Discovery | 6/6 | — | — | 206–211 | — | — | — |
| MIDI | 3/3 | — | — | 212–214 | — | — | — |
| Audio | 11/11 | — | — | 217–223, 258–261 | — | — | — |
| Samples | 7/7 | — | — | 224–230 | — | — | — |
| Agents | 4/4 | 233–234 | — | 231–232 | — | — | 233–234 |
| Sound | 16/16 | 250 | — | 235–249 | — | — | 250 |
| Objectives | 7/7 | — | — | 251–257 | — | — | — |
| Listening | 5/5 | — | — | 264–265, 270–272 | — | — | — |
| Proposals | 4/4 | 267–269 | — | 266 | — | — | 267–269 |
| Composing | 7/7 | — | — | 273–279 | — | — | — |
| Context | 8/8 | 290, 299 | 290 | 285–289, 291 | — | — | 290, 299 |
| Settings | 7/7 | 295–298 | — | 292–294 | — | — | 295–298 |
| Variants | 4/4 | — | — | 300–303 | — | — | — |

## Reading the reports

Each passing pair writes a numbered Markdown matrix and a JSON record under `test-results/parity/actions/`. The reports use the row order from [the action registry](../../../apps/studio/src/agent/parity.ts). The matrix maps each action to the exact steps that reached it. Repeated calls and multiple routes to one action count once toward the row total.

| Column | Evidence |
| --- | --- |
| Musician | A click, drag or keystroke through the interface |
| Store | Direct musician edit through the studio store for clip, module and parameter locks |
| Tool call | An accepted action through the advertised WebMCP or desktop MCP tool |
| Denial | An expected error with the song, undo and redo history, proposals, mode, permissions, playback state and controls preserved |
| Person only | The registry intentionally assigns no agent tool |
| Dashes in every step column | Registry mapping only in this suite |

A registered tool, a rejected request or a different action on the same tool cannot establish a successful edit.

| Sequence | Behavior checked |
| --- | --- |
| [Connection](session.mjs) | Default off, registration, tool definitions, disconnection, refusal after disconnect and execution of packaged Rust exports |
| [Authority](authority.mjs) | Suggest, assist with and without a selected scope, collaborate, autopilot, proposal audition, decisions and reversal, read-only and hidden settings, restoring a changed setting, lock enforcement, dry run, atomic rollback and history navigation |
| [Song editing](music.mjs) | Notes, velocity, parameter locks, clip and scene edits, linked and independent regions, cue, loop, meter, tempo, record arm, keyboard undo and redo |
| [Routing](mix.mjs) | Track and return strips, sends, automation, effect parameters, blend, bypass, master routing, groups and track order |
| [Studio controls](controls.mjs) | Layout save and restore, timeline selection, zoom, follow, divider drag and reset, groove launches, handing tracks back to the timeline, meter activity, seek and stop |
| [Connections and conversations](agents.mjs) | Synthetic credential setup and lock, switching models, audio role, two concurrent read-only teammates, tool denials, whole-turn undo and redo, conversation import and export |
| [Permissions](permissions.mjs) | Temporary clipboard, storage refusal and grant, approval policy, settings import with unknown and invalid fields and settings export |
| [Discovery](discovery.mjs) | Note audition, MIDI maps, search, presets and parameter edits |
| [Context](context.mjs) | Brief, song sections, variants, feedback and consent |
| [Projects](projects.mjs) | Rights, metadata, versions, duplicate, recent projects, restore, JSON round trip and bundled songs |
| [Playback](playback.mjs) | Health and load reports, recalibration, strip and return levels, mute diagnosis, sidechain cycle refusal and mix latency |
| [Workbench](workbench.mjs) | Recovery after an injected module stop, signal tests, profiling, analysis and matched comparison |
| [Rendering](render.mjs) | WAV and stems, preview readings, masking, before and after mix, objective history, live strip, bounce, freeze, unfreeze and flatten |
| [Samples](samples.mjs) | Generated stereo PCM, SHA-256, tags, editing, search, stretch, mapping and deletion rules |
| [Performance](performance.mjs) | Torus gesture storage, composition script rollback, playable range and articulation reports, module source, patch, fork and window controls |
| [Sound](sound.mjs) | Seeded local generation, rejection, correction, comparison, refinement, adoption, cancellation and approval |
| [Recording](record.mjs) | Two seconds of synthetic stereo input, one fixed bar, exact stored PCM digest, discard, retained sample and undo |
| [Guests](modules.mjs) | HEAVY preset inside the isolated SQUASH frame, signed NIP-5D address, intercepted manifest and blob requests, quarantine and streaming |

## Differences and limitations

In the reference, SUB slots 2 and 3 hold separate ROOT clips under the same ID. With that ID locked, a rename of slot 2 changed only that slot and added an undo step. The same request for slot 3 was refused. The ordinary comparison uses a unique KIT clip for the denial check. The port also has to refuse edits through **both** shared slots while preserving the whole project and history.

The reference restricted the list of tools offered to a read-only teammate. The port also checks that list when dispatching calls. Two further checks send a track rename and a nested delegation query from that role. Both must fail and preserve the session. These two refusals and the two clip refusals are separate from the common checkpoint counts.

A local synthetic quote of three test credits exercises musician approval. The agent cannot approve its own request. After the musician clicked APPROVE, the job completed and its record identified the musician as the approver. On both builds the pending card remained visible until COMMISSIONS reopened. The reports record this display issue separately and check the approved result after reopening. No payment or provider account was involved.

The Torus test reads written gestures from the stored clip. The reference `read_clip` response omits those gestures. The row establishes successful writing, validation and clearing only.

## Isolation and comparison

The web run provides a minimal `document.modelContext` registry, calls the studio’s registered tools and observes their abort signals. It does not drive a browser assistant. The desktop run uses a temporary profile’s authenticated loopback endpoint. It also checks refusal of unauthenticated and browser-origin requests.

The [session harness](../upgrade/session.mjs) creates fresh profiles, mutes browser output, hides the packaged window and uses a simulated desktop clock. It blocks external requests. Local model responses, virtual relay messages and the signed module blob are supplied by Playwright. A synthetic input callback feeds the studio recorder without opening a microphone. The runner deletes each profile. Reports omit bearer tokens, tool payloads and profiles.

Each checkpoint covers the complete project, history and proposal summaries, permissions, selected objects, clipboards, layout and transport controls. Tool responses are also compared. Generated IDs receive stable aliases while retaining their prefixes and references. Creation and edit times are checked for consistency, history ages must be nonnegative and time-dependent fields are normalized. Live CPU, XRUN, frame and timing fields have separate validity checks. These runs make no timing or audio-device performance claims.

The two builds load identical signed FUZZSAW bytes from the reference SDK. A fresh Workbench build embeds its own SDK, so its HTML and content address change. For the REPORTER original, patch and fork, the test independently rebuilds the expected HTML with each checkout's SDK and checks the full SHA-256 against the ID returned by the Studio. Only those three verified addresses receive corresponding names in the state comparison. The raw report keeps all six hashes. Every other content address compares directly.

Both port runs require calls to the packaged Rust exports for editing authority, history commit, navigation and rollback, track sources, scene destinations and planning. The reference must run without those exports.
