# Human ↔ agent parity

Every action a person can take in wubl, and the agent tool that does the same. Generated from
`apps/studio/src/agent/parity.ts`; `apps/studio/test/parity.test.ts` fails if a tool is missing or this file is stale.
Tools are served to the built-in agent, WebMCP and the desktop MCP endpoint alike.

281 of 308 actions have a tool; the rest say why not.

| Area | Action | A person | Agent tool | Note |
|---|---|---|---|---|
| Transport | Play / stop | SPACE, ▶ | `transport.play` |  |
| Transport | Stop | SPACE, ▶ | `transport.stop` |  |
| Transport | Stop all clips | header ■, STOP ALL | `transport.stop_clips` |  |
| Transport | Bring the song in under a groove-only run | +SONG chip | `transport.play_song` |  |
| Transport | Stop one track | track ■, deck pad | `track.stop` |  |
| Transport | Set tempo | BPM chip | `transport.tempo` |  |
| Transport | Tap tempo | TAP | `transport.tempo` | tapping is a timing gesture; the agent sets the tempo it means |
| Transport | Record on / off | ● button | `set_studio` |  |
| Transport | Metronome | metronome button | `set_studio` |  |
| Transport | Swing | SWING chip | `set_studio` |  |
| Transport | Launch quantise | LAUNCH chip | `set_studio` |  |
| Transport | Master volume | master fader | `set_studio` |  |
| Transport | Keyboard octave / velocity | [ ] - =, OCT / VEL chips | `set_studio` |  |
| Transport | Audio horizon lock | status bar HORIZON | `set_studio` |  |
| Transport | Start audio | first click or key | — | browsers start audio only on a person's gesture |
| Clips | Select a clip slot | click a cell, arrows | `select` |  |
| Clips | Launch / stop a clip | click, ENTER, deck pad | `clip.launch` |  |
| Clips | Launch a clip (transport form) | click a cell | `transport.launch_clip` |  |
| Clips | New clip | double-click, ENTER, menu | `clip.create` |  |
| Clips | Delete a clip | ⌫, menu | `clip.delete` |  |
| Clips | Duplicate a clip | ⌘D, menu | `clip.duplicate` |  |
| Clips | Rename a clip | menu, INSPECT | `clip.rename` |  |
| Clips | Clip length | menu, INSPECT, editor side | `clip.length` |  |
| Clips | Copy / cut / paste a clip | ⌘C ⌘X ⌘V, menu | `clip.copy` |  |
| Clips | Cut a clip | ⌘X | `clip.cut` |  |
| Clips | Paste a clip | ⌘V | `clip.paste` |  |
| Clips | Move / ⌥-copy a clip | drag, ⌥-drag | `clip.move` |  |
| Clips | Stop a track's clip | menu | `clip.stop` |  |
| Notes | Add, delete, move, lengthen notes | ROLL / STEPS / TRACKER clicks, drags, keys | `write_clip` |  |
| Notes | Read notes | looking at the editor | `read_clip` |  |
| Notes | Velocity | velocity lane, ⌥↑↓, step scroll | `write_clip` |  |
| Notes | Note FX and param locks | TRACKER FX column | `write_clip` |  |
| Notes | Transpose | ⇧↑↓, ±1 ±12 buttons | `clip.transpose` |  |
| Notes | Quantise | QUANT, menu | `clip.quantise` |  |
| Notes | Legato | LEGATO, menu | `clip.legato` |  |
| Notes | Torus pattern edits | Torus editor | `write_torus` |  |
| Notes | Play notes live / record them | Z-row keys, MIDI keyboard | `play_notes` |  |
| Scenes | Launch a scene | scene button, ⇧ENTER | `scene.launch` |  |
| Scenes | Launch a scene (transport form) | scene button | `transport.launch_scene` |  |
| Scenes | Rename a scene | double-click, menu | `scene.rename` |  |
| Scenes | Duplicate a scene | menu, ⌥-drag | `scene.duplicate` |  |
| Scenes | Insert a scene | menu | `scene.insert` |  |
| Scenes | Delete a scene | menu | `scene.delete` |  |
| Scenes | Move / ⌥-copy a scene | drag | `scene.move` |  |
| Scenes | Place a scene on the timeline | menu, ⇧ENTER | `scene.place` |  |
| Timeline | Read regions, markers, loop, cue | looking at the timeline | `get_timeline` |  |
| Timeline | Place a clip | ENTER, double-click a lane, drag from GROOVE | `timeline.place_clip` |  |
| Timeline | Place a scene | ⇧ENTER, lane menu | `timeline.place_scene` |  |
| Timeline | Select a region | click | `timeline.duplicate_region` | tools name the region by id; selecting is implicit |
| Timeline | Move / ⌥-copy a region (also to another track) | drag, ⌥-drag | `timeline.move_region` |  |
| Timeline | Trim, nudge, length, offset | edge drags, ⌥←→, INSPECT | `timeline.trim_region` |  |
| Timeline | Duplicate a region | ⌘D, menu | `timeline.duplicate_region` |  |
| Timeline | Delete a region | ⌫, menu | `timeline.delete_region` |  |
| Timeline | Split a region | menu | `timeline.split_region` |  |
| Timeline | Make a region unique | menu | `timeline.make_unique` |  |
| Timeline | Copy a region | ⌘C | `timeline.copy_region` |  |
| Timeline | Cut a region | ⌘X | `timeline.cut_region` |  |
| Timeline | Paste a region | ⌘V, lane menu | `timeline.paste_region` |  |
| Timeline | Loop brace: toggle, draw, set | loop button, ruler drag, menu | `timeline.loop` |  |
| Timeline | Loop a region | L, menu | `timeline.loop_region` |  |
| Timeline | Add a marker | lane menu | `timeline.add_marker` |  |
| Timeline | Remove a marker | ⌥-click | `timeline.remove_marker` |  |
| Timeline | Set the cue | click the ruler, ← →, HOME | `timeline.cue` |  |
| Timeline | Seek while playing | click the ruler, markers | `timeline.seek` |  |
| Timeline | Back to timeline (all) | ↩ BACK TO TIMELINE | `timeline.back_to_timeline` |  |
| Timeline | Zoom, scroll, overview, follow the playhead | ⌘-wheel / pinch, ⌥-wheel, ⌘= ⌘- ⌘0, FIT, FOLLOW, the overview strip | — | a view of the song, not an edit: the agent reads positions by bar (get_timeline) |
| Timeline | Back to timeline (one track) | TL badge, menu | `track.back_to_timeline` |  |
| Tracks | Select a track | click a header | `select` |  |
| Tracks | Rename | double-click, F2, menu | `track.rename` |  |
| Tracks | Colour | menu, INSPECT | `track.color` |  |
| Tracks | Volume, pan, mute, solo | faders, M / S, ⇧M ⇧S | `set_track` |  |
| Tracks | Editor and lock | menu, INSPECT | `track.editor` |  |
| Tracks | Duplicate | menu, ⌥-drag | `track.duplicate` |  |
| Tracks | Move / ⌥-copy | drag a header | `track.move` |  |
| Tracks | Clear | menu | `track.clear` |  |
| Tracks | Add a track | + TRACK (MIX, GROOVE, TIMELINE) | `track.add` |  |
| Tracks | Add a group | + GROUP (MIX, GROOVE, TIMELINE) | `track.add_group` |  |
| Tracks | Delete a track or group | track menu DELETE TRACK / DELETE GROUP | `track.delete` |  |
| Tracks | Group tracks | track menu PUT IN NEW GROUP (one track at a time) | `track.group` |  |
| Tracks | Ungroup | group menu UNGROUP | `track.ungroup` |  |
| Tracks | Route a track into a group or the master | MIX strip OUT selector | `track.output` |  |
| Tracks | Freeze a track | track menu FREEZE | `track.freeze` |  |
| Tracks | Unfreeze a track | track menu UNFREEZE | `track.unfreeze` |  |
| Tracks | Flatten a frozen track to audio | track menu FLATTEN TO AUDIO | `track.flatten` |  |
| Routing | Send level to a return (A–H) | MIX send knobs (one per return) | `set_track` |  |
| Routing | Add a return | MIX + RETURN | `returns.add` |  |
| Routing | Remove a return | return menu REMOVE RETURN | `returns.remove` |  |
| Routing | List the returns | looking at the MIX view | `returns.list` |  |
| Routing | Automate a strip's volume, pan or send | lane picker VOLUME / PAN / SEND, draw in the lane | `automation.set_points` |  |
| Routing | Automate a return's volume or pan | (agent only: a return has no timeline row yet) | `automation.curve` |  |
| Routing | Send pre / post fader | MIX PRE toggle | `set_track` |  |
| Routing | Return volume, pan, mute, solo | RETURN strip faders, M / S | `set_track` |  |
| Routing | Strip high-pass / low-pass (track, group, return) | MIX strip HP / LP fields | `set_track` |  |
| Routing | Strip stereo width (track, group, return) | MIX strip W field | `set_track` |  |
| Routing | Effect slot dry/wet mix | chain card MIX field | `module.blend` |  |
| Routing | Effect slot stereo / mid / side | chain card ST / M / S, module menu | `module.blend` |  |
| Routing | Read chain and mix latency | LAT on the MIX strip and chain card | `get_session` |  |
| Routing | Select a return or the master chain | click its MIX strip | `select` |  |
| Routing | Add an effect to a return or the master | BROWSER drag onto its chain | `add_module` |  |
| Routing | Move / ⌥-copy an effect to or from a return or the master | drag a card | `module.move` |  |
| Routing | Remove a return or master effect | ×, menu | `remove_module` |  |
| Routing | Clear a return or master chain | CLEAR | `remove_module` | remove_module on each of its effects |
| Routing | Bypass a return or master effect | status dot, BYPASS | `module.bypass` |  |
| Routing | Turn a return or master effect's params | PARAMS, encoders | `set_param` |  |
| Routing | Read sends, returns and the master chain | looking at MIX | `get_session` |  |
| Routing | Read levels: strip, return and master meters | watching the MIX meters | `get_levels` |  |
| Routing | Find where a track goes silent | listening, bypassing modules one by one | `get_levels` | get_levels reports the peak out of every module in the chain and names the one where the sound stops |
| Modules | Check playback headroom, deadlines and expensive tracks | LOAD in the status bar | `playback_performance.check` |  |
| Modules | Estimate load before adding a device | hover over a device in the Browser | `playback_performance.project` |  |
| Modules | Measure the playback budget again | LOAD → RECALIBRATE | `playback_performance.recalibrate` |  |
| Modules | Opt into temporary quality changes for live playback | LOAD → adaptive quality | `playback_performance.quality` |  |
| Modules | Freeze the most expensive eligible track | LOAD → FREEZE | `playback_performance.freeze` |  |
| Modules | See whether every module is really running | the module health strip in the status bar (red when one stopped) | `module_health.check` |  |
| Modules | See whether playback keeps up (XRUNs), and whether one module or the whole studio is behind | the XRUN counter in the status bar, then muting tracks one by one | `module_health.check` | check reads live XRUNs per chain over the last seconds, names the pattern (one chain, buses, everything) and lists the slowest modules by live ms per block against the block budget |
| Modules | Recover stopped modules, one at a time, verified | RECOVER in the module health panel | `module_health.recover` |  |
| Modules | Tell a broken module from silent music | listening while notes play, then reloading | `module_health.listen` | listen compares the notes that reached each instrument with what came out, and can play a silent one in quarantine |
| Modules | List modules | BROWSER | `list_modules` |  |
| Modules | Read the session | looking at the studio | `get_session` |  |
| Modules | Add a module | BROWSER click or drag, Finder | `add_module` |  |
| Modules | Remove a module | ×, menu, INSPECT | `remove_module` |  |
| Modules | Select a module / page | click a card, TAB | `select` |  |
| Modules | Read params | PARAMS, encoders | `describe_module` |  |
| Modules | Read what an instrument can play (range, articulations, performer modes, polyphony) | its pages and its documentation | `describe_module` |  |
| Modules | Read an instrument's latest performance report (inferred, adjusted, infeasible, limited) | REPORT under the module window (or in its UI pane) | `check_performance` |  |
| Modules | Turn a param | encoders, Q W E R, drag | `set_param` |  |
| Modules | Reset a param | double-click, menu | `module.reset_param` |  |
| Modules | Move / ⌥-copy / swap a module | drag a card, menu | `module.move` |  |
| Modules | Duplicate a module | menu | `module.duplicate` |  |
| Modules | Bypass | status dot, BYPASS | `module.bypass` |  |
| Modules | Reload | RELOAD | `module.reload` |  |
| Modules | Copy settings | menu | `module.copy_settings` |  |
| Modules | Paste settings | menu | `module.paste_settings` |  |
| Modules | Sidechain source | INSPECT SIDECHAIN | `module.sidechain` |  |
| Modules | Arm live input | INSPECT ARM | `module.arm_live` |  |
| Modules | Disarm live input | INSPECT OFF | `module.disarm_live` |  |
| Modules | Open a module window | ⧉, menu | `module.open_window` |  |
| Modules | Close a module window | ×, menu | `module.close_window` |  |
| Modules | Move / resize a window | drag the title bar or grip | `module.move_window` |  |
| Modules | Show the interface in the card | UI button | `module.show_in_card` |  |
| Modules | Play with a module's own interface | its surface | `set_param` | a surface's own drawing is the module's; its params are reachable |
| Modules | LOAD a module by address | BROWSER LOAD | `load_module` |  |
| Modules | Write a new module | BENCH › + FLOW | `create_module` |  |
| Modules | Audition a FLOW draft before adding it | BENCH › AUDITION | — | local preview for the musician. Agents can measure the draft with analyse_module |
| Modules | Compare the original and a FLOW draft | BENCH › A/B | `compare_modules` |  |
| Modules | Save a FLOW document | BENCH › SAVE HTML | `get_module_source` | returns installed source to the agent, downloads stay with the musician |
| Modules | Make a separate FLOW fork | BENCH › SOURCE, FORK AS FLOW, FORK | `patch_module` | the musician confirms the fork |
| Modules | Switch one slot to a FLOW fork | BENCH › SWITCH THIS SLOT | `patch_module` | the musician approves the switch after comparison |
| Modules | Read a written module's source and versions | BENCH › SOURCE | `get_module_source` |  |
| Modules | Patch a written module (new version, on every track) | BENCH › SOURCE, edit, APPLY | `patch_module` |  |
| Modules | Test a module (DC, clicks, aliasing, response, stability, CPU…) | BENCH › TEST | `test_module` |  |
| Modules | Profile a module's CPU | BENCH › PROFILE | `profile_module` |  |
| Modules | Analyse a note or a tone through a module | BENCH › ANALYSE | `analyse_module` |  |
| Modules | A/B two versions or modules at matched loudness | BENCH › A/B PREV | `compare_modules` |  |
| Modules | Fork a written module (a new module of its own) | BENCH › SOURCE › FORK | `patch_module` |  |
| Project | New project (an empty song) | FILE › New project, ⌘⌥N, FILE › New from › Empty song | `project.new` |  |
| Project | New project from the demo song | FILE › New from › Demo song, PROJECTS › + NEW | `project.demo` |  |
| Project | New project from the starter groove | FILE › New from › Starter groove, PROJECTS › + NEW | `project.starter` |  |
| Project | Open a song file as a new project | FILE › Import › Song file (.wubl.zip, .wubl.json)…, drop it on the studio, PROJECTS › OPEN FILE | `project.open` |  |
| Project | Save the song file | FILE › Export › Song file (.wubl), ⌘⇧S | `project.save` |  |
| Project | Export WAV | ⌘E, EXPORT, FILE › Export | `project.export_audio` |  |
| Project | Read the project info (title, authors, tags, about, and the song's bpm, key, length, tracks…) | FILE › Project info…, ⌘⇧I, PROJECTS info panel | `project_info.get` |  |
| Project | Edit the title, authors, tags or about | PROJECT INFO fields, PROJECTS info panel | `project_info.set` |  |
| Project | See whether the song is saved into its project | the dot on the FILE button | `project_info.get` |  |
| History | Undo | ⌘Z, ↶ | `history.undo` |  |
| History | Redo | ⌘⇧Z, ↷ | `history.redo` |  |
| History | Browse history | HISTORY | `history.list` |  |
| History | Jump to a step | click a HISTORY row | `history.goto` |  |
| Arrangement | Read tempo points | TEMPO row | `tempo.list` |  |
| Arrangement | Add a tempo point | click the TEMPO row | `tempo.add` |  |
| Arrangement | Move a tempo point | drag it | `tempo.move` |  |
| Arrangement | Type a tempo point's BPM | double-click it | `tempo.set` |  |
| Arrangement | Ramp or jump to a tempo | right-click › RAMP 1/2/4/8 BARS, JUMP | `tempo.ramp` |  |
| Arrangement | Remove a tempo point | ⌥-click, right-click › Remove | `tempo.remove` |  |
| Arrangement | Show a track's automation lane, pick its param | track A chip, right-click a track, lane or region › Show automation, the filterable lane picker (eye, +) | `automation.add_lane` |  |
| Arrangement | Hide one automation lane | lane × button, the picker's eye, right-click a lane › Hide this lane | `automation.hide_lane` |  |
| Arrangement | Show every automated param as its own lane, side by side | picker SHOW ALL (one track), ≡ button, ⌥⇧A, right-click › Show every automated lane | `automation.show_automated` |  |
| Arrangement | Hide every lane on one track | picker HIDE ALL, A chip, right-click › Hide automation | `automation.hide_track` |  |
| Arrangement | Show or hide every track's automation lane | ▸ AUTOMATION button, ✕ button, ⇧A, right-click › Show / Hide all automation | `automation.show_all` |  |
| Arrangement | Read automation | looking at the lanes | `automation.list` |  |
| Arrangement | Add, move, delete automation points | click, drag, ⌫ / ⌥-click | `automation.set_points` |  |
| Arrangement | Clear a lane | delete its points | `automation.clear` |  |
| Arrangement | Set a scene's follow action | scene right-click › FOLLOW | `scene_follow.set` |  |
| Arrangement | Turn a follow action off | scene right-click › THEN OFF | `scene_follow.clear` |  |
| Layout | Centre / bottom / right view | 1–4, pane tabs | `layout` |  |
| Layout | Open, close, maximise panes; focus | rails, —, ⤢, ` | `layout` |  |
| Layout | Use, save, delete a layout | ⇧1–⇧9, LAYOUT menu | `layout` |  |
| Layout | Resize the bottom pane | drag the divider | — | pixel height kept in this browser only; changes nothing an agent needs |
| Agent | Add, edit or delete a connection (provider, key, model, media it may be sent) | AGENT › CONNECTIONS | — | credentials and connections stay the person's to set |
| Agent | Sign in or out with ChatGPT (ChatGPT plan connection, desktop app) | AGENT › CONNECTIONS › Continue with ChatGPT, SIGN OUT | — | it spends the person's ChatGPT plan: only they can authorize it, in their own browser |
| Agent | Switch the connection a conversation uses | connection chip, ⌥1–9, FIND | — | which model and whose key to spend is the person's choice |
| Agent | Encrypt, lock or unlock the keys | AGENT › KEYS, 🔓 menu | — | an agent never handles the passphrase or the keys |
| Agent | Open, rename, pin or delete a saved conversation | AGENT ☰ list | — | the conversation is the agent's own context; the person manages it |
| Agent | Export or import conversations (.json), put them in a song file | AGENT ☰ list IMPORT / EXPORT / ⋯, FILE › Export › Song file with agent conversations | — | conversations are plain text the person may not want to hand on; project save has with_conversations when asked |
| Agent | Connect an outside agent (WebMCP, MCP endpoint) | AGENT › CONNECT AN AGENT | — | opening the studio to another agent is the person's decision |
| Misc | Finder, keyboard help | /, ⌘K, ? | — | ways to find actions; agents get the tool list |
| Misc | Plug in MIDI hardware | a controller | — | hardware; play_notes covers what it plays |
| Projects | List and search saved projects | PROJECTS table, search | `projects.list` |  |
| Projects | Filter projects by tag or bpm; sort them | PROJECTS tag chips, SORT, column headers | `projects.list` |  |
| Projects | Open a recent project | FILE › Recent | `projects.open` |  |
| Projects | Ask the browser to keep the storage | PROJECTS › PERSIST | — | a browser permission for the person to grant |
| Projects | New project | PROJECTS › NEW | `projects.new` |  |
| Projects | Open a saved project | PROJECTS › OPEN | `projects.open` |  |
| Projects | Duplicate a project | PROJECTS › DUPLICATE | `projects.duplicate` |  |
| Projects | Rename a project | PROJECTS info panel TITLE | `projects.rename` |  |
| Projects | Delete a project | PROJECTS › DELETE | `projects.delete` |  |
| Projects | Save a version | FILE › Save version, ⌘S, PROJECTS › SAVE VERSION | `projects.save_version` |  |
| Projects | List versions | PROJECTS versions list | `projects.list_versions` |  |
| Projects | Restore a version | PROJECTS versions › RESTORE | `projects.restore_version` |  |
| Projects | Share a project | SHARE, FILE › Export › Copy song to clipboard | — | copies to the person's clipboard; project.save returns the same text |
| Export | Export stems | EXPORT dialog › stems | `export_stems` |  |
| Discovery | Search modules and presets | browser search | `presets.search` |  |
| Discovery | Preview a module or preset | browser ▶ | `preview` |  |
| Discovery | List presets | preset list | `presets.list` |  |
| Discovery | Apply a preset | preset ◀ ▶, click a preset | `presets.apply` |  |
| Discovery | Save a preset | preset SAVE | `presets.save` |  |
| Discovery | Delete a preset | preset DELETE | `presets.delete` |  |
| MIDI | MIDI learn a control | MIDI LEARN, move a controller | `midi_map.map` |  |
| MIDI | List MIDI mappings | MIDI LEARN panel | `midi_map.list` |  |
| MIDI | Clear a MIDI mapping | MIDI LEARN › clear | `midi_map.clear` |  |
| Notes | Quantise with options | QUANTISE popover | `clip.quantise` |  |
| History | Undo an agent turn | agent UNDO THIS TURN | `history.goto` |  |
| Audio | Import a sample | drop a file, FILE › Import sample | `sample.import` | bytes as base64 WAV/FLAC/MP3, or a URL |
| Audio | List samples | BROWSER › SAMPLES | `sample.list` |  |
| Audio | Delete a sample | SAMPLES › right-click › Delete | `sample.delete` | refused while a clip uses it |
| Audio | Put a sample in a slot | drag a sample onto a cell | `clip.audio` |  |
| Audio | Trim / gain / reverse | WAVE edges, GAIN chip | `clip.audio` |  |
| Audio | Slice to steps | WAVE › SLICE → STEPS | `sample.slice` | transients or a grid |
| Audio | Warp / stretch | WAVE or INSPECT › WARP | `sample.stretch` |  |
| Samples | Search samples by words, filters and similarity | SAMPLES pane › search, chips, Find similar | `sample.search` |  |
| Samples | See what a sample measured (pitch, category, transients, brightness, noise floor, key, tempo) | SAMPLES › select a sample | `sample.info` |  |
| Samples | Tag a sample, set its licence, attribution, source, category | SAMPLES › ABOUT › SAVE | `sample.describe` |  |
| Samples | Edited copy: trim silence, zero-cross, fades, normalise, pitch keeping length, reverse | SAMPLES › EDIT › MAKE COPY | `sample.edit` |  |
| Samples | Trim a clip off silence onto zero crossings | SAMPLES › EDIT (copy), WAVE trim handles | `sample.tidy` |  |
| Samples | Multisample: key ranges, velocity layers, round robin | SAMPLES › KEYMAP › PITCHED / KIT / SINGLE, drag a sample onto a key, RR | `sample.map` |  |
| Samples | Granular playback | sampler PARAMS › MODE GRAIN, GRAIN and CLOUD pages | `set_params` |  |
| Agents | See who the agent may hand work to, and what each can do | AGENT › ⑂ TEAM popover | `delegate.team` |  |
| Agents | Hand parts of a job to sub-agents that work at once | ask the agent; watch the DELEGATED block (STOP per row, STOP ALL) | `delegate.run` |  |
| Agents | Put a connection on the TEAM, set AT ONCE and what sub-agents may change | AGENT › ⑂ TEAM popover | — | the musician decides who the agent may spend their keys and plan usage on |
| Agents | Offer a connection's model as a sound provider | AGENT › CONNECTIONS › edit › USE IT AS SOUND | — | the musician decides which keys may be spent on sound |
| Sound | See which generators can make sounds, and how (native, prompt-only, none) | SAMPLES › GENERATE › PROVIDERS | `sound.providers` |  |
| Sound | Estimate a sound commission (feasibility, cost, time) | SAMPLES › GENERATE (estimate under the form) | `sound.estimate` |  |
| Sound | Commission sounds from a brief | SAMPLES › GENERATE › GENERATE | `sound.commission` |  |
| Sound | Follow a commission and its candidates | SAMPLES › COMMISSIONS | `sound.status` |  |
| Sound | List commissions and their lineage | SAMPLES › COMMISSIONS | `sound.list` |  |
| Sound | Audition a candidate | SAMPLES › COMMISSIONS › ▶ | `sound.preview` |  |
| Sound | See a candidate's measurements | SAMPLES › COMMISSIONS › select a candidate | `sound.analyse` |  |
| Sound | Check a candidate against its brief | SAMPLES › COMMISSIONS › candidate checks | `sound.validate` |  |
| Sound | Compare candidates alone or in the song | SAMPLES › COMMISSIONS › COMPARE IN SONG | `sound.compare` |  |
| Sound | Refine a candidate | SAMPLES › COMMISSIONS › REFINE | `sound.refine` |  |
| Sound | Correct a candidate (retune, trim, fade) as a copy | SAMPLES › COMMISSIONS › FIX | `sound.correct` |  |
| Sound | Adopt candidates into the library | SAMPLES › COMMISSIONS › ADOPT | `sound.adopt` |  |
| Sound | Map sounds to a sampler, or layer them with a track | SAMPLES › COMMISSIONS › MAP / LAYER | `sound.map` |  |
| Sound | Cancel a commission | SAMPLES › COMMISSIONS › CANCEL | `sound.cancel` |  |
| Sound | Reject candidates | SAMPLES › COMMISSIONS › REJECT | `sound.reject` |  |
| Sound | Approve a paid commission (musician only) | the APPROVE card in the agent chat, or SAMPLES › COMMISSIONS › APPROVE (or tick Auto approve sample commissions) | — | spending money is the musician's decision: an agent cannot approve its own paid request |
| Objectives | Start a production objective (goal, preserve, evaluate, iterations) | BRIEF › OBJECTIVES › START | `objective.start` |  |
| Objectives | Measure an attempt against the baseline | BRIEF › OBJECTIVES › ITERATE | `objective.iterate` |  |
| Objectives | See progress | BRIEF › OBJECTIVES table | `objective.status` |  |
| Objectives | Keep one attempt (or the baseline) with a reason | BRIEF › OBJECTIVES › KEEP n | `objective.finish` |  |
| Objectives | Abandon an objective | BRIEF › OBJECTIVES › ABANDON | `objective.abandon` |  |
| Objectives | List objectives | BRIEF › OBJECTIVES | `objective.list` |  |
| Objectives | See which criteria can be measured (ids, aliases, units, directions) | BRIEF › OBJECTIVES › METRICS | `objective.metrics` |  |
| Audio | Bounce to audio | right-click › Bounce to audio | `track.bounce` |  |
| Audio | Arm / record a take | ARM, ● and launch | `record.arm` | the agent arms; the browser asks the person for the mic |
| Audio | Record a take: start now or with the song, count-in, fixed length | RECORD (5) › REC | `record.start` |  |
| Audio | Discard a take | RECORD › DISCARD | `clip.delete` | the sample stays in SAMPLES |
| Timeline | Set time signatures and beat grouping | METER in the timeline header | `meter` |  |
| Timeline | Create a clip independent of Groove | lane menu → New timeline clip here | `write_clip` |  |
| Listening | Hear a window of live playback or a single strip | listen during playback, solo a strip to hear it by itself | `listen_live` |  |
| Listening | Render a stretch and measure it (loudness, peak, balance, masking) | EARS › RENDER | `render_preview` |  |
| Proposals | See the agent's proposals and how each was decided | AGENT › PROPOSALS list | `proposals` |  |
| Proposals | Accept / reject one proposal, or all | AGENT › PROPOSALS ✓ ✕, ACCEPT ALL, REJECT ALL | — | the musician's decision on the agent's own changes; the agent sees the outcome through proposals and the next turn |
| Proposals | Take back the last accept or reject | AGENT › PROPOSALS UNDO | — | the musician's decision; the agent sees the outcome through proposals |
| Proposals | A/B a proposal (hear the project without it) | AGENT › PROPOSALS A/B | — | an audition for the musician; the agent compares with render_preview and variant |
| Listening | Look closer: spectrum, masking, groove, dynamics, one stem, a reference sample | EARS pane | `analyse_audio` |  |
| Listening | Compare versions at matched loudness | listening to both, A/B | `compare_audio` |  |
| Listening | Read what happens musically (key, chords, ranges, repetition) | reading the clips | `analyse_music` |  |
| Composing | Write a clip from a drum grid, chords, a progression or a melody | step and roll editors | `write_pattern` |  |
| Composing | Edit selected notes (velocity, timing, scale, strum, thin, variation…) | select notes in ROLL and drag / nudge | `transform_notes` |  |
| Composing | Write articulations and other note FX per note, compactly | TRACKER FX column, one note at a time | `write_pattern` |  |
| Composing | Check a part against the instrument's player before listening | play it and read the REPORT under the module window | `check_performance` |  |
| Composing | Many edits as one undo step | a run of edits | `batch_edit` |  |
| Composing | Program notes, placement and automation in one edit | clip, timeline and automation editors | `composition_script` |  |
| Composing | Set several params of a module | encoders | `set_params` |  |
| Arrangement | Draw a shaped automation move or an LFO | draw points | `automation.curve` |  |
| Arrangement | Name sections of the song | timeline markers | `sections.set` |  |
| Arrangement | Insert or remove bars across every track | timeline edits per track | `sections.insert_bars` |  |
| Arrangement | Remove bars across every track | timeline edits per track | `sections.remove_bars` |  |
| Arrangement | Duplicate a section | copy and paste its regions | `sections.duplicate` |  |
| Context | Write the brief | BRIEF › add a note | `brief.set` |  |
| Context | Read the brief, roles, notes, sections and locks | BRIEF pane | `brief.get` |  |
| Context | Give a track a role | naming tracks | `brief.role` |  |
| Context | Note a decision and its reason | BRIEF › add a note | `brief.note` |  |
| Context | Name a motif to keep | remembering it | `brief.motif` |  |
| Context | Lock a track, clip, module or param from agents | BRIEF › LOCKED FROM AGENTS | — | locks are the musician's; an agent reads them (brief get) and can't change them |
| Context | Suggest a musical preference to keep across projects | AGENT › MUSICAL MEMORY, or save from a chat card | `suggest_musical_memory` |  |
| Settings | See the settings and their values | SETTINGS (⚙, ⌘,) | `settings.list` |  |
| Settings | Read one setting | SETTINGS, the control in context | `settings.get` |  |
| Settings | Change a working default (count-in, metronome, horizon, keyboard octave and velocity) | SETTINGS, the control in context | `settings.set` |  |
| Settings | Change the agent's own limits, connections, keys or the sound policy | SETTINGS › Agent, Connect, Sound | — | the musician's permission to give: agents may read the agent's limits, and do not see the sound policy |
| Settings | Put back a change an agent made to a setting | SETTINGS › REVERT | — | the musician's check on the agent |
| Settings | Export or import settings | SETTINGS › EXPORT / IMPORT | — | a file on the musician's machine |
| Settings | Reset pane sizes, forget saved layouts | SETTINGS › Layout | — | the musician's screen |
| Context | Pick what the agent may do (suggest, assist, collaborate, autopilot) | AGENT › mode | — | the musician's permission to give |
| Variants | Save a variant | PROJECTS › SAVE VERSION | `variant.save` |  |
| Variants | Restore a variant | BRIEF › VARIANTS › RESTORE | `variant.restore` |  |
| Variants | Take one part from a variant | copy and paste from another project | `variant.adopt` |  |
| Variants | See what a variant changes | BRIEF › VARIANTS | `variant.diff` |  |
