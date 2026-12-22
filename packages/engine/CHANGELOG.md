# @wubl/engine

## 0.31.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.31.0

## 0.30.0

### Minor Changes

- [#184](https://github.com/sandwichfarm/wubl/pull/184) [`cd0f1ec`](https://github.com/sandwichfarm/wubl/commit/cd0f1ec4404f016175a3ad335c22513d29507e70) Thanks [@dskvr](https://github.com/dskvr)! - Licences for songs. You can pick the licence a song and everything made in it goes out under, in PROJECT INFO, in PUBLISH, or as the default in SETTINGS › SHARING. The default is all rights reserved, and the list puts Creative Commons and public domain near the top. Every SPDX licence is searchable and links to its official text. Published events carry a `license` tag, and published or saved sample WAVs carry it in their INFO chunk. A song opened from DISCOVER keeps its licence and limits what can be published of it. PUBLISH asks before sending under a licence you enforce yourself. In the engine, `ProjectMeta` gains `license` and `origin`, and `encodeWav` takes optional RIFF INFO fields.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.30.0

## 0.29.0

### Patch Changes

- [#180](https://github.com/sandwichfarm/wubl/pull/180) [`e9d035a`](https://github.com/sandwichfarm/wubl/commit/e9d035a032ae4fc29b47bd65f879379f9ad677b5) Thanks [@dskvr](https://github.com/dskvr)! - Keep in-flight audio tied to the processor that received the request when moving tracks. Whole tracks finish their pending effects and delay compensation before switching mixer positions. Removing a processor cancels its own requests and releases dependent sidechains and bus inputs.
  
  Cancel queued startup renders when playback restarts between mixer clock updates, including clip and scene launches.
  
  The optional sink worker now handles dry/wet and mid/side inserts that have no processing delay. The worker and Studio share the same mixing code.
- Updated dependencies [[`ea4a6eb`](https://github.com/sandwichfarm/wubl/commit/ea4a6ebb86468e57e504eefeea7ebd377e123737)]:
  - @wubl/protocol@0.29.0

## 0.28.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.28.1

## 0.28.0

### Minor Changes

- [#175](https://github.com/sandwichfarm/wubl/pull/175) [`f8be7a4`](https://github.com/sandwichfarm/wubl/commit/f8be7a4988f894aeae80d48c7c9ac671a944d300) Thanks [@dskvr](https://github.com/dskvr)! - Discover shows song arrangements, note rolls and sample waveforms. Play a clip through an instrument on your tracks or seek through a sample before adding it. Choose whether to use the publisher’s waveform, draw it from verified audio, or let Auto use both.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.28.0

## 0.27.0

### Minor Changes

- [#171](https://github.com/sandwichfarm/wubl/pull/171) [`804c501`](https://github.com/sandwichfarm/wubl/commit/804c501c0567e28602b0b349135c63c6b3eeca96) Thanks [@dskvr](https://github.com/dskvr)! - Play Ableton Push 3 in Control Mode or try it on screen. Browse and launch with the jog wheel, bend and shape individual Poly notes with MPE, and capture a recent phrase in an empty clip slot. The optional USB display mirrors the studio panel.

- [#168](https://github.com/sandwichfarm/wubl/pull/168) [`765c64c`](https://github.com/sandwichfarm/wubl/commit/765c64c75a48923f5ce41fb70fabb460e91cbe53) Thanks [@dskvr](https://github.com/dskvr)! - Connect an Ableton Push 1 or 2 from MIDI to launch clips and scenes, play and sequence notes, slice samples, mix tracks and adjust module parameters. Try either controller with the virtual pads, even without hardware.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.27.0

## 0.26.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.25.0

## 0.24.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.24.1

## 0.24.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.24.0

## 0.23.5

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.5

## 0.23.4

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.4

## 0.23.3

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.3

## 0.23.2

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.2

## 0.23.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.23.0

## 0.22.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.22.1

## 0.22.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.21.0

## 0.20.0

### Minor Changes

- [#103](https://github.com/sandwichfarm/wubl/pull/103) [`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.6: an instrument can describe what it plays (`hello.performance`: range, articulations, expression, performer modes, polyphony, per model) and report what it inferred, adjusted, played although infeasible, or was limited in (`hello.reports` and the device→shell `report` message, validated by `checkReport`). Devices that declare neither behave as before. `@wubl/device` sends a processor's `ReportCollector` after each render, and conformance checks reporting devices. In the studio, `describe_module` returns note FX and the performance section, the new `check_performance` tool checks a clip offline with no audio, reports are kept per module and listed under the module window, `render_preview` mentions infeasible and limited entries, and `write_pattern` sets note FX per note (`fx`, `articulation`).
  
  Fix: a panic no longer cuts the note-off of a note that starts in the same block. Every render panics before its first block, so a note on the render's first frame never got its off and held to the end of the render.

### Patch Changes

- Updated dependencies [[`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc)]:
  - @wubl/protocol@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.18.0

## 0.17.0

### Patch Changes

- [#112](https://github.com/sandwichfarm/wubl/pull/112) [`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.5: Torus is no longer defined in the protocol. Its performance types and validators (`TorusBody`, `TorusScene`, `TorusCommand`, `validTorusPattern`, …) move out of `@wubl/protocol` into the Torus module (`@wubl/device-torus/performance`). The Torus-only `torus` render event becomes a generic `{ kind: 'data', data }` event whose payload the module defines and validates, and the SDK's `DeviceProcessor.torus()` hook becomes `data(data: unknown)`. Saved projects are unchanged.
- Updated dependencies [[`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5)]:
  - @wubl/protocol@0.17.0

## 0.16.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.16.1

## 0.16.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.16.0

## 0.15.0

### Minor Changes

- [#97](https://github.com/sandwichfarm/wubl/pull/97) [`9ab5b02`](https://github.com/sandwichfarm/wubl/commit/9ab5b023c27d6be412dc4b5b71a7c009bce73e9f) Thanks [@dskvr](https://github.com/dskvr)! - File management. The song on screen is always a project, and the FILE button shows its name and whether it is saved. FILE is reorganised into submenus: New project, New from (empty, demo, starter, a copy), Projects…, Recent, Project info…, Save version, Import and Export. ⌘S now saves a version; ⌘⇧S downloads the song file. PROJECTS (⌘O) is a manager with a sortable table (tags, bpm, key, length, tracks, versions), tag filters, the selected project's info and versions, and a PERSIST button for the browser's storage. Songs carry project info (`Project.meta`: authors, tags, about, created) that travels in song files, and PROJECT INFO (⌘⇧I) shows it next to what the song says about itself (bpm, length, tracks, modules…). Agents read and write it with the new project_info tool, which refuses song fields and the removal of authors; the musician can lock it with the `info` lock. Fixed: New, Demo song, Starter groove and opening a file used to overwrite the open project; each now starts a new project.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [[`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2)]:
  - @wubl/protocol@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.12.0

## 0.11.0

### Minor Changes

- [#62](https://github.com/sandwichfarm/wubl/pull/62) [`7a3d931`](https://github.com/sandwichfarm/wubl/commit/7a3d9312defaf9bac1e01241567897c5dfa3b20e) Thanks [@dskvr](https://github.com/dskvr)! - Objectives take explicit directions (increase, decrease, preserve, target, min, max, range) with tolerances, thresholds and weights, read through a canonical metric registry; module health with verified reloads and automatic recovery; stereo by band and by track; masking read over time; statistical CPU profiling; regression checks between module revisions; reuse of identical renders.

### Patch Changes

- [#77](https://github.com/sandwichfarm/wubl/pull/77) [`c803a04`](https://github.com/sandwichfarm/wubl/commit/c803a040606ece27fedf5abd81bf14d091f15528) Thanks [@dskvr](https://github.com/dskvr)! - Playback, freeze and renders no longer crash when a bus answers at once (a group or return with nothing to wait for, or whose effects are stopped): the cause of "can't access property size, waits.get(...) is undefined" and of sound stopping until a reload. A block that can't be dispatched is now a gap, not a dead engine. Offline renders no longer stop slow modules, recover stopped modules first, end at once naming any module that stops mid-render, report the modules they went without (including returns and the master chain) and never return audio with holes; modules that stop during a render restart when it ends. Freeze refuses to freeze a chain that rendered without one of its modules. A batch dry run checks freeze and flatten without rendering and refuses actions it can't undo. Sample metadata: tempo with a confidence, attack measured on the first hit (plus time to the loudest point), and search relevance on a stated 0..1 scale.
- Updated dependencies []:
  - @wubl/protocol@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.10.0

## 0.9.0

### Minor Changes

- [#61](https://github.com/sandwichfarm/wubl/pull/61) [`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc) Thanks [@dskvr](https://github.com/dskvr)! - Mix tools: a high-pass, a low-pass and a stereo width on every track, group and return strip; a dry/wet MIX and a STEREO / MID / SIDE mode on every effect slot; latency compensation for modules that declare `latency` (frames) in their hello, shown as LAT on the strip and the card; and FLATTEN TO AUDIO, which turns a frozen track into a sampler track playing its frozen audio as one clip. The agent gets the same through `set_track` (`hpf_hz`, `lpf_hz`, `width`), `module` action `blend`, `track` action `flatten` and latency in `get_session`.

### Patch Changes

- Updated dependencies [[`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc)]:
  - @wubl/protocol@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.7.0

## 0.6.0

### Minor Changes

- [#54](https://github.com/sandwichfarm/wubl/pull/54) [`6f17c44`](https://github.com/sandwichfarm/wubl/commit/6f17c442affed119685cc90d3d0d0325ff5676af) Thanks [@dskvr](https://github.com/dskvr)! - Searchable, measured samples: pitch, category, character, tempo and key measured on import; search by words, filters and similarity; non-destructive edits; multisampling with velocity layers and round robin; a GRAIN mode on the sampler. An `objective` tool renders a baseline and measures each attempt against it.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.6.0

## 0.5.0

### Minor Changes

- [#53](https://github.com/sandwichfarm/wubl/pull/53) [`afbed9a`](https://github.com/sandwichfarm/wubl/commit/afbed9ae494b7c85b84b1e2e7b0fc1260ee940ba) Thanks [@dskvr](https://github.com/dskvr)! - More room to produce: up to 32 tracks, group tracks (nestable) with their own effects, output routing into groups, up to 8 returns (A–H), up to 8 effects on every track, group, return and the master, volume, pan and send automation on the timeline, and freeze / unfreeze. The mixer's ring layout is now by capacity (32 tracks, 8 returns, the master), in the browser and the desktop app.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [[`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a)]:
  - @wubl/protocol@0.4.0

## 0.3.0

### Minor Changes

- [#51](https://github.com/sandwichfarm/wubl/pull/51) [`dbb1361`](https://github.com/sandwichfarm/wubl/commit/dbb1361a453a231e4e6b62c2738907ee65b11847) Thanks [@dskvr](https://github.com/dskvr)! - Audio analysis now reads measurements in context instead of passing verdicts. Measurements carry a reliability for the length and kind of audio they came from: a loop's loudness range is reported, not read. Readings carry a confidence, a stance (technical, outside, warned, intended, info) and a basis. They are judged against the musician's own reference targets (`brief.targets`, typed or measured on a reference recording), a genre profile picked from the brief, or a general one, and read against the brief's intent, so a deliberately dark, sub-heavy mix is no longer called muffled. The EARS pane shows the measurements and the readings apart, and the BRIEF pane gains reference targets.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.3.0

## 0.2.0

### Minor Changes

- [#44](https://github.com/sandwichfarm/wubl/pull/44) [`9260625`](https://github.com/sandwichfarm/wubl/commit/9260625990938b1dd7b630c29993f1a67c31310f) Thanks [@dskvr](https://github.com/dskvr)! - Agents can now listen and refine. `render_preview`, `analyse_audio`, `compare_audio` and `analyse_music` render and measure the music (loudness, true peak, balance, masking, groove, key, chords). `write_pattern`, `transform_notes`, `batch_edit` and `set_params` write and edit music compactly. A project brief with notes, sections, motifs and locks, saved variants, and agent modes (suggest, assist, collaborate, autopilot) keep the musician in charge. New EARS and BRIEF panes show what the agent hears and knows.

### Patch Changes

- Updated dependencies []:
  - @wubl/protocol@0.2.0
