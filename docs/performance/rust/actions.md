# All 303 action registry rows

[Run the comparison](../../../tests/parity/actions/README.md) · [Download both checkpoint traces and four additional refusal cases per host](runs/actions.json.gz).

For the [reference](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and [Rust build](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479), all 540 browser checkpoints and all 539 macOS checkpoints matched within their respective platform. Each run also compared its own 67 tool definitions. The WebMCP and desktop MCP catalogues have distinct digests. Both match their own repeat-reference controls.

The step numbers in this table index the browser trace starting at one. Desktop omits step one, the browser audio resume gesture on row 15. Subtract one from every other step number for desktop. Steps 52 and 53 address the respective WebMCP and desktop MCP settings. All other step labels, routes and row numbers coincide. The browser exercised 301 of 303 rows and desktop exercised 300. Rows 184 and 191 require a real ChatGPT sign-in or a physical MIDI attachment.

Musician means a gesture in the interface. Store means a direct call to the musician’s edit API. Denials test permissions. A row is exercised when at least one example is accepted. A single example can cover multiple rows. Other gestures or options on a row may remain untested.

| Row | Area | Action | Tool | Musician | Store | Tool call | Denial |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | Transport | Play / stop | transport.play | — | — | 265 | — |
| 2 | Transport | Stop | transport.stop | 264 | — | 267 | — |
| 3 | Transport | Stop all clips | transport.stop_clips | — | — | 262 | — |
| 4 | Transport | Bring the song in under a groove-only run | transport.play_song | — | — | 255 | — |
| 5 | Transport | Stop one track | track.stop | — | — | 258 | — |
| 6 | Transport | Set tempo | transport.tempo | — | — | 16, 527 | — |
| 7 | Transport | Tap tempo | transport.tempo | 184 | — | — | — |
| 8 | Transport | Record on / off | set_studio | — | — | 182, 183 | — |
| 9 | Transport | Metronome | set_studio | — | — | 182, 183 | — |
| 10 | Transport | Swing | set_studio | — | — | 181 | — |
| 11 | Transport | Launch quantise | set_studio | — | — | 181 | — |
| 12 | Transport | Master volume | set_studio | — | — | 181 | — |
| 13 | Transport | Keyboard octave / velocity | set_studio | — | — | 181 | — |
| 14 | Transport | Audio horizon lock | set_studio | — | — | 181 | — |
| 15 | Transport | Start audio | Person only | 1 | — | — | — |
| 16 | Clips | Select a clip slot | select | — | — | 85, 86, 114, 129 | — |
| 17 | Clips | Launch / stop a clip | clip.launch | — | — | 259 | — |
| 18 | Clips | Launch a clip (transport form) | transport.launch_clip | — | — | 254 | — |
| 19 | Clips | New clip | clip.create | — | — | 115, 452 | 116 |
| 20 | Clips | Delete a clip | clip.delete | — | — | 140, 445 | — |
| 21 | Clips | Duplicate a clip | clip.duplicate | — | — | 128 | — |
| 22 | Clips | Rename a clip | clip.rename | — | — | 121 | 82 |
| 23 | Clips | Clip length | clip.length | — | — | 122 | — |
| 24 | Clips | Copy / cut / paste a clip | clip.copy | 130 | — | 133 | — |
| 25 | Clips | Cut a clip | clip.cut | 131 | — | 135 | — |
| 26 | Clips | Paste a clip | clip.paste | 132 | — | 134, 137 | — |
| 27 | Clips | Move / ⌥-copy a clip | clip.move | — | — | 138 | — |
| 28 | Clips | Stop a track's clip | clip.stop | — | — | 260 | — |
| 29 | Notes | Add, delete, move, lengthen notes | write_clip | — | — | 117, 119 | — |
| 30 | Notes | Read notes | read_clip | — | — | 118, 120, 127, 136, 139, 172, 457, 459, 460, 465 | 152 |
| 31 | Notes | Velocity | write_clip | — | — | 119 | — |
| 32 | Notes | Note FX and param locks | write_clip | — | — | 119 | — |
| 33 | Notes | Transpose | clip.transpose | — | — | 123, 156 | — |
| 34 | Notes | Quantise | clip.quantise | — | — | 125 | — |
| 35 | Notes | Legato | clip.legato | — | — | 126 | — |
| 36 | Notes | Torus pattern edits | write_torus | — | — | 453, 455 | 454 |
| 37 | Notes | Play notes live / record them | play_notes | — | — | 299 | — |
| 38 | Scenes | Launch a scene | scene.launch | — | — | 257 | — |
| 39 | Scenes | Launch a scene (transport form) | transport.launch_scene | — | — | 261 | — |
| 40 | Scenes | Rename a scene | scene.rename | — | — | 141 | — |
| 41 | Scenes | Duplicate a scene | scene.duplicate | — | — | 142 | — |
| 42 | Scenes | Insert a scene | scene.insert | — | — | 143 | — |
| 43 | Scenes | Delete a scene | scene.delete | — | — | 145 | — |
| 44 | Scenes | Move / ⌥-copy a scene | scene.move | — | — | 144 | — |
| 45 | Scenes | Place a scene on the timeline | scene.place | — | — | 149 | — |
| 46 | Timeline | Read regions, markers, loop, cue | get_timeline | — | — | 147, 169 | — |
| 47 | Timeline | Place a clip | timeline.place_clip | — | — | 151, 515 | — |
| 48 | Timeline | Place a scene | timeline.place_scene | — | — | 150, 418 | — |
| 49 | Timeline | Select a region | timeline.duplicate_region | 187 | — | — | — |
| 50 | Timeline | Move / ⌥-copy a region (also to another track) | timeline.move_region | — | — | 158 | — |
| 51 | Timeline | Trim, nudge, length, offset | timeline.trim_region | — | — | 157 | — |
| 52 | Timeline | Duplicate a region | timeline.duplicate_region | — | — | 159 | — |
| 53 | Timeline | Delete a region | timeline.delete_region | — | — | 164 | — |
| 54 | Timeline | Split a region | timeline.split_region | — | — | 154 | 153 |
| 55 | Timeline | Make a region unique | timeline.make_unique | — | — | 155 | — |
| 56 | Timeline | Copy a region | timeline.copy_region | 188 | — | 160 | — |
| 57 | Timeline | Cut a region | timeline.cut_region | — | — | 162 | — |
| 58 | Timeline | Paste a region | timeline.paste_region | — | — | 161, 163 | — |
| 59 | Timeline | Loop brace: toggle, draw, set | timeline.loop | — | — | 166 | — |
| 60 | Timeline | Loop a region | timeline.loop_region | — | — | 165 | — |
| 61 | Timeline | Add a marker | timeline.add_marker | — | — | 167 | 63 |
| 62 | Timeline | Remove a marker | timeline.remove_marker | — | — | 170 | — |
| 63 | Timeline | Set the cue | timeline.cue | — | — | 168 | — |
| 64 | Timeline | Seek while playing | timeline.seek | — | — | 266 | — |
| 65 | Timeline | Back to timeline (all) | timeline.back_to_timeline | — | — | 263 | — |
| 66 | Timeline | Zoom, scroll, overview, follow the playhead | Person only | 189, 190, 191, 192 | — | — | — |
| 67 | Timeline | Back to timeline (one track) | track.back_to_timeline | — | — | 256 | — |
| 68 | Tracks | Select a track | select | — | — | 7 | — |
| 69 | Tracks | Rename | track.rename | — | — | 12, 25, 26, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 345, 356 | 5, 10, 13, 19, 46, 75 |
| 70 | Tracks | Colour | track.color | — | — | 250 | — |
| 71 | Tracks | Volume, pan, mute, solo | set_track | — | — | 197, 198, 344, 388, 390, 412, 421 | — |
| 72 | Tracks | Editor and lock | track.editor | — | — | 246 | — |
| 73 | Tracks | Duplicate | track.duplicate | — | — | 247 | — |
| 74 | Tracks | Move / ⌥-copy | track.move | — | — | 249 | — |
| 75 | Tracks | Clear | track.clear | — | — | 244 | — |
| 76 | Tracks | Add a track | track.add | — | — | 236 | — |
| 77 | Tracks | Add a group | track.add_group | — | — | 229 | — |
| 78 | Tracks | Delete a track or group | track.delete | — | — | 233, 245, 248 | — |
| 79 | Tracks | Group tracks | track.group | — | — | 234 | — |
| 80 | Tracks | Ungroup | track.ungroup | — | — | 235 | — |
| 81 | Tracks | Route a track into a group or the master | track.output | — | — | 230, 232 | 231 |
| 82 | Tracks | Freeze a track | track.freeze | — | — | 522 | 520 |
| 83 | Tracks | Unfreeze a track | track.unfreeze | — | — | 521 | — |
| 84 | Tracks | Flatten a frozen track to audio | track.flatten | — | — | 523 | — |
| 85 | Routing | Send level to a return (A–H) | set_track | — | — | 200 | — |
| 86 | Routing | Add a return | returns.add | — | — | 199 | — |
| 87 | Routing | Remove a return | returns.remove | — | — | 226 | — |
| 88 | Routing | List the returns | returns.list | — | — | 225, 227 | — |
| 89 | Routing | Automate a strip's volume, pan or send | automation.set_points | — | — | 204 | — |
| 90 | Routing | Automate a return's volume or pan | automation.curve | — | — | 205 | — |
| 91 | Routing | Send pre / post fader | set_track | — | — | 200 | — |
| 92 | Routing | Return volume, pan, mute, solo | set_track | — | — | 201, 203 | — |
| 93 | Routing | Strip high-pass / low-pass (track, group, return) | set_track | — | — | 197 | — |
| 94 | Routing | Strip stereo width (track, group, return) | set_track | — | — | 197 | — |
| 95 | Routing | Effect slot dry/wet mix | module.blend | — | — | 220 | — |
| 96 | Routing | Effect slot stereo / mid / side | module.blend | — | — | 220 | — |
| 97 | Routing | Read chain and mix latency | get_session | — | — | 396 | — |
| 98 | Routing | Select a return or the master chain | select | — | — | 212 | — |
| 99 | Routing | Add an effect to a return or the master | add_module | — | — | 211 | — |
| 100 | Routing | Move / ⌥-copy an effect to or from a return or the master | module.move | — | — | 222 | — |
| 101 | Routing | Remove a return or master effect | remove_module | — | — | 223 | — |
| 102 | Routing | Clear a return or master chain | remove_module | — | — | 223 | — |
| 103 | Routing | Bypass a return or master effect | module.bypass | — | — | 221 | — |
| 104 | Routing | Turn a return or master effect's params | set_param | — | — | 214 | — |
| 105 | Routing | Read sends, returns and the master chain | get_session | — | — | 202 | — |
| 106 | Routing | Read levels: strip, return and master meters | get_levels | — | — | 387 | — |
| 107 | Routing | Find where a track goes silent | get_levels | — | — | 389 | — |
| 108 | Modules | Check playback headroom, deadlines and expensive tracks | playback_performance.check | — | — | 382 | — |
| 109 | Modules | Estimate load before adding a device | playback_performance.project | — | — | 383 | 384 |
| 110 | Modules | Measure the playback budget again | playback_performance.recalibrate | — | — | 381 | — |
| 111 | Modules | Opt into temporary quality changes for live playback | playback_performance.quality | — | — | 379, 380 | — |
| 112 | Modules | Freeze the most expensive eligible track | playback_performance.freeze | — | — | 519 | — |
| 113 | Modules | See whether every module is really running | module_health.check | — | — | 385 | — |
| 114 | Modules | See whether playback keeps up (XRUNs), and whether one module or the whole studio is behind | module_health.check | — | — | 385 | — |
| 115 | Modules | Recover stopped modules, one at a time, verified | module_health.recover | — | — | 400, 401 | — |
| 116 | Modules | Tell a broken module from silent music | module_health.listen | — | — | 386 | — |
| 117 | Modules | List modules | list_modules | — | — | 237 | — |
| 118 | Modules | Read the session | get_session | — | — | 202 | — |
| 119 | Modules | Add a module | add_module | — | — | 238, 391, 395, 534 | — |
| 120 | Modules | Remove a module | remove_module | — | — | 243, 398, 399, 538 | — |
| 121 | Modules | Select a module / page | select | — | — | 239 | — |
| 122 | Modules | Read params | describe_module | — | — | 72, 213, 217, 219, 303, 311, 314 | — |
| 123 | Modules | Read what an instrument can play (range, articulations, performer modes, polyphony) | describe_module | — | — | 463 | — |
| 124 | Modules | Read an instrument's latest performance report (inferred, adjusted, infeasible, limited) | check_performance | — | — | 468 | — |
| 125 | Modules | Turn a param | set_param | — | — | 98, 469 | — |
| 126 | Modules | Reset a param | module.reset_param | — | — | 216 | — |
| 127 | Modules | Move / ⌥-copy / swap a module | module.move | — | — | 242 | — |
| 128 | Modules | Duplicate a module | module.duplicate | — | — | 240 | — |
| 129 | Modules | Bypass | module.bypass | — | — | 241 | — |
| 130 | Modules | Reload | module.reload | — | — | 397 | — |
| 131 | Modules | Copy settings | module.copy_settings | — | — | 215 | — |
| 132 | Modules | Paste settings | module.paste_settings | — | — | 218 | — |
| 133 | Modules | Sidechain source | module.sidechain | — | — | 392, 394 | 393 |
| 134 | Modules | Arm live input | module.arm_live | — | — | 524 | — |
| 135 | Modules | Disarm live input | module.disarm_live | — | — | 525, 533 | — |
| 136 | Modules | Open a module window | module.open_window | — | — | 471, 474, 535 | — |
| 137 | Modules | Close a module window | module.close_window | — | — | 473, 537 | — |
| 138 | Modules | Move / resize a window | module.move_window | — | — | 472 | — |
| 139 | Modules | Show the interface in the card | module.show_in_card | — | — | 475 | — |
| 140 | Modules | Play with a module's own interface | set_param | 536 | — | — | — |
| 141 | Modules | LOAD a module by address | load_module | — | — | 539 | — |
| 142 | Modules | Write a new module | create_module | — | — | 462 | — |
| 143 | Modules | Read a written module's source and versions | get_module_source | — | — | 476, 479, 480, 483 | — |
| 144 | Modules | Patch a written module (new version, on every track) | patch_module | — | — | 478 | 477, 481 |
| 145 | Modules | Test a module (DC, clicks, aliasing, response, stability, CPU…) | test_module | — | — | 402 | — |
| 146 | Modules | Profile a module's CPU | profile_module | — | — | 403 | — |
| 147 | Modules | Analyse a note or a tone through a module | analyse_module | — | — | 404 | — |
| 148 | Modules | A/B two versions or modules at matched loudness | compare_modules | — | — | 406 | 405 |
| 149 | Modules | Fork a written module (a new module of its own) | patch_module | — | — | 482 | — |
| 150 | Project | New project (an empty song) | project.new | — | — | 373 | — |
| 151 | Project | New project from the demo song | project.demo | — | — | 376 | — |
| 152 | Project | New project from the starter groove | project.starter | — | — | 377, 428, 513 | — |
| 153 | Project | Open a song file as a new project | project.open | — | — | 374 | 372 |
| 154 | Project | Save the song file | project.save | — | — | 371, 375 | — |
| 155 | Project | Export WAV | project.export_audio | — | — | 407 | — |
| 156 | Project | Read the project info (title, authors, tags, about, and the song's bpm, key, length, tracks…) | project_info.get | — | — | 353 | — |
| 157 | Project | Edit the title, authors, tags or about | project_info.set | — | — | 350 | 69, 71, 351, 352 |
| 158 | Project | See whether the song is saved into its project | project_info.get | 354 | — | — | — |
| 159 | History | Undo | history.undo | 251 | — | 109, 415, 532 | 76 |
| 160 | History | Redo | history.redo | 252 | — | 110 | — |
| 161 | History | Browse history | history.list | — | — | 108 | — |
| 162 | History | Jump to a step | history.goto | — | — | 111, 112 | — |
| 163 | Arrangement | Read tempo points | tempo.list | — | — | 179 | — |
| 164 | Arrangement | Add a tempo point | tempo.add | — | — | 175 | 104 |
| 165 | Arrangement | Move a tempo point | tempo.move | — | — | 176 | — |
| 166 | Arrangement | Type a tempo point's BPM | tempo.set | — | — | 177 | — |
| 167 | Arrangement | Ramp or jump to a tempo | tempo.ramp | — | — | 178 | — |
| 168 | Arrangement | Remove a tempo point | tempo.remove | — | — | 180 | — |
| 169 | Arrangement | Show a track's automation lane, pick its param | automation.add_lane | — | — | 207 | — |
| 170 | Arrangement | Hide one automation lane | automation.hide_lane | — | — | 208 | — |
| 171 | Arrangement | Show every automated param as its own lane, side by side | automation.show_automated | — | — | 209 | — |
| 172 | Arrangement | Hide every lane on one track | automation.hide_track | — | — | 210, 301 | — |
| 173 | Arrangement | Show or hide every track's automation lane | automation.show_all | — | — | 300 | — |
| 174 | Arrangement | Read automation | automation.list | — | — | 206, 228 | — |
| 175 | Arrangement | Add, move, delete automation points | automation.set_points | — | — | 99 | — |
| 176 | Arrangement | Clear a lane | automation.clear | — | — | 100 | — |
| 177 | Arrangement | Set a scene's follow action | scene_follow.set | — | — | 146 | — |
| 178 | Arrangement | Turn a follow action off | scene_follow.clear | — | — | 148 | — |
| 179 | Layout | Centre / bottom / right view | layout | 61, 113 | — | 186, 378, 429, 509, 512, 514 | — |
| 180 | Layout | Open, close, maximise panes; focus | layout | — | — | 186, 378, 429, 514 | — |
| 181 | Layout | Use, save, delete a layout | layout | — | — | 185, 195, 196 | — |
| 182 | Layout | Resize the bottom pane | Person only | 193 | — | — | — |
| 183 | Agent | Add, edit or delete a connection (provider, key, model, media it may be sent) | Person only | 268, 269, 284 | — | — | — |
| 184 | Agent | Sign in or out with ChatGPT (ChatGPT plan connection, desktop app) | Person only | — | — | — | — |
| 185 | Agent | Switch the connection a conversation uses | Person only | 270 | — | — | — |
| 186 | Agent | Encrypt, lock or unlock the keys | Person only | 268, 285 | — | — | — |
| 187 | Agent | Open, rename, pin or delete a saved conversation | Person only | 281, 283 | — | — | — |
| 188 | Agent | Export or import conversations (.json), put them in a song file | Person only | 280, 282 | — | — | — |
| 189 | Agent | Connect an outside agent (WebMCP, MCP endpoint) | Person only | 2, 540 | — | — | — |
| 190 | Misc | Finder, keyboard help | Person only | 61, 113, 253 | — | — | — |
| 191 | Misc | Plug in MIDI hardware | Person only | — | — | — | — |
| 192 | Projects | List and search saved projects | projects.list | — | — | 361, 370 | — |
| 193 | Projects | Filter projects by tag or bpm; sort them | projects.list | — | — | 364, 365 | — |
| 194 | Projects | Open a recent project | projects.open | 368 | — | — | — |
| 195 | Projects | Ask the browser to keep the storage | Person only | 287, 288 | — | — | — |
| 196 | Projects | New project | projects.new | — | — | 366 | — |
| 197 | Projects | Open a saved project | projects.open | — | — | 367 | — |
| 198 | Projects | Duplicate a project | projects.duplicate | — | — | 362 | — |
| 199 | Projects | Rename a project | projects.rename | — | — | 363 | — |
| 200 | Projects | Delete a project | projects.delete | — | — | 369 | — |
| 201 | Projects | Save a version | projects.save_version | — | — | 355, 357 | — |
| 202 | Projects | List versions | projects.list_versions | — | — | 358 | — |
| 203 | Projects | Restore a version | projects.restore_version | — | — | 360 | 359 |
| 204 | Projects | Share a project | Person only | 286 | — | — | — |
| 205 | Export | Export stems | export_stems | — | — | 408 | — |
| 206 | Discovery | Search modules and presets | presets.search | — | — | 309 | — |
| 207 | Discovery | Preview a module or preset | preview | — | — | 312 | — |
| 208 | Discovery | List presets | presets.list | — | — | 302, 308, 316 | — |
| 209 | Discovery | Apply a preset | presets.apply | — | — | 310, 313 | 317 |
| 210 | Discovery | Save a preset | presets.save | — | — | 307 | 306 |
| 211 | Discovery | Delete a preset | presets.delete | — | — | 315 | — |
| 212 | MIDI | MIDI learn a control | midi_map.map | — | — | 319, 320, 325 | 322, 323 |
| 213 | MIDI | List MIDI mappings | midi_map.list | — | — | 318, 321, 324, 327, 329 | — |
| 214 | MIDI | Clear a MIDI mapping | midi_map.clear | — | — | 326, 328 | — |
| 215 | Notes | Quantise with options | clip.quantise | — | — | 124 | — |
| 216 | History | Undo an agent turn | history.goto | 279 | — | — | — |
| 217 | Audio | Import a sample | sample.import | — | — | 430 | — |
| 218 | Audio | List samples | sample.list | — | — | 434, 451 | — |
| 219 | Audio | Delete a sample | sample.delete | — | — | 450 | 432, 447 |
| 220 | Audio | Put a sample in a slot | clip.audio | — | — | 442 | — |
| 221 | Audio | Trim / gain / reverse | clip.audio | — | — | 440 | 441 |
| 222 | Audio | Slice to steps | sample.slice | — | — | 443 | — |
| 223 | Audio | Warp / stretch | sample.stretch | — | — | 444 | — |
| 224 | Samples | Search samples by words, filters and similarity | sample.search | — | — | 435, 438 | — |
| 225 | Samples | See what a sample measured (pitch, category, transients, brightness, noise floor, key, tempo) | sample.info | — | — | 431, 437, 529, 531 | — |
| 226 | Samples | Tag a sample, set its licence, attribution, source, category | sample.describe | — | — | 433 | — |
| 227 | Samples | Edited copy: trim silence, zero-cross, fades, normalise, pitch keeping length, reverse | sample.edit | — | — | 436 | — |
| 228 | Samples | Trim a clip off silence onto zero crossings | sample.tidy | — | — | 439 | — |
| 229 | Samples | Multisample: key ranges, velocity layers, round robin | sample.map | — | — | 446, 449 | — |
| 230 | Samples | Granular playback | set_params | — | — | 448 | — |
| 231 | Agents | See who the agent may hand work to, and what each can do | delegate.team | — | — | 273, 277 | — |
| 232 | Agents | Hand parts of a job to sub-agents that work at once | delegate.run | — | — | 278 | 271, 274, 275 |
| 233 | Agents | Put a connection on the TEAM, set AT ONCE and what sub-agents may change | Person only | 272 | — | — | 276 |
| 234 | Agents | Offer a connection's model as a sound provider | Person only | 269 | — | — | — |
| 235 | Sound | See which generators can make sounds, and how (native, prompt-only, none) | sound.providers | — | — | 484 | — |
| 236 | Sound | Estimate a sound commission (feasibility, cost, time) | sound.estimate | — | — | 485 | — |
| 237 | Sound | Commission sounds from a brief | sound.commission | — | — | 487, 489, 503, 506 | — |
| 238 | Sound | Follow a commission and its candidates | sound.status | — | — | 488, 499, 505, 508, 511 | — |
| 239 | Sound | List commissions and their lineage | sound.list | — | — | 486, 500 | — |
| 240 | Sound | Audition a candidate | sound.preview | — | — | 493 | — |
| 241 | Sound | See a candidate's measurements | sound.analyse | — | — | 491 | — |
| 242 | Sound | Check a candidate against its brief | sound.validate | — | — | 492 | — |
| 243 | Sound | Compare candidates alone or in the song | sound.compare | — | — | 494 | — |
| 244 | Sound | Refine a candidate | sound.refine | — | — | 498 | — |
| 245 | Sound | Correct a candidate (retune, trim, fade) as a copy | sound.correct | — | — | 497 | — |
| 246 | Sound | Adopt candidates into the library | sound.adopt | — | — | 501 | 496 |
| 247 | Sound | Map sounds to a sampler, or layer them with a track | sound.map | — | — | 502 | — |
| 248 | Sound | Cancel a commission | sound.cancel | — | — | 504 | 490 |
| 249 | Sound | Reject candidates | sound.reject | — | — | 495 | — |
| 250 | Sound | Approve a paid commission (musician only) | Person only | 289, 510 | — | — | 507 |
| 251 | Objectives | Start a production objective (goal, preserve, evaluate, iterations) | objective.start | — | — | 419, 425 | 420 |
| 252 | Objectives | Measure an attempt against the baseline | objective.iterate | — | — | 422 | — |
| 253 | Objectives | See progress | objective.status | — | — | 423 | — |
| 254 | Objectives | Keep one attempt (or the baseline) with a reason | objective.finish | — | — | 424 | — |
| 255 | Objectives | Abandon an objective | objective.abandon | — | — | 426 | — |
| 256 | Objectives | List objectives | objective.list | — | — | 417, 427 | — |
| 257 | Objectives | See which criteria can be measured (ids, aliases, units, directions) | objective.metrics | — | — | 416 | — |
| 258 | Audio | Bounce to audio | track.bounce | — | — | 517 | 518 |
| 259 | Audio | Arm / record a take | record.arm | — | — | 526 | — |
| 260 | Audio | Record a take: start now or with the song, count-in, fixed length | record.start | — | — | 528 | — |
| 261 | Audio | Discard a take | clip.delete | — | — | 530 | — |
| 262 | Timeline | Set time signatures and beat grouping | meter | — | — | 173 | 174 |
| 263 | Timeline | Create a clip independent of Groove | write_clip | — | — | 171 | — |
| 264 | Listening | Hear a window of live playback or a single strip | listen_live | — | — | 516 | — |
| 265 | Listening | Render a stretch and measure it (loudness, peak, balance, masking) | render_preview | — | — | 410, 413 | — |
| 266 | Proposals | See the agent's proposals and how each was decided | proposals | — | — | 17, 24, 27, 32, 45, 48 | — |
| 267 | Proposals | Accept / reject one proposal, or all | Person only | 21, 23, 29, 31, 47 | — | — | 28 |
| 268 | Proposals | Take back the last accept or reject | Person only | 22, 30 | — | — | — |
| 269 | Proposals | A/B a proposal (hear the project without it) | Person only | 18, 20 | — | — | — |
| 270 | Listening | Look closer: spectrum, masking, groove, dynamics, one stem, a reference sample | analyse_audio | — | — | 411 | — |
| 271 | Listening | Compare versions at matched loudness | compare_audio | — | — | 414 | — |
| 272 | Listening | Read what happens musically (key, chords, ranges, repetition) | analyse_music | — | — | 409 | — |
| 273 | Composing | Write a clip from a drum grid, chords, a progression or a melody | write_pattern | — | — | 464, 466 | — |
| 274 | Composing | Edit selected notes (velocity, timing, scale, strum, thin, variation…) | transform_notes | — | — | 458 | — |
| 275 | Composing | Write articulations and other note FX per note, compactly | write_pattern | — | — | 464, 466 | — |
| 276 | Composing | Check a part against the instrument's player before listening | check_performance | — | — | 467, 470 | — |
| 277 | Composing | Many edits as one undo step | batch_edit | — | — | 106, 107 | 102 |
| 278 | Composing | Program notes, placement and automation in one edit | composition_script | — | — | 456 | 461 |
| 279 | Composing | Set several params of a module | set_params | — | — | 305 | 304 |
| 280 | Arrangement | Draw a shaped automation move or an LFO | automation.curve | — | — | 205 | — |
| 281 | Arrangement | Name sections of the song | sections.set | — | — | 337 | 338 |
| 282 | Arrangement | Insert or remove bars across every track | sections.insert_bars | — | — | 339 | — |
| 283 | Arrangement | Remove bars across every track | sections.remove_bars | — | — | 340 | — |
| 284 | Arrangement | Duplicate a section | sections.duplicate | — | — | 341 | — |
| 285 | Context | Write the brief | brief.set | — | — | 330 | 66, 331 |
| 286 | Context | Read the brief, roles, notes, sections and locks | brief.get | — | — | 74, 335 | — |
| 287 | Context | Give a track a role | brief.role | — | — | 332 | — |
| 288 | Context | Note a decision and its reason | brief.note | — | — | 333 | — |
| 289 | Context | Name a motif to keep | brief.motif | — | — | 334 | — |
| 290 | Context | Lock a track, clip, module or param from agents | Person only | 62, 64, 65, 67, 68, 70, 73, 80, 90, 93, 101, 105 | 77, 79, 81, 83, 84, 87, 88, 92, 94, 97 | — | 75, 76, 78, 82, 89, 91, 95, 96 |
| 291 | Context | Suggest a musical preference to keep across projects | suggest_musical_memory | — | — | 336 | — |
| 292 | Settings | See the settings and their values | settings.list | — | — | 50 | — |
| 293 | Settings | Read one setting | settings.get | — | — | 4, 51, 53, 58, 60, 297, 298 | 55, 290 |
| 294 | Settings | Change a working default (count-in, metronome, horizon, keyboard octave and velocity) | settings.set | — | — | 57 | 52, 54, 56, 276, 292, 293, 294 |
| 295 | Settings | Change the agent's own limits, connections, keys or the sound policy | Person only | 289, 291 | — | — | 52, 54, 55, 56, 290, 292, 293, 294 |
| 296 | Settings | Put back a change an agent made to a setting | Person only | 59 | — | — | — |
| 297 | Settings | Export or import settings | Person only | 295, 296 | — | — | — |
| 298 | Settings | Reset pane sizes, forget saved layouts | Person only | 194 | — | — | — |
| 299 | Context | Pick what the agent may do (suggest, assist, collaborate, autopilot) | Person only | 3, 8, 9, 11, 15, 49 | — | — | — |
| 300 | Variants | Save a variant | variant.save | — | — | 342 | — |
| 301 | Variants | Restore a variant | variant.restore | — | — | 348 | 349 |
| 302 | Variants | Take one part from a variant | variant.adopt | — | — | 347 | — |
| 303 | Variants | See what a variant changes | variant.diff | — | — | 343, 346 | — |
