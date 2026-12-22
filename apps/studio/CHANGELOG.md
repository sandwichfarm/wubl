# @wubl/studio

## 0.31.0

### Minor Changes

- [#192](https://github.com/sandwichfarm/wubl/pull/192) [`2fcd5e9`](https://github.com/sandwichfarm/wubl/commit/2fcd5e91c7232641e53af68c6e76b1a69a913a3e) Thanks [@dskvr](https://github.com/dskvr)! - FEED: what the people you follow (or their follows, or everyone) publish and say about wubl songs, mixes, releases, stems, modules, presets, samples, clips and packs, newest first. A song and its mix are one card that plays the mix, with its timed comments on the waveform; react, comment at the playhead and zap from the card. Zaps go to the author's lightning address as an invoice; the zap request is never sent to a relay. A kind 0 profile now reads its `lud16` and `lud06` lightning addresses, and `isPrivateHost` is exported.

- [#191](https://github.com/sandwichfarm/wubl/pull/191) [`181155f`](https://github.com/sandwichfarm/wubl/commit/181155f9529db65ea4e11285398a7fc534160d28) Thanks [@dskvr](https://github.com/dskvr)! - PROFILE: a page for you and for anyone else, with their profile, latest note and article, and their projects, plus FOLLOW / UNFOLLOW. `NostrClient.authored()` reads one author's events of any kind straight from relays, checked but never put in the catalogue.

### Patch Changes

- Updated dependencies [[`2fcd5e9`](https://github.com/sandwichfarm/wubl/commit/2fcd5e91c7232641e53af68c6e76b1a69a913a3e), [`181155f`](https://github.com/sandwichfarm/wubl/commit/181155f9529db65ea4e11285398a7fc534160d28)]:
  - @wubl/nostr@0.4.0
  - @wubl/engine@0.31.0
  - @wubl/host@0.31.0
  - @wubl/protocol@0.31.0
  - @wubl/worklet@0.31.0

## 0.30.0

### Minor Changes

- [#184](https://github.com/sandwichfarm/wubl/pull/184) [`cd0f1ec`](https://github.com/sandwichfarm/wubl/commit/cd0f1ec4404f016175a3ad335c22513d29507e70) Thanks [@dskvr](https://github.com/dskvr)! - Licences for songs. You can pick the licence a song and everything made in it goes out under, in PROJECT INFO, in PUBLISH, or as the default in SETTINGS › SHARING. The default is all rights reserved, and the list puts Creative Commons and public domain near the top. Every SPDX licence is searchable and links to its official text. Published events carry a `license` tag, and published or saved sample WAVs carry it in their INFO chunk. A song opened from DISCOVER keeps its licence and limits what can be published of it. PUBLISH asks before sending under a licence you enforce yourself. In the engine, `ProjectMeta` gains `license` and `origin`, and `encodeWav` takes optional RIFF INFO fields.

### Patch Changes

- Updated dependencies [[`a0c54c3`](https://github.com/sandwichfarm/wubl/commit/a0c54c3bf973e58c8582af842c70386a52420a55), [`cd0f1ec`](https://github.com/sandwichfarm/wubl/commit/cd0f1ec4404f016175a3ad335c22513d29507e70)]:
  - @wubl/nostr@0.3.1
  - @wubl/engine@0.30.0
  - @wubl/host@0.30.0
  - @wubl/worklet@0.30.0
  - @wubl/protocol@0.30.0

## 0.29.0

### Minor Changes

- [#186](https://github.com/sandwichfarm/wubl/pull/186) [`15df9ef`](https://github.com/sandwichfarm/wubl/commit/15df9ef8351f2bbe1cfc46136708aa1bd9d849cc) Thanks [@dskvr](https://github.com/dskvr)! - PUBLISH can send a song's mix as a music track that nostr music apps play (MP3 and/or WAV, plus any audio file you attach, in a one-track single with a cover) and the stems of the tracks you tick. `track()` writes an `audio` tag and a `format:` facet for every rendition, so clients can tell and filter encodings; `audioFormat()` names a MIME type's encoding.

### Patch Changes

- [#180](https://github.com/sandwichfarm/wubl/pull/180) [`0e6ef64`](https://github.com/sandwichfarm/wubl/commit/0e6ef64a7c113529cd4a46b6ec5350c3313e5c2d) Thanks [@dskvr](https://github.com/dskvr)! - Open LOAD to see playback headroom, deadline margins and which tracks use the most processing time. Freeze a costly track or opt into temporary quality changes on supported instruments. The studio adjusts display refresh and render-ahead, honors manual horizon locks and passes audio between effects with fewer copies. The native mixer, dense arrangements and several bundled instruments and effects use less processing time. Live capture reports missing audio instead of passing gaps off as silence. Moving an instrument into a card or window moves its controls on the next frame, even when meters refresh at 15 fps.

- [#180](https://github.com/sandwichfarm/wubl/pull/180) [`e9d035a`](https://github.com/sandwichfarm/wubl/commit/e9d035a032ae4fc29b47bd65f879379f9ad677b5) Thanks [@dskvr](https://github.com/dskvr)! - Keep in-flight audio tied to the processor that received the request when moving tracks. Whole tracks finish their pending effects and delay compensation before switching mixer positions. Removing a processor cancels its own requests and releases dependent sidechains and bus inputs.
  
  Cancel queued startup renders when playback restarts between mixer clock updates, including clip and scene launches.
  
  The optional sink worker now handles dry/wet and mid/side inserts that have no processing delay. The worker and Studio share the same mixing code.
- Updated dependencies [[`0e6ef64`](https://github.com/sandwichfarm/wubl/commit/0e6ef64a7c113529cd4a46b6ec5350c3313e5c2d), [`e9d035a`](https://github.com/sandwichfarm/wubl/commit/e9d035a032ae4fc29b47bd65f879379f9ad677b5), [`ea4a6eb`](https://github.com/sandwichfarm/wubl/commit/ea4a6ebb86468e57e504eefeea7ebd377e123737), [`15df9ef`](https://github.com/sandwichfarm/wubl/commit/15df9ef8351f2bbe1cfc46136708aa1bd9d849cc)]:
  - @wubl/worklet@0.29.0
  - @wubl/engine@0.29.0
  - @wubl/host@0.29.0
  - @wubl/protocol@0.29.0
  - @wubl/nostr@0.3.0

## 0.28.1

### Patch Changes

- [#181](https://github.com/sandwichfarm/wubl/pull/181) [`3666346`](https://github.com/sandwichfarm/wubl/commit/3666346b648f0abfeef0a4a989f607586f315fc6) Thanks [@dskvr](https://github.com/dskvr)! - Keep editing while the agent works. History marks your steps as YOU, and your changes survive a failed call, a rejected proposal or a dry run.

- [#182](https://github.com/sandwichfarm/wubl/pull/182) [`4bc9073`](https://github.com/sandwichfarm/wubl/commit/4bc9073f30380f12e614001f589d5bf684c0cf14) Thanks [@dskvr](https://github.com/dskvr)! - See which controls have to wait while an export, bounce, freeze or agent render uses the live modules. Keep editing and follow progress in the status bar. You can also hide, reopen or cancel a bounce.

- [#183](https://github.com/sandwichfarm/wubl/pull/183) [`3262636`](https://github.com/sandwichfarm/wubl/commit/32626362d514712be0510225c819b2ddabe6d90e) Thanks [@dskvr](https://github.com/dskvr)! - Analyse previews and encode WAV files in a worker. You can play again as soon as the mix is ready, and cancel pending analysis or encoding without stopping a new render.
- Updated dependencies []:
  - @wubl/engine@0.28.1
  - @wubl/host@0.28.1
  - @wubl/protocol@0.28.1
  - @wubl/worklet@0.28.1

## 0.28.0

### Minor Changes

- [#175](https://github.com/sandwichfarm/wubl/pull/175) [`f8be7a4`](https://github.com/sandwichfarm/wubl/commit/f8be7a4988f894aeae80d48c7c9ac671a944d300) Thanks [@dskvr](https://github.com/dskvr)! - Discover shows song arrangements, note rolls and sample waveforms. Play a clip through an instrument on your tracks or seek through a sample before adding it. Choose whether to use the publisher’s waveform, draw it from verified audio, or let Auto use both.

### Patch Changes

- Updated dependencies [[`f8be7a4`](https://github.com/sandwichfarm/wubl/commit/f8be7a4988f894aeae80d48c7c9ac671a944d300)]:
  - @wubl/engine@0.28.0
  - @wubl/nostr@0.2.0
  - @wubl/worklet@0.28.0
  - @wubl/host@0.28.0
  - @wubl/protocol@0.28.0

## 0.27.0

### Minor Changes

- [#171](https://github.com/sandwichfarm/wubl/pull/171) [`804c501`](https://github.com/sandwichfarm/wubl/commit/804c501c0567e28602b0b349135c63c6b3eeca96) Thanks [@dskvr](https://github.com/dskvr)! - Play Ableton Push 3 in Control Mode or try it on screen. Browse and launch with the jog wheel, bend and shape individual Poly notes with MPE, and capture a recent phrase in an empty clip slot. The optional USB display mirrors the studio panel.

- [#172](https://github.com/sandwichfarm/wubl/pull/172) [`916356b`](https://github.com/sandwichfarm/wubl/commit/916356bf7597024e6f252d3b5dae5b36879aeb30) Thanks [@dskvr](https://github.com/dskvr)! - See and play the on-screen Push 1, 2 or 3 in 3D. Press **3D** in the Push panel, drag the body to turn it and scroll to zoom.

- [#168](https://github.com/sandwichfarm/wubl/pull/168) [`765c64c`](https://github.com/sandwichfarm/wubl/commit/765c64c75a48923f5ce41fb70fabb460e91cbe53) Thanks [@dskvr](https://github.com/dskvr)! - Connect an Ableton Push 1 or 2 from MIDI to launch clips and scenes, play and sequence notes, slice samples, mix tracks and adjust module parameters. Try either controller with the virtual pads, even without hardware.

### Patch Changes

- Updated dependencies [[`804c501`](https://github.com/sandwichfarm/wubl/commit/804c501c0567e28602b0b349135c63c6b3eeca96), [`765c64c`](https://github.com/sandwichfarm/wubl/commit/765c64c75a48923f5ce41fb70fabb460e91cbe53)]:
  - @wubl/engine@0.27.0
  - @wubl/worklet@0.27.0
  - @wubl/host@0.27.0
  - @wubl/protocol@0.27.0

## 0.26.1

### Patch Changes

- [#169](https://github.com/sandwichfarm/wubl/pull/169) [`c166004`](https://github.com/sandwichfarm/wubl/commit/c166004c45f7c703ca2aa2620f18ac213ca43418) Thanks [@dskvr](https://github.com/dskvr)! - Music keeps playing while you use DISCOVER and the other social features. Reading relays, checking signatures, ranking, opening shared items and publishing now run in a worker instead of interrupting the audio.
- Updated dependencies [[`c166004`](https://github.com/sandwichfarm/wubl/commit/c166004c45f7c703ca2aa2620f18ac213ca43418)]:
  - @wubl/nostr@0.1.1
  - @wubl/engine@0.26.1
  - @wubl/host@0.26.1
  - @wubl/protocol@0.26.1
  - @wubl/worklet@0.26.1

## 0.26.0

### Minor Changes

- [#160](https://github.com/sandwichfarm/wubl/pull/160) [`1913644`](https://github.com/sandwichfarm/wubl/commit/1913644ca83e87ff587b6e7f5fa78dfa43c75e1b) Thanks [@dskvr](https://github.com/dskvr)! - Choose the sound output and the record input in SETTINGS › Audio & recording. The desktop app keeps playing when devices come, go or change format, names the output in the status bar, and says when the system has muted it or another app may be taking wubl's sound.

- [#163](https://github.com/sandwichfarm/wubl/pull/163) [`991aa7b`](https://github.com/sandwichfarm/wubl/commit/991aa7b80db60bfeb4cd61af3d209c1c0ffe2a5c) Thanks [@dskvr](https://github.com/dskvr)! - EXPORT opens a window like PUBLISH: the files it will write, their length and size, then their progress. Hide it and the export keeps going while you edit; the header button, ⌘E or the status bar bring it back. An export can be cancelled. Edits, launches and the space bar during a render no longer end up in the file.

- [#162](https://github.com/sandwichfarm/wubl/pull/162) [`da628a3`](https://github.com/sandwichfarm/wubl/commit/da628a3562f4ebb12a01f9583f95ed77ff45d154) Thanks [@dskvr](https://github.com/dskvr)! - Capture stereo playback and individual mixer strips with `listen_live`. The timeline supports changing time signatures and independent note clips. Agents can run bounded composition scripts and suggest musical preferences for the musician to save across projects. Songs support 64 tracks, 16 scene rows and longer editable clips.

- [#159](https://github.com/sandwichfarm/wubl/pull/159) [`866f876`](https://github.com/sandwichfarm/wubl/commit/866f8769210a8d7dc9219b86d8b96167e34d4968) Thanks [@dskvr](https://github.com/dskvr)! - Songs can be published unlisted. The song is encrypted in your browser and opens only with its link, signed in or not; it never shows in DISCOVER. A link can't be revoked once it is shared. Open one by clicking it, or with FILE › Open link….
  
  Songs of more than 150 files can be published. Files over 2 MB go up in parts, so an upload or a download that stops continues where it was, even after a reload, and the Progress window shows every file. Downloads no longer fail for being long: they stop only when nothing arrives. PUBLISH no longer does nothing when it is pressed while a big song is still being looked at.

### Patch Changes

- [#161](https://github.com/sandwichfarm/wubl/pull/161) [`830f82c`](https://github.com/sandwichfarm/wubl/commit/830f82cc36f1d866947161bc1761094970a4a510) Thanks [@dskvr](https://github.com/dskvr)! - GPT-6.3 Astra hears renders on an OpenAI API key. A model whose provider lists only its name now shows its abilities as unknown instead of missing, and OpenRouter's model details are read again on each visit.

- [#162](https://github.com/sandwichfarm/wubl/pull/162) [`62546c0`](https://github.com/sandwichfarm/wubl/commit/62546c08d7837883781f8be9c35d50fca9c799dc) Thanks [@dskvr](https://github.com/dskvr)! - An export can no longer come out silent partway and say it worked. Playback controls don't reach a running export, a render that ends early or lacks audio fails with the time it got to and a RETRY, and a module that cannot run fails the export unless you choose EXPORT WITHOUT IT. When a module goes quiet mid-export, the export waits and goes on by itself, with the same audio as without the wait.
- Updated dependencies [[`866f876`](https://github.com/sandwichfarm/wubl/commit/866f8769210a8d7dc9219b86d8b96167e34d4968), [`288d8fa`](https://github.com/sandwichfarm/wubl/commit/288d8fa14d5c702d37bae76975af8f92e5a82ef0)]:
  - @wubl/nostr@0.1.0
  - @wubl/engine@0.26.0
  - @wubl/host@0.26.0
  - @wubl/protocol@0.26.0
  - @wubl/worklet@0.26.0

## 0.25.0

### Minor Changes

- [#157](https://github.com/sandwichfarm/wubl/pull/157) [`35e6707`](https://github.com/sandwichfarm/wubl/commit/35e670746b228c28fb1240ab18ff70ec60ed9043) Thanks [@dskvr](https://github.com/dskvr)! - The desktop app now keeps every secret the same way. API keys, the ChatGPT sign-in, sound provider keys and a nostr key on this computer are all sealed by the system keystore (macOS Keychain, Windows DPAPI, the Secret Service), so there is no passphrase to type when the app starts. Where there is no keystore, one passphrase covers all of them. Keys you already have move over on their own: unencrypted keys at the next start, a passphrase vault after you enter the passphrase one last time, and a nostr key the first time its account loads.

### Patch Changes

- [#155](https://github.com/sandwichfarm/wubl/pull/155) [`34b4725`](https://github.com/sandwichfarm/wubl/commit/34b4725cca33ae9d1f319d0633f18592bf01c8ca) Thanks [@dskvr](https://github.com/dskvr)! - The desktop app is named `wubl` (not `Wubl`) everywhere: the macOS bundle is `wubl.app`, the Windows and Linux executables are `wubl.exe` and `wubl`, and the window title, dialogs and MIDI port use the same spelling. It now has an icon, the orange mark from the top left of the studio, and wubl.one and docs.wubl.one use that mark as their favicon. If you scripted a path to `Wubl.app` or the `Wubl` executable, update it.
- Updated dependencies []:
  - @wubl/engine@0.25.0
  - @wubl/host@0.25.0
  - @wubl/protocol@0.25.0
  - @wubl/worklet@0.25.0

## 0.24.1

### Patch Changes

- Updated dependencies [[`7af70b5`](https://github.com/sandwichfarm/wubl/commit/7af70b54ad214b0107ffe1ac07f83063627a2bfb)]:
  - @wubl/host@0.24.1
  - @wubl/engine@0.24.1
  - @wubl/protocol@0.24.1
  - @wubl/worklet@0.24.1

## 0.24.0

### Minor Changes

- [#144](https://github.com/sandwichfarm/wubl/pull/144) [`5e7404e`](https://github.com/sandwichfarm/wubl/commit/5e7404e57aa578c3316e0d2280f5e1b9f730fdea) Thanks [@dskvr](https://github.com/dskvr)! - Share your music on nostr from inside the studio. SIGN IN with a browser extension, a passkey, a phone signer, a key kept on this computer (sealed by your system keychain in the desktop app) or read-only. DISCOVER browses what the people you follow, their follows, or everyone have shared; modules and presets can be added to a track from there (songs, samples and clips found there can't be opened yet). PUBLISH shows what changed in a song, lets you pick what to share, and asks your signer once for the whole batch. Uploads and sends run in a background queue that survives a reload and never interrupts playback; songs that only partly reached their relays or file servers can be retried or finished anyway. Publishing goes to your own write relays (kind 10002) and Blossom servers (kind 10063); the bootstrap relays and the default servers (blossom.primal.net, nostr.download, blssm.us, cdn.hzrd149.com) are used only when you have no such list, and the progress window says so. Every module, preset, sample and project shows a small glyph for its state, and the header counts what is left to publish.

### Patch Changes

- Updated dependencies [[`0a3a6da`](https://github.com/sandwichfarm/wubl/commit/0a3a6daf01497c1f032ca617745b04d96a5238d2)]:
  - @wubl/nostr@0.0.1
  - @wubl/engine@0.24.0
  - @wubl/host@0.24.0
  - @wubl/protocol@0.24.0
  - @wubl/worklet@0.24.0

## 0.23.5

### Patch Changes

- [#150](https://github.com/sandwichfarm/wubl/pull/150) [`ec404cb`](https://github.com/sandwichfarm/wubl/commit/ec404cb72396d07e777cf2fe7e832e706326e234) Thanks [@dskvr](https://github.com/dskvr)! - The desktop app no longer restarts its audio engine with "Audio process is unresponsive" when the computer is busy. A build or test run using every core could pause the engine's input for a fifth of a second, and the bridge took that for a dead engine (its 1 MiB limit was about 2.7 s divided by the number of playing tracks). Now the engine is judged by time: it restarts only when its input has gone unread for 4 s, and the failure in audio.log says how long, how much was queued and how many tracks were playing. Past 4 MiB unread, late audio blocks are dropped instead (the mixer hears a gap and its horizon grows), counted with the engine's own dropped blocks and logged. On macOS the engine's input and telemetry threads run at user-interactive priority, so a busy machine pauses them less.
- Updated dependencies []:
  - @wubl/engine@0.23.5
  - @wubl/host@0.23.5
  - @wubl/protocol@0.23.5
  - @wubl/worklet@0.23.5

## 0.23.4

### Patch Changes

- [#145](https://github.com/sandwichfarm/wubl/pull/145) [`5d00d0f`](https://github.com/sandwichfarm/wubl/commit/5d00d0f5d8ec91edceae51e70a554ce25b8a110c) Thanks [@dskvr](https://github.com/dskvr)! - An agent's sound request that needs your approval now shows in the agent chat, right after the call that made it, with APPROVE and CANCEL and its cost, provider and prompt (folded). A new "Auto approve sample commissions" checkbox on that card, in SAMPLES › GENERATE and in SETTINGS › Sound lets such requests go ahead without asking; the cost limits still apply, and an agent can never change it. The card follows the commission to READY, CANCELLED or FAILED, and SHOW IN SAMPLES opens it in COMMISSIONS, where the approval block is smaller and prompts are folded away. Chat cards like this are a new building block (`apps/studio/src/chat-actions/`) for other decisions later.
- Updated dependencies []:
  - @wubl/engine@0.23.4
  - @wubl/host@0.23.4
  - @wubl/protocol@0.23.4
  - @wubl/worklet@0.23.4

## 0.23.3

### Patch Changes

- [#146](https://github.com/sandwichfarm/wubl/pull/146) [`7419b38`](https://github.com/sandwichfarm/wubl/commit/7419b38f42dbac6e34ff6a98bb3e125537f17847) Thanks [@dskvr](https://github.com/dskvr)! - The desktop audio engine no longer stays dead after a failure. Before, once the native audio process stopped, nothing played in any project (a launched clip blinked forever, the timeline would not start) until the app was restarted, and the only sign was AUDIO OFF · RETRY in the status bar. Now a burst of edits can no longer overflow the engine's command queue and end it. If the engine does fail (its process exits, its device goes away, or its clock stops for 4 s), it starts again by itself with its clock carried on, and the status bar shows AUDIO RESTARTING…. Only after three failures in a minute does it give up. Then a banner says audio is off, a launch says why, and RETRY restarts the engine in place without reloading the page. module_health reports the engine's state. Each failure, with the end of the engine's stderr, is written to audio.log in the app's profile folder.
- Updated dependencies []:
  - @wubl/engine@0.23.3
  - @wubl/host@0.23.3
  - @wubl/protocol@0.23.3
  - @wubl/worklet@0.23.3

## 0.23.2

### Patch Changes

- [#131](https://github.com/sandwichfarm/wubl/pull/131) [`bd2059c`](https://github.com/sandwichfarm/wubl/commit/bd2059cf22ccea8e1fd100181347cc11bf113659) Thanks [@dskvr](https://github.com/dskvr)! - Microphone input works in the desktop app: the native engine opens the input on its own thread, so opening a device no longer stalls the studio's audio and gets the engine killed ("Audio closed", then "Audio input unavailable"). A disarm sent while an arm is still opening now waits instead of failing. When the input cannot start, RECORD names the real cause instead of always saying "blocked": macOS refusing the browser or the app (Firefox reports this as NotFoundError after you allow the site), no input, a busy device, or Cancel, with the error itself shown.
- Updated dependencies []:
  - @wubl/engine@0.23.2
  - @wubl/host@0.23.2
  - @wubl/protocol@0.23.2
  - @wubl/worklet@0.23.2

## 0.23.1

### Patch Changes

- [#142](https://github.com/sandwichfarm/wubl/pull/142) [`ac94898`](https://github.com/sandwichfarm/wubl/commit/ac94898d4d0ba766dd2e329aa11f8a65624dfce1) Thanks [@dskvr](https://github.com/dskvr)! - The EXPORT dialog (⌘E) fits the window in songs with many tracks. Its track list scrolls, so the EXPORT button stays on screen.

- [#137](https://github.com/sandwichfarm/wubl/pull/137) [`9daa7a7`](https://github.com/sandwichfarm/wubl/commit/9daa7a761c503c067cf4a5f996fd48af2c26bab7) Thanks [@dskvr](https://github.com/dskvr)! - Reduce audio dropouts when opening long scenes or switching editors during playback. The tracker, piano roll and timeline draw the detail near the visible area, leaving more time to process audio.
- Updated dependencies []:
  - @wubl/engine@0.23.1
  - @wubl/host@0.23.1
  - @wubl/protocol@0.23.1
  - @wubl/worklet@0.23.1

## 0.23.0

### Minor Changes

- [#135](https://github.com/sandwichfarm/wubl/pull/135) [`e345492`](https://github.com/sandwichfarm/wubl/commit/e3454928c04700ef5bdfd290e722ffb2add38787) Thanks [@dskvr](https://github.com/dskvr)! - SETTINGS (⚙ in the header, ⌘, anywhere): every preference in one window, by section, with a filter, export and import. Right-click a control that is also a setting to open it there. Count-in, metronome, audio horizon, keyboard octave and velocity, record input and monitoring are now kept across reloads. Agents get a `settings` tool: they may change the working defaults, may only read the agent's own limits, and never see the sound policy.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.23.0
  - @wubl/host@0.23.0
  - @wubl/protocol@0.23.0
  - @wubl/worklet@0.23.0

## 0.22.1

### Patch Changes

- [#134](https://github.com/sandwichfarm/wubl/pull/134) [`80a8b2e`](https://github.com/sandwichfarm/wubl/commit/80a8b2e6a3db2b554ea7bccde5dfbd4c032e7bad) Thanks [@dskvr](https://github.com/dskvr)! - Fix playback going silent while the XRUN counter climbs in dense arrangements. The timeline moves its playheads independently of the note previews, and the piano roll updates only the columns whose highlight changes. The studio also skips unchanged track and module updates.
  
  The native mixer can now raise its scheduling horizon to 150 ms during sustained overload. Modules report their live render time, and the studio stops a module that averages at least 75% of the block budget for five seconds. `module_health check` reports recent XRUNs by chain and the slowest modules. `render_preview` reports its render cost.
- Updated dependencies []:
  - @wubl/engine@0.22.1
  - @wubl/host@0.22.1
  - @wubl/protocol@0.22.1
  - @wubl/worklet@0.22.1

## 0.22.0

### Minor Changes

- [#132](https://github.com/sandwichfarm/wubl/pull/132) [`e5b539a`](https://github.com/sandwichfarm/wubl/commit/e5b539af77363606b3edaec5089936ea1fa19ee0) Thanks [@dskvr](https://github.com/dskvr)! - The timeline zooms and scrolls in both directions for long, crowded songs: ⌘-wheel or pinch zooms across the bars at the pointer, ⌥-wheel sets track height, ⌘= ⌘- ⌘0 and the toolbar's − + FIT do the same. The ruler picks a bar-number step that never overlaps, an overview strip shows the whole song with the view's window on it (drag it to move), a BARS / TRACKS readout says what's on screen, FOLLOW pages with the playhead, region names stay in view at the left edge, and hovering a region shows its exact bars.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.22.0
  - @wubl/host@0.22.0
  - @wubl/protocol@0.22.0
  - @wubl/worklet@0.22.0

## 0.21.1

### Patch Changes

- [#129](https://github.com/sandwichfarm/wubl/pull/129) [`86a5f78`](https://github.com/sandwichfarm/wubl/commit/86a5f78eff2e4a319689b8aab667105ce434892b) Thanks [@dskvr](https://github.com/dskvr)! - Audio models delegated to make sound now get a sound commission instead of a text request (no more 400 from openai/gpt-audio). OpenRouter models picked after start-up are looked up, so their SOUND role can be ticked; OpenRouter errors show the provider's own reason. Tabs that don't fit a pane (views, module pages) go into a ▾ menu instead of off the edge, and the sidebar can be dragged wider.
- Updated dependencies []:
  - @wubl/engine@0.21.1
  - @wubl/host@0.21.1
  - @wubl/protocol@0.21.1
  - @wubl/worklet@0.21.1

## 0.21.0

### Minor Changes

- [#126](https://github.com/sandwichfarm/wubl/pull/126) [`145e2ec`](https://github.com/sandwichfarm/wubl/commit/145e2ec1942b0ebd7265a50b1fb5c7e04a984b59) Thanks [@dskvr](https://github.com/dskvr)! - Agent chat: replies render as markdown (parsed to a tree, never HTML; only http, https and mailto links; no images load), one-click COPY on every reply and code block, right-click Copy/Paste that works in the browser and the desktop app, ⌘C on a selection in Firefox copies the text instead of a clip, and a pinned prompt bar with ▲ ▼ / ⌥↑ ⌥↓ and ↓ LATEST to move around long conversations. The desktop app sets its own Edit menu, opens reply links in the system browser, and accepts long copies.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.21.0
  - @wubl/host@0.21.0
  - @wubl/protocol@0.21.0
  - @wubl/worklet@0.21.0

## 0.20.0

### Minor Changes

- [#103](https://github.com/sandwichfarm/wubl/pull/103) [`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.6: an instrument can describe what it plays (`hello.performance`: range, articulations, expression, performer modes, polyphony, per model) and report what it inferred, adjusted, played although infeasible, or was limited in (`hello.reports` and the device→shell `report` message, validated by `checkReport`). Devices that declare neither behave as before. `@wubl/device` sends a processor's `ReportCollector` after each render, and conformance checks reporting devices. In the studio, `describe_module` returns note FX and the performance section, the new `check_performance` tool checks a clip offline with no audio, reports are kept per module and listed under the module window, `render_preview` mentions infeasible and limited entries, and `write_pattern` sets note FX per note (`fx`, `articulation`).
  
  Fix: a panic no longer cuts the note-off of a note that starts in the same block. Every render panics before its first block, so a note on the render's first frame never got its off and held to the end of the render.

- [#104](https://github.com/sandwichfarm/wubl/pull/104) [`f248be4`](https://github.com/sandwichfarm/wubl/commit/f248be43440f97a68d0bb0f2f10835be865eee23) Thanks [@dskvr](https://github.com/dskvr)! - The piano becomes FELT (LI-001 chapter 07) without renaming anything: a QUALITY parameter (SKETCH, PLAY, RENDER), AGE as physical wear, eight new factory pianos (MIDNIGHT UPRIGHT, FELT STUDIO, CHAMBER GRAND, CONCERT GRAND II, OLD IVORY, NORDIC GRAND, DARK WALNUT, PREPARED FELT) and a VAR note fx. Its output no longer depends on block size or on edits to other notes, it no longer carries a DC offset, and a fractional temperament key no longer produces NaN.

- [#105](https://github.com/sandwichfarm/wubl/pull/105) [`304eef7`](https://github.com/sandwichfarm/wubl/commit/304eef7f6c65c1c37dc0248a3f4a2267bdd4ec97) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **gut**, physically modelled plucked strings, from upright and electric bass to nylon and steel guitar. Each string is modelled on its own, and a fingering engine chooses the string, fret and finger for every note. Overlaps play as hammer-ons, pull-offs and slides, and chords can be strummed. Voicings the instrument cannot play are reported rather than rewritten. It covers finger, thumb, pick, nail, pizzicato, slap, pop, palm-mute and harmonic techniques, string materials and age, bodies, piezo and magnetic pickups, sympathetic strings and event-tied mechanical noise. Eleven factory models are included.

- [#107](https://github.com/sandwichfarm/wubl/pull/107) [`753d3d0`](https://github.com/sandwichfarm/wubl/commit/753d3d0aef727bdcab08916cf83d38cd809dcd75) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **skin**, acoustic percussion played by a modelled drummer (LI-001 phase 3). It has modal drum heads with strike position and hardness, snare wires driven by the resonant head, brushes (taps and held sweeps), dense inharmonic cymbals with regions, wash, chokes and swells, one continuous hi-hat, a particle shaker, hand percussion, kit coupling and an internal close / overhead / room mic mix. The drummer has four limbs with FREE / ASSIST / HUMAN modes, a per-limb pocket (delays only, never during live input), and reads ghosts and accents. It reports what it adjusts or cannot play. There are twenty voices from note 36 (the first eight in the drums order) and eleven factory kits.

- [#108](https://github.com/sandwichfarm/wubl/pull/108) [`fe79a9a`](https://github.com/sandwichfarm/wubl/commit/fe79a9a154672751f13d29b4e582f97d508b9d45) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **bow**. It plays bowed strings and ensembles: solo violin, viola, cello and double bass, three chamber sections and a full string section. Each string is a waveguide driven by a stick-slip bow, and a modelled player bows it. The player keeps the bow's direction and travel, changes bow when it runs out, slurs without re-attacking, chooses fingerings, slides only when asked, and adds a delayed, living vibrato. There are eleven articulations as a per-note fx, from spiccato and tremolo to pizzicato and natural harmonics. Sections are independent players sharing one phrase. Range, articulations and performer modes are declared for agents, and inferences and adjustments are reported.

- [#110](https://github.com/sandwichfarm/wubl/pull/110) [`6329691`](https://github.com/sandwichfarm/wubl/commit/63296915481c7b93add0af0b05c347bcbc7f9fa6) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **breath**, physically modelled woodwinds: flute, alto flute, clarinet, bass clarinet, oboe, English horn, bassoon and recorder, plus two experimental pipes, all on one bore.
  
  - **Exciters:** a jet, a single reed or a double reed. Breath pressure is the main control: a note needs enough pressure to speak, soft onsets are slow, and louder playing beats the reed and brightens the tone.
  - **Tone:** clarinets have odd harmonics; the double reeds have every harmonic.
  - **Articulations:** tongued, slurred, breath, accented, staccato and flutter-tongued attacks. Key clicks are sized by how many fingers move.
  - **The player:** a breath model rests between phrases. It reports a phrase too long for one breath and keeps playing it, and it makes a note speak late after a breath snatched in a short rest. Chords and out-of-range notes are reported, or adjusted in HUMAN mode.

- [#111](https://github.com/sandwichfarm/wubl/pull/111) [`b145111`](https://github.com/sandwichfarm/wubl/commit/b1451110a84d4c6fcc7fbd0a625994fd810d33cd) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **brass**, physically modelled brass, from a single distant horn to horn sections and a brass quintet. Each player is a lip reed coupled both ways to its bore. A fingering engine picks the valves, slide position and partial for every note, and a performer model tongues, slurs, changes valves and breathes. Dynamics open the harmonics from ppp to fff, and onsets range from air-led to immediate. Mutes and the horn player's hand act as loads on the bell. Sections divide chords by part order, blend in unison and stagger their breathing, and report what they inferred or could not play. Eleven factory models are included.

### Patch Changes

- [#113](https://github.com/sandwichfarm/wubl/pull/113) [`d662e1d`](https://github.com/sandwichfarm/wubl/commit/d662e1d5f0877cbecd07083bdcb7c5445175f6f3) Thanks [@dskvr](https://github.com/dskvr)! - Reference composition: *Where the River Widens* (`docs/instruments/river`), a song in D minor that plays all six living-instrument success tests together. Open it with FILE → Open. It uses only `piano`, `gut`, `skin`, `bow`, `breath` and `brass`, with no effects. It comes with an offline render (full range, and a 150 Hz small-speaker version), `check_performance` reports for every clip, and a listening checklist.
- Updated dependencies [[`0040e35`](https://github.com/sandwichfarm/wubl/commit/0040e358f22d03eaad737a8bca56883722bae6bc)]:
  - @wubl/protocol@0.20.0
  - @wubl/engine@0.20.0
  - @wubl/worklet@0.20.0
  - @wubl/host@0.20.0

## 0.19.0

### Minor Changes

- [#68](https://github.com/sandwichfarm/wubl/pull/68) [`45ad555`](https://github.com/sandwichfarm/wubl/commit/45ad55535d237110c90483db394e32b9381ce40d) Thanks [@dskvr](https://github.com/dskvr)! - ChatGPT plan connection (desktop app): sign in with ChatGPT and run the agent on your ChatGPT plan's usage, through OpenAI's Sign in with ChatGPT plan-usage route and the Responses API. It sits beside the API-key ChatGPT provider. The sign-in is encrypted with your keys and kept in a file only you can read; usage limits pause requests and link to ChatGPT's usage settings. Not available on wubl.one.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.19.0
  - @wubl/host@0.19.0
  - @wubl/protocol@0.19.0
  - @wubl/worklet@0.19.0

## 0.18.0

### Minor Changes

- [#118](https://github.com/sandwichfarm/wubl/pull/118) [`d5c351c`](https://github.com/sandwichfarm/wubl/commit/d5c351ceb99949d0a6cc5d90bbd5ee49dd3f5b68) Thanks [@dskvr](https://github.com/dskvr)! - Agent conversations can be exported and imported. The AGENT conversation list has IMPORT (one or more `.json` conversation files go into this project, each checked field by field and given a new id and this profile's connection) and EXPORT (every listed conversation in one file), beside ⋯ › Export as JSON, which now carries the token meters too. FILE › Export › Song file with agent conversations saves a `.wubl.zip` with `conversations.json` next to the project. Opening that file brings the conversations into the new project. The plain song file (⌘⇧S) still leaves them out. The agent's `project save` takes `with_conversations`.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.18.0
  - @wubl/host@0.18.0
  - @wubl/protocol@0.18.0
  - @wubl/worklet@0.18.0

## 0.17.0

### Patch Changes

- [#112](https://github.com/sandwichfarm/wubl/pull/112) [`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5) Thanks [@dskvr](https://github.com/dskvr)! - Protocol 0.5: Torus is no longer defined in the protocol. Its performance types and validators (`TorusBody`, `TorusScene`, `TorusCommand`, `validTorusPattern`, …) move out of `@wubl/protocol` into the Torus module (`@wubl/device-torus/performance`). The Torus-only `torus` render event becomes a generic `{ kind: 'data', data }` event whose payload the module defines and validates, and the SDK's `DeviceProcessor.torus()` hook becomes `data(data: unknown)`. Saved projects are unchanged.
- Updated dependencies [[`a72b394`](https://github.com/sandwichfarm/wubl/commit/a72b394c729e6c1cc0b475c2fb398ebec81c7eb5)]:
  - @wubl/protocol@0.17.0
  - @wubl/engine@0.17.0
  - @wubl/worklet@0.17.0
  - @wubl/host@0.17.0

## 0.16.1

### Patch Changes

- [#102](https://github.com/sandwichfarm/wubl/pull/102) [`1d93892`](https://github.com/sandwichfarm/wubl/commit/1d93892ea550c229d451ecbcda07597f2b038dc6) Thanks [@dskvr](https://github.com/dskvr)! - Freezing a track no longer fails with "a module stopped answering during the render (no block back for 5 s)" on renders slower than real time. A freeze now renders only the track and the tracks it hears as a sidechain, up to its last region plus a tail, instead of the whole song through every module. It waits for the track's modules after an unfreeze, retries a stall once, and can be cancelled from the FREEZING badge. A failed freeze answers with what failed: the module, the stage, how far it got, and whether the engine is whole again.
- Updated dependencies []:
  - @wubl/engine@0.16.1
  - @wubl/host@0.16.1
  - @wubl/protocol@0.16.1
  - @wubl/worklet@0.16.1

## 0.16.0

### Minor Changes

- [#98](https://github.com/sandwichfarm/wubl/pull/98) [`ca22a65`](https://github.com/sandwichfarm/wubl/commit/ca22a652bfce44a4802022675c28417c2d302ad6) Thanks [@dskvr](https://github.com/dskvr)! - A **.wubl.zip** now also carries the samples a song plays (with their names, licences and where they came from) and copies of the modules it loads by address, so it opens complete on another machine. Opening a song file keeps it as a new project in PROJECTS instead of writing over the open one. Drop a **.wubl.zip** or **.wubl.json** anywhere on the studio to open it, or use **FILE → Open song file…**. The agent's `project` tool opens song files from their bytes (`data`, base64) or a link (`url`) as well as JSON text, says what came in and what was skipped, and `save` returns the zip as base64.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.16.0
  - @wubl/host@0.16.0
  - @wubl/protocol@0.16.0
  - @wubl/worklet@0.16.0

## 0.15.0

### Minor Changes

- [#97](https://github.com/sandwichfarm/wubl/pull/97) [`9ab5b02`](https://github.com/sandwichfarm/wubl/commit/9ab5b023c27d6be412dc4b5b71a7c009bce73e9f) Thanks [@dskvr](https://github.com/dskvr)! - File management. The song on screen is always a project, and the FILE button shows its name and whether it is saved. FILE is reorganised into submenus: New project, New from (empty, demo, starter, a copy), Projects…, Recent, Project info…, Save version, Import and Export. ⌘S now saves a version; ⌘⇧S downloads the song file. PROJECTS (⌘O) is a manager with a sortable table (tags, bpm, key, length, tracks, versions), tag filters, the selected project's info and versions, and a PERSIST button for the browser's storage. Songs carry project info (`Project.meta`: authors, tags, about, created) that travels in song files, and PROJECT INFO (⌘⇧I) shows it next to what the song says about itself (bpm, length, tracks, modules…). Agents read and write it with the new project_info tool, which refuses song fields and the removal of authors; the musician can lock it with the `info` lock. Fixed: New, Demo song, Starter groove and opening a file used to overwrite the open project; each now starts a new project.

### Patch Changes

- Updated dependencies [[`9ab5b02`](https://github.com/sandwichfarm/wubl/commit/9ab5b023c27d6be412dc4b5b71a7c009bce73e9f)]:
  - @wubl/engine@0.15.0
  - @wubl/worklet@0.15.0
  - @wubl/host@0.15.0
  - @wubl/protocol@0.15.0

## 0.14.0

### Patch Changes

- [#96](https://github.com/sandwichfarm/wubl/pull/96) [`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2) Thanks [@dskvr](https://github.com/dskvr)! - Modules can declare factory presets in `hello.presets`. The field is optional and additive, so the protocol version does not change. The studio now lists them after INIT in PARAMS › PRESET, in BROWSER search, and in the agent `presets` tool. Before this, piano's twelve pianos, prism's patches and squash's LIGHT/MEDIUM/HEAVY lived only inside each module's own surface, so agents (and the PARAMS menu) saw nothing but INIT. Factory presets can't be overwritten. `checkHello` validates them: names must be upper case and unique, and every value must name a param and be in its range.
- Updated dependencies [[`3571602`](https://github.com/sandwichfarm/wubl/commit/3571602aa79b22745bace103690dcd19dc67d1e2)]:
  - @wubl/protocol@0.14.0
  - @wubl/engine@0.14.0
  - @wubl/worklet@0.14.0
  - @wubl/host@0.14.0

## 0.13.0

### Minor Changes

- [#80](https://github.com/sandwichfarm/wubl/pull/80) [`afef1fa`](https://github.com/sandwichfarm/wubl/commit/afef1fabaaf6f9d7459e2a5e3a29b3526114767c) Thanks [@dskvr](https://github.com/dskvr)! - New instrument: **piano**, a physically modelled acoustic piano from upright to concert grand. It has stiff, coupled waveguide strings and a nonlinear felt hammer, plus dampers, sustain (with half pedalling), sostenuto and una corda, sympathetic resonance, the soundboard, mechanical noises and microphone placement. Twelve factory pianos are included, and every nuance is an automatable parameter.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.13.0
  - @wubl/host@0.13.0
  - @wubl/protocol@0.13.0
  - @wubl/worklet@0.13.0

## 0.12.0

### Minor Changes

- [#81](https://github.com/sandwichfarm/wubl/pull/81) [`c3b5f9b`](https://github.com/sandwichfarm/wubl/commit/c3b5f9b85c199e2e89bb61279b3c04d5609ebe0d) Thanks [@dskvr](https://github.com/dskvr)! - Saving a song that uses modules written in the studio (by the agent or in the BENCH) now downloads a .wubl.zip holding the song and those modules, so it opens with them running on another machine or browser. Songs without such modules still save as .wubl.json. Opening accepts either file; a zip's modules are checked against their hashes, kept, and added to the LOAD list. SHARE downloads the zip for such songs, and the agent's project save does the same.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.12.0
  - @wubl/host@0.12.0
  - @wubl/protocol@0.12.0
  - @wubl/worklet@0.12.0

## 0.11.0

### Minor Changes

- [#62](https://github.com/sandwichfarm/wubl/pull/62) [`7a3d931`](https://github.com/sandwichfarm/wubl/commit/7a3d9312defaf9bac1e01241567897c5dfa3b20e) Thanks [@dskvr](https://github.com/dskvr)! - Objectives take explicit directions (increase, decrease, preserve, target, min, max, range) with tolerances, thresholds and weights, read through a canonical metric registry; module health with verified reloads and automatic recovery; stereo by band and by track; masking read over time; statistical CPU profiling; regression checks between module revisions; reuse of identical renders.

### Patch Changes

- [#77](https://github.com/sandwichfarm/wubl/pull/77) [`c803a04`](https://github.com/sandwichfarm/wubl/commit/c803a040606ece27fedf5abd81bf14d091f15528) Thanks [@dskvr](https://github.com/dskvr)! - Playback, freeze and renders no longer crash when a bus answers at once (a group or return with nothing to wait for, or whose effects are stopped): the cause of "can't access property size, waits.get(...) is undefined" and of sound stopping until a reload. A block that can't be dispatched is now a gap, not a dead engine. Offline renders no longer stop slow modules, recover stopped modules first, end at once naming any module that stops mid-render, report the modules they went without (including returns and the master chain) and never return audio with holes; modules that stop during a render restart when it ends. Freeze refuses to freeze a chain that rendered without one of its modules. A batch dry run checks freeze and flatten without rendering and refuses actions it can't undo. Sample metadata: tempo with a confidence, attack measured on the first hit (plus time to the loudest point), and search relevance on a stated 0..1 scale.
- Updated dependencies [[`c803a04`](https://github.com/sandwichfarm/wubl/commit/c803a040606ece27fedf5abd81bf14d091f15528), [`7a3d931`](https://github.com/sandwichfarm/wubl/commit/7a3d9312defaf9bac1e01241567897c5dfa3b20e)]:
  - @wubl/engine@0.11.0
  - @wubl/worklet@0.11.0
  - @wubl/host@0.11.0
  - @wubl/protocol@0.11.0

## 0.10.0

### Minor Changes

- [#76](https://github.com/sandwichfarm/wubl/pull/76) [`750ce9f`](https://github.com/sandwichfarm/wubl/commit/750ce9f906c901fe0033124653ec094a6d58f156) Thanks [@dskvr](https://github.com/dskvr)! - Sound commissioning (issue [#69](https://github.com/sandwichfarm/wubl/issues/69)): the agent (or the musician, in SAMPLES › GENERATE) can commission sounds it cannot make itself from a sound generator, then measure, audition (alone and in the song), refine, correct, adopt and map them onto a sampler. A new `sound` tool covers providers, estimate, commission, status, list, preview, analyse, validate, compare, refine, correct, adopt, map, cancel and reject. Generated candidates live in the sample store, hidden until adopted, with provenance kept through edits; nothing changes the song until a sound is mapped (one undoable step, or a new layer track that leaves the original untouched). Providers: wubl's own procedural generator (local, free, pitch-accurate), ElevenLabs sound effects and any server speaking the wubl sound server protocol, behind the musician's permissions, cost limits and approvals; an agent can never approve a paid request.

### Patch Changes

- [#74](https://github.com/sandwichfarm/wubl/pull/74) [`17dccdc`](https://github.com/sandwichfarm/wubl/commit/17dccdc21fcbf562167a0332a59b1d2cab3c237f) Thanks [@dskvr](https://github.com/dskvr)! - The agent sends spectrogram images and rendered audio only to models that take them. A model that refuses media (a text-only Ollama model answers 400 "model does not support multimodal requests") no longer ends the turn: the same request goes once more with a short text note in place of each attachment, the AGENT panel says so, and that model is not sent that kind again this session. Claude still gets images and a note instead of audio. A connection's new MEDIA setting (AUTO, TEXT, IMAGES, IMG+AUDIO) overrides the choice.
- Updated dependencies []:
  - @wubl/engine@0.10.0
  - @wubl/host@0.10.0
  - @wubl/protocol@0.10.0
  - @wubl/worklet@0.10.0

## 0.9.0

### Minor Changes

- [#65](https://github.com/sandwichfarm/wubl/pull/65) [`6431222`](https://github.com/sandwichfarm/wubl/commit/6431222795dd7a8cde4594795d5a603ba05a6404) Thanks [@dskvr](https://github.com/dskvr)! - COLLAB and AUTO now differ. In COLLAB every change the agent makes is a proposal: it plays at once and waits in the AGENT panel's PROPOSALS list, where the musician accepts or rejects each one (or all), auditions it A/B, and takes back the last decision with UNDO; the tracks it touches are highlighted, the agent stops and asks once 12 wait, and it hears what was decided in its next message and through the new `proposals` tool. In AUTO changes apply directly, the turn may run longer (100 steps), and a turn that changed the song without listening back is sent back once to render_preview and refine. Adds a real-model benchmark harness (`pnpm bench:models`, docs/real-models.md) that skips cleanly without provider keys.

- [#61](https://github.com/sandwichfarm/wubl/pull/61) [`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc) Thanks [@dskvr](https://github.com/dskvr)! - Mix tools: a high-pass, a low-pass and a stereo width on every track, group and return strip; a dry/wet MIX and a STEREO / MID / SIDE mode on every effect slot; latency compensation for modules that declare `latency` (frames) in their hello, shown as LAT on the strip and the card; and FLATTEN TO AUDIO, which turns a frozen track into a sampler track playing its frozen audio as one clip. The agent gets the same through `set_track` (`hpf_hz`, `lpf_hz`, `width`), `module` action `blend`, `track` action `flatten` and latency in `get_session`.

- [#66](https://github.com/sandwichfarm/wubl/pull/66) [`44e6533`](https://github.com/sandwichfarm/wubl/commit/44e65333bb7cf8c8c34493489e038f49c9d6b965) Thanks [@dskvr](https://github.com/dskvr)! - Production modules: fx-eq (8-band parametric and dynamic EQ with a curve), fx-comp (compressor with a 3-band mode), fx-saturate (oversampled tape, console and tube saturation), fx-transient (transient shaper), fx-imager (stereo width with mono below a frequency), fx-convolve (convolution reverb on synthetic rooms, halls and plates) and fx-limit (true-peak limiter with LUFS metering), bundled in the browser. fx-saturate and fx-limit declare their latency. The agent is told to use them before writing its own.

### Patch Changes

- Updated dependencies [[`f4a1927`](https://github.com/sandwichfarm/wubl/commit/f4a1927f09d308e42b0eed4543d0c307aa9ceadc)]:
  - @wubl/engine@0.9.0
  - @wubl/protocol@0.9.0
  - @wubl/worklet@0.9.0
  - @wubl/host@0.9.0

## 0.8.0

### Minor Changes

- [#60](https://github.com/sandwichfarm/wubl/pull/60) [`cfa0669`](https://github.com/sandwichfarm/wubl/commit/cfa0669455acb44adff1f354e27c63020338c622) Thanks [@dskvr](https://github.com/dskvr)! - A bigger DSP SDK for modules: biquads with their response, a ladder filter, all-passes, a Linkwitz–Riley crossover, envelope followers and a compressor curve, 2×/4× oversampling, an FFT, partitioned convolution with synthetic rooms, YIN pitch detection, Hermite sample playback, seeded granular playback, wavetables, tempo-synced LFOs and a plucked string. The workbench adds a polyphony and voice-stealing check, `compare_modules` (A/B at matched loudness) and `patch_module fork`.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.8.0
  - @wubl/host@0.8.0
  - @wubl/protocol@0.8.0
  - @wubl/worklet@0.8.0

## 0.7.1

### Patch Changes

- [#64](https://github.com/sandwichfarm/wubl/pull/64) [`12b503c`](https://github.com/sandwichfarm/wubl/commit/12b503cb213a808c19f141c4a3889f84e49e489e) Thanks [@dskvr](https://github.com/dskvr)! - A tidier mixer: every strip (tracks, groups, returns and the master) shares one row layout, so headers, effect chains, outputs, sends, pans, faders and mute/solo line up across the whole mixer. The chain and sends rows are as tall as the busiest strip needs, capped, and scroll past that. Names stay on one line with an ellipsis and scroll to their end while hovered, snapping back when the pointer leaves.
- Updated dependencies []:
  - @wubl/engine@0.7.1
  - @wubl/host@0.7.1
  - @wubl/protocol@0.7.1
  - @wubl/worklet@0.7.1

## 0.7.0

### Minor Changes

- [#63](https://github.com/sandwichfarm/wubl/pull/63) [`e422555`](https://github.com/sandwichfarm/wubl/commit/e422555b60aa77b15f0e093d1f35809be86fc0ed) Thanks [@dskvr](https://github.com/dskvr)! - RECORD view (5): see the input before you record, see where the take will land, choose start (now or with the song), count-in and length, then review the take (trim, play, open in WAVE, slice, discard). The microphone prompt and a blocked microphone now say what to do.

### Patch Changes

- Updated dependencies []:
  - @wubl/engine@0.7.0
  - @wubl/host@0.7.0
  - @wubl/protocol@0.7.0
  - @wubl/worklet@0.7.0

## 0.6.0

### Minor Changes

- [#54](https://github.com/sandwichfarm/wubl/pull/54) [`6f17c44`](https://github.com/sandwichfarm/wubl/commit/6f17c442affed119685cc90d3d0d0325ff5676af) Thanks [@dskvr](https://github.com/dskvr)! - Searchable, measured samples: pitch, category, character, tempo and key measured on import; search by words, filters and similarity; non-destructive edits; multisampling with velocity layers and round robin; a GRAIN mode on the sampler. An `objective` tool renders a baseline and measures each attempt against it.

### Patch Changes

- Updated dependencies [[`6f17c44`](https://github.com/sandwichfarm/wubl/commit/6f17c442affed119685cc90d3d0d0325ff5676af)]:
  - @wubl/engine@0.6.0
  - @wubl/worklet@0.6.0
  - @wubl/host@0.6.0
  - @wubl/protocol@0.6.0

## 0.5.0

### Minor Changes

- [#53](https://github.com/sandwichfarm/wubl/pull/53) [`afbed9a`](https://github.com/sandwichfarm/wubl/commit/afbed9ae494b7c85b84b1e2e7b0fc1260ee940ba) Thanks [@dskvr](https://github.com/dskvr)! - More room to produce: up to 32 tracks, group tracks (nestable) with their own effects, output routing into groups, up to 8 returns (A–H), up to 8 effects on every track, group, return and the master, volume, pan and send automation on the timeline, and freeze / unfreeze. The mixer's ring layout is now by capacity (32 tracks, 8 returns, the master), in the browser and the desktop app.

### Patch Changes

- Updated dependencies [[`afbed9a`](https://github.com/sandwichfarm/wubl/commit/afbed9ae494b7c85b84b1e2e7b0fc1260ee940ba)]:
  - @wubl/engine@0.5.0
  - @wubl/worklet@0.5.0
  - @wubl/host@0.5.0
  - @wubl/protocol@0.5.0

## 0.4.0

### Minor Changes

- [#52](https://github.com/sandwichfarm/wubl/pull/52) [`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a) Thanks [@dskvr](https://github.com/dskvr)! - A module workbench: agents (and the BENCH pane) can read a written module's source, patch it into a new version that replaces the old one on every track, and test, profile and analyse any module in quarantine. The tests check silence, DC offset, clicks, aliasing, tuning, frequency response, MIX 0, stability at parameter extremes, level, CPU, determinism and block-size invariance. Devices report their render time per block (`block.ms`).

### Patch Changes

- Updated dependencies [[`015f56a`](https://github.com/sandwichfarm/wubl/commit/015f56ab3f3c19e791b98d636c60735e4112f18a)]:
  - @wubl/protocol@0.4.0
  - @wubl/engine@0.4.0
  - @wubl/worklet@0.4.0
  - @wubl/host@0.4.0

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
