# Testing Push 1, 2 and 3

Start with the [player guide](../site/guide/guides/ableton-push.md) for controls and the [wire reference](push-protocol.md) for message layouts. All three virtual models are available in the shipping studio under **MIDI → PUSH 1 / 2 / 3**. A physical unit, Ableton Live and a MIDI loopback utility are all optional.

## Run the checks

From the repository root with the project's Node and pnpm versions installed, run

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm test:push
```

This builds the studio, runs the controller and sampler tests, then opens the production build in headless Chromium. If port 4317 is busy, set `WUBL_PORT` to a free port. After a build, `node tests/e2e/push.mjs` reruns just the browser scenarios. Playwright uses a fresh browser context per scenario, a starter song and Chromium's synthetic microphone. It saves screenshots and the decoded USB frames in `test-results/push/`. The **site** job uploads that directory as **push-evidence**.

For the separate OS MIDI test on macOS or Linux, install the [desktop build prerequisites](native/README.md), including Rust. Linux needs a running ALSA sequencer.

```sh
pnpm desktop:build
node apps/desktop/test/push.mjs
```

The **macOS** desktop CI job also runs this test with `--unpacked` against the extracted archive. Its evidence lives in `test-results/native/push/` alongside the desktop checks. The three JSON files contain the test's MIDI packets and simulated replies. The PNGs show the packaged studio connected to those temporary ports. The fixture opens a uniquely named virtual controller and a separate keyboard, selects only its test endpoints and closes them after each run.

## Testing strategy

| Layer | Real code exercised | Test boundary |
| --- | --- | --- |
| [Protocol and display](../apps/studio/test/push-protocol.test.ts) | Three MIDI maps, MPE member routing, light changes, LCD rows, identity, pad mode, brightness, BGR565 and transfer sequencing | Literal message fixtures, fake USB transfers and timers |
| [Surface](../apps/studio/test/push-surface.test.ts) | Session, Note, Capture, jog, mixer, module, automation and editing gestures, including track 64 and scene 16 | Starter project, call log and clock under test control |
| [Browser](../tests/e2e/push.mjs) | Production Studio, UI, real modules, AudioWorklet, scheduler, history, sample storage and both playback paths | [Independent Web MIDI and USB fixture](../tests/e2e/push-ports.mjs), synthetic audio input |
| [Desktop](../apps/desktop/test/push.mjs) | Packaged Electron app, native audio process, MIDI permissions, port ownership and outbound traffic | [Virtual OS endpoints](../apps/desktop/audio/examples/virtual_push.rs), scripted dialogs and a note log |
| Physical follow-up | Firmware, power, driver behavior, timing and controls under a player's hands | Requires the corresponding Push and host OS |

[push2-python has a browser simulator](https://github.com/ffont/push2-python#using-the-simulator) for applications using its Python API. Its documentation lists limitations for fast messages, pressure and the strip. wubl tests all three generations through its own browser and desktop interfaces. The virtual panel sends regular MIDI bytes to the same parser used by hardware. The browser fixture independently supplies device input and decodes output, so a bug shared by the panel and parser cannot be the only oracle.

## Review rubric

Use a fresh starter song for each row. Mark a row **pass** only when all listed outcomes occur. Record the first failed action, model, OS, browser or app version and a screenshot for any **fail**. Leave unavailable hardware checks **unverified**.

| Exercise | Pass criteria |
| --- | --- |
| Deny MIDI and open each virtual model | All show 64 pads. Each launches a scene and updates the song without sending to an external MIDI port. |
| Play the second scene and stop | Four clips play together. The master meter moves, four pads turn green, and Play stops transport. |
| Choose a melodic track, press Note, hold two pads and cancel | Both pitches sound. Each gets one matching release. Changing tracks, closing the panel or unplugging the controller leaves no hanging note. |
| Select the kit, press Note and toggle step 2 | One kick appears in STEPS. Undo removes it. Shift + Note exposes 16 velocities. The chosen grid and velocity survive recording. |
| Adjust the mixer, select Device and turn an encoder | Both the displayed value and the studio parameter change. Undo restores the edit. A held modifier does not also perform a tap. |
| Touch an encoder with Automate, then repeat with Shift | First the correct lane opens without editing. Only the second gesture writes a point at the cue. Undo and redo round-trip the full project. |
| Record into an empty track and slice the take | The saved audio contains a signal. Slicing requires Shift, the pads select the intended samples, and undo restores the intact take. |
| Pair, unplug and reconnect | Only the selected output receives feedback. A second keyboard stays playable. Reconnection repaints all pads. A conflicting port change stops feedback. |
| Play a chord on virtual Push 3 | [Three simultaneous pointers](../tests/e2e/push3.mjs) bend two notes in opposite directions. The third stays centred. Capture creates a new clip with all three pitches. Undo restores the project. |
| Press **3D** on each virtual model | [Every flat control](../tests/e2e/push3d.mjs) can be reached on the 3D model. A scene launches, encoders turn and press, and a turned model still bends one semitone per pad. Leaving 3D releases held notes. |
| Pair Push 3 with Live, User and External endpoints present | The other controller port cannot double-trigger notes. External stays playable. An incorrect identity stops pairing before the first mode change. |
| Enable MPE and disconnect | An explicit change is followed by a readback. Normal disconnect restores the reported pad mode. With no initial reply the button stays hidden. |
| Refuse USB or interrupt a frame | MIDI keeps working. The display releases its interface. A successful frame decodes to all 960 × 160 preview pixels after color quantization with blank row padding. |

## Checks that require hardware

- **All models** — Verify real port names, pad orientation, play and record colors, encoder direction, touch, sustain, the velocity strip, rapid rolls and aftertouch during Repeat. Compare Live and User ports, then power-cycle while holding a note. Reopen the other music app after disconnecting to check the handoff.
- **Push 1** — Check all four LCD rows, the eight parameter columns, the two button rows and bright versus dim button states. Refuse SysEx once to check the MIDI-only path.
- **Push 2 and 3** — Check the reported firmware, USB chooser, orientation, colors and static image after at least five seconds. Repeat with bus power and external power. Unplug during a parameter sweep. Verify that a nonzero brightness stays unchanged.
- **Push 3** — Check Live and User mode on a Control Mode unit, including the third External port with a keyboard attached. Compare the jog wheel, both clickable knobs, both Session buttons and Lock with the panel. Slide, bend and press individual notes on Poly. Verify the previous pad setting after disconnect, then repeat with MIDI-only permission.
- **Timing** — Check long takes, dense chords and Repeat across tempo changes and when the app is in the background. Repeat uses renderer timers. Browsers can throttle background timers. Keep the studio in the foreground for performance.

## Visual evidence

The screenshots use the running studio. The desktop images show a Core MIDI test port. USB images come from decoding captured transfers. Physical display, pad response and LED appearance remain unverified.

### Push 3

![Scene two playing across four tracks in Groove and on the virtual Push 3](screenshots/push3-session.png)

![Three fingers on virtual Push 3 with pitch, slide and pressure feedback](screenshots/push3-mpe.png)

![Packaged wubl on a Core MIDI Push 3 test port with scene three selected by jog wheel](screenshots/push3-coremidi.png)

![Decoded Push 3 USB payload showing live expression on C4 and the Poly device controls](screenshots/push3-usb.png)

### Push 1 and 2

![A scene playing in Groove and on the virtual Push 2](screenshots/push2-session.png)

![The recorded take cut into eight slices with slice 2 selected on Push and edited in STEPS](screenshots/push2-slices.png)

![Packaged wubl connected to a Core MIDI Push 1 test port with LCD feedback](screenshots/push1-coremidi.png)

![The decoded 960 by 160 Push 2 device page with the poly instrument and filter](screenshots/push2-usb.png)
