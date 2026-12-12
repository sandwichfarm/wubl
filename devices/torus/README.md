# Torus

Select a track, add **torus** from Instruments, then open **UI** on the device card or use the window button. Both views control the same stage. The first interaction with the stage unlocks audio.

- Drop a **Sphere**, **Prism** or **Cube** into the ring. Drag the ring to spin it. Drag a shape onto a triangle to pin a note and tap **Drop** to release it.
- Select a numbered shape to change its voice, size or volume. Tap its number again to mute it. The triangle slider sets the grid density. The three Chord buttons choose a single note, a minor third or a minor triad.
- Try **Presets → Aurora Vortex** for a seven-shape scene. Open **i → Advanced** to change concert pitch or drag the three EQ bands over the live spectrum.
- Save personal presets with the project. Click back into the studio to return keyboard focus to Wubl.

[Watch the stage in Wubl with stereo audio](../../docs/screenshots/torus.mp4)

![Aurora Vortex in the Wubl device window](../../docs/screenshots/torus-stage.png)

## How the integration works

The live stage uses [Max Infeld’s Music Torus Instrument at 7602b3c](https://github.com/maximusmaximus/music-torus-instrument/tree/7602b3c84a63983a956ba8748d6f7b8657f6b62f). The instrument includes the Three.js renderer, Rapier physics, note mapping, 15 voices, 20 presets, spatial processing, tuning and EQ. The device bundles its fonts, icons and WASM. The sandbox blocks connections. Pairing, remote control, URL sharing and server statistics are omitted.

The stage needs WebGL 2. Software renderers use a reduced resolution and frame rate to leave time for audio. Torus starts the visual simulation on first display and keeps the sound running when the window closes.

The stage feeds 48 kHz stereo from the final ceiling gain into Wubl. The sandbox disallows worklets, so a ScriptProcessorNode copies blocks into a bounded buffer and emits silence to its own destination. The studio pulls those blocks through the track effects, mixer and master output.

Clips and Wubl keyboard notes use a separate sample-scheduled oscillator bank built from the same voice profiles and concert pitch. They have no moving shape. WAV export includes these notes and excludes live stage gestures, like other live inputs.

## Verification

Run the following from the workspace root with Chromium installed for Playwright.

```sh
pnpm vitest run devices/torus
pnpm build
node tests/e2e/torus.mjs
```

To compare the stereo graph against the linked upstream revision, pass a local checkout to `node tests/e2e/torus-parity.mjs /path/to/music-torus-instrument`. It renders the same chord through each voice in all three spatial modes using offline Web Audio.

The musical lattice follows [Áureo Puerta Carreño’s preprint](https://doi.org/10.5281/zenodo.24096984). [Xero Emoji](https://github.com/maximusmaximus/xeroemoji) by Max Infeld is used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The icon subset is bundled as SVG data. The embedded WASM loader follows the standalone Torus napplet.
