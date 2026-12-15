# @wubl/studio

## 0.3.0

### Minor Changes

- [#51](https://github.com/sandwichfarm/wubl/pull/51) [`dbb1361`](https://github.com/sandwichfarm/wubl/commit/dbb1361a453a231e4e6b62c2738907ee65b11847) Thanks [@dskvr](https://github.com/dskvr)! - Audio analysis now reads measurements in context instead of passing verdicts. Measurements carry a reliability for the length and kind of audio they came from: a loop's loudness range is reported, not read. Readings carry a confidence, a stance (technical, outside, warned, intended, info) and a basis. They are judged against the musician's own reference targets (`brief.targets`, typed or measured on a reference recording), a genre profile picked from the brief, or a general one, and read against the brief's intent, so a deliberately dark, sub-heavy mix is no longer called muffled. The EARS pane shows the measurements and the readings apart, and the BRIEF pane gains reference targets.

### Patch Changes

- Updated dependencies [[`dbb1361`](https://github.com/sandwichfarm/wubl/commit/dbb1361a453a231e4e6b62c2738907ee65b11847)]:
  - @wubl/engine@0.3.0
  - @wubl/worklet@0.3.0
  - @wubl/host@0.3.0
  - @wubl/protocol@0.3.0

## 0.2.0

### Minor Changes

- [#44](https://github.com/sandwichfarm/wubl/pull/44) [`9260625`](https://github.com/sandwichfarm/wubl/commit/9260625990938b1dd7b630c29993f1a67c31310f) Thanks [@dskvr](https://github.com/dskvr)! - Agents can now listen and refine. `render_preview`, `analyse_audio`, `compare_audio` and `analyse_music` render and measure the music (loudness, true peak, balance, masking, groove, key, chords). `write_pattern`, `transform_notes`, `batch_edit` and `set_params` write and edit music compactly. A project brief with notes, sections, motifs and locks, saved variants, and agent modes (suggest, assist, collaborate, autopilot) keep the musician in charge. New EARS and BRIEF panes show what the agent hears and knows.

### Patch Changes

- Updated dependencies [[`9260625`](https://github.com/sandwichfarm/wubl/commit/9260625990938b1dd7b630c29993f1a67c31310f)]:
  - @wubl/engine@0.2.0
  - @wubl/worklet@0.2.0
  - @wubl/host@0.2.0
  - @wubl/protocol@0.2.0
