# Torus

Select a track, add **torus** from Instruments, then open **UI** on the device card or use the window button. Both views control the same stage. The first interaction with the stage unlocks audio.

- Drop a **Sphere**, **Prism** or **Cube** into the ring. Drag the ring to spin it. Drag a shape onto a triangle to pin a note and tap **Drop** to release it.
- Select a numbered shape to change its voice, size or volume. Tap its number again to mute it. The triangle slider sets the grid density. The three Chord buttons choose a single note, a minor third or a minor triad.
- Try **Presets → Aurora Vortex** for a seven-shape scene. Open **i → Advanced** to change concert pitch or drag the three EQ bands over the live spectrum.
- Save personal presets with the project. Click back into the studio to return keyboard focus to wubl.

[Watch the stage in wubl with stereo audio](../../docs/screenshots/torus.mp4)

![Aurora Vortex in the wubl device window](../../docs/screenshots/torus-stage.png)

## Record or program a loop

Select a Torus clip in **Groove**. Open **Steps** or **Tracker** in the bottom pane. Both edit the same sequence.

1. Choose a clip length of 1, 2, 4 or 8 bars. In **Steps**, click the Sphere lane on step 1, Prism on step 3 and Cube on step 5. Select the Cube and try **Voice** set to bass, **Size** at 1.3 and **Speed X** at 2.
2. Choose **Reset**, **Free** or **Once**. Open **Stage** and press **Launch**.
3. Press **REC** to launch an empty clip or overdub the playing clip. Play on the stage, then press **End Rec**. The first gesture on a populated stage saves its starting shapes at tick zero. Recording keeps the timing of your gestures. Natural motion between actions comes from the physics simulation.
4. In **Tracker**, select a row and edit **Tick** for fine timing. Step 1 starts at tick 0 and a sixteenth lasts 240 ticks. **Quant 1/16** snaps the entire performance to the grid. **Notes** switches to the pitched note tracker.

| Mode | What happens when the clip wraps |
| --- | --- |
| Reset | The simulation restarts. The same events at the same tempo reproduce the same motion. |
| Free | Bodies keep moving. Events repeat and each new entry gives an existing body another push. |
| Once | Bodies keep moving. The sequence of shape, snapshot and motion events plays only on the first pass. |

With **Once**, the editor shows **Motion only** after the first pass. Try switching a Sphere from Glass to Bell on the stage. It will keep the new voice across loop boundaries. Relaunch the clip to hear the original sequence again. Pitched notes still loop. On the timeline, each new region starts its own pass. Older versions of wubl open these clips in Free mode.

**Capture** inserts the current ring and all its shapes at the selected step. Select a snapshot member to edit its voice, size, volume, pin, mute, entry angles and velocity. Changing an angle replaces the saved position with a point on the ring. **Ring Setup** changes the starting conditions and **Motion** sets new ones partway through a loop.

Each shape has a **Target #** from 1 to 9. Use the same target on a later step to edit, pin, drop, mute, unmute or remove it. Shift-click stacks events in a cell. Click repeatedly to select each event or right-click to remove one. Shortening a clip trims events outside its new length.

[Watch the Steps, live overdub and Tracker demo with stereo audio](../../docs/screenshots/torus-seq.mp4)

![Playing a Torus clip with three timed entries](../../docs/screenshots/torus-seq-steps.png)

## How the integration works

The live stage uses [Max Infeld’s Music Torus Instrument at 7602b3c](https://github.com/maximusmaximus/music-torus-instrument/tree/7602b3c84a63983a956ba8748d6f7b8657f6b62f). The instrument includes the Three.js renderer, Rapier physics, note mapping, 15 voices, 20 presets, spatial processing, tuning and EQ. The device bundles its fonts, icons and WASM. The sandbox blocks connections. Pairing, remote control, URL sharing and server statistics are omitted.

The stage needs WebGL 2. Software renderers use a reduced resolution and frame rate to leave time for audio. Torus starts the visual simulation on first display and keeps the sound running when the window closes.

The stage feeds 48 kHz stereo from the final ceiling gain into wubl. The sandbox disallows worklets, so a ScriptProcessorNode copies blocks into a bounded buffer and emits silence to its own destination. The studio pulls those blocks through the track effects, mixer and master output.

Sequenced performances use a Rapier world clocked by the audio renderer at 120 Hz, independent of the display frame rate. Continuous stage gestures are sampled about every 80 ms and on release. The clip stores actions and starting conditions. Replaying a take can differ from the original live gesture, especially after changing tempo.

Playback and WAV export share a synchronous stereo renderer with Torus voice profiles, pitch mapping, spatial calculations and EQ. The live Web Audio reverb and dynamics can sound different. Ordinary pitched notes use the separate keyboard oscillator bank and have no moving shape. Export includes notes and recorded actions even with the window closed. Unrecorded live gestures stay out of the mix.

## Verification

Run the following from the workspace root with Chromium installed for Playwright.

```sh
pnpm vitest run devices/torus
pnpm build
node tests/e2e/torus.mjs
```

To compare the stereo graph against the linked upstream revision, pass a local checkout to `node tests/e2e/torus-parity.mjs /path/to/music-torus-instrument`. It renders the same chord through each voice in all three spatial modes using offline Web Audio.

The musical lattice follows [Áureo Puerta Carreño’s preprint](https://doi.org/10.5281/zenodo.24096984). [Xero Emoji](https://github.com/maximusmaximus/xeroemoji) by Max Infeld is used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The icon subset is bundled as SVG data. The embedded WASM loader follows the standalone Torus napplet.
