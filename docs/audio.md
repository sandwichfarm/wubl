# Audio in wubl

wubl plays recorded sound as well as notes. You can import a sample, cut it into slices, stretch it to the song
tempo, record a take from the microphone, and bounce any clip, scene row or loop to a new audio clip. An audio
clip is an ordinary clip on a track whose instrument is the bundled **sampler** module: its notes pick which part
of the sample plays. Export and playback stay identical, because the sampler renders through the same path as
every other module.

The sample's bytes never go into the project file, the undo history or local storage. Clips refer to a sample by
its content address (`sha256:…`), and the bytes live once in this browser's IndexedDB (`wubl-samples`).

## Import a sample

![The SAMPLES list in the BROWSER and the WAVE editor](screenshots/audio-import.png)

- Drop a WAV, AIFF, FLAC, MP3 or OGG file on a GROOVE cell, a TIMELINE lane or the BROWSER. **FILE › Import
  sample…** (**⌘I**) opens a file picker for the selected cell. A file dropped on a lane goes into the track's
  first empty slot and is placed on the timeline at the bar under the pointer. Several files dropped on a cell
  fill the cells below it.
- The file is decoded and resampled to 48 kHz stereo, stored once, and placed as an audio clip. Its length in
  bars comes from a tempo guess.
- If the track has no instrument, a sampler is added. A track with another instrument gets a sampler instead
  only if none of its clips hold notes. Otherwise the clip goes to the next empty track, or the import is
  refused with a message.
- The BROWSER's **SAMPLES** list shows each sample's name and length, and the space used out of 256 MB. Drag a
  sample onto a cell to make a clip from it. Right-click a sample for **Put in TRACK · slot n**, **Import
  sample…** and **Delete**. Delete is refused while a clip uses the sample.

Limits: one sample can be at most 10 minutes long, and all samples together (stretched copies included) at most
256 MB.

## WAVE

![WAVE with eight slices](screenshots/audio-wave.png)

Selecting an audio clip opens the **WAVE** editor below (when the bottom pane is on AUTO).

- Drag the orange edges to trim the region, or drag inside it to shift the region through the sample. Each drag
  is one undo step.
- **GAIN** sets the clip gain. **REVERSE** plays the region backwards. **NORMALISE** sets the region's peak to
  0 dBFS through the clip gain.
- **WARP OFF | BEATS** and **SOURCE** (the sample's own tempo, with ×2 and ÷2) control time-stretching. See
  below.
- **SLICE OFF | TRANSIENTS | 1/4 | 1/8 | 1/16** previews slice markers in yellow without changing anything. The
  preview follows the region when you trim. **SLICE → STEPS** commits the slices.

## Slices in STEPS

![STEPS with one row per slice](screenshots/audio-steps.png)

**SLICE → STEPS** cuts the region at the markers and replaces the clip's notes with one note per slice: slice
*n* plays on note 36 + *n* − 1, at the position it had in the sample. STEPS then shows one row per slice,
labelled `SLICE n · note`, so you can reprogram the pattern. ROLL and TRACKER edit the same notes. Picking OFF
on a sliced clip unslices it. TRANSIENTS finds up to 16 slices. A grid mode cuts each bar of the clip into
quarters, eighths or sixteenths.

Without slices, the clip's notes play the whole region, transposed by the note's distance from C4 (60).

## Warp and stretch

![INSPECT's AUDIO section for a warped clip](screenshots/audio-inspect.png)

With **WARP BEATS**, a clip whose source tempo differs from the song tempo plays a time-stretched copy rendered
for the song tempo. The stretch (WSOLA) runs in a worker, off the audio thread. Until it is ready the clip plays
its source, and the status reads `rendering`, then `ready`. Changing the song tempo or the source tempo renders a
new copy. Ratios beyond 4× either way are refused. A warped clip's length in bars follows the song tempo, and
sliced clips get their notes regenerated.

INSPECT has an **AUDIO** section for the selected audio clip: the sample id and length, start and length, gain,
slices, WARP, SOURCE BPM, the stretch status, and a **BOUNCE** button.

## Record a take

![A take recording, with the status bar](screenshots/audio-record.png)

1. Arm a track: **⇧R** toggles arm on the selected track, or right-click a track header or a cell › **Arm for
   recording**. Arming asks for the microphone. The track header shows **● ARM**.
2. Turn on **●** (REC) and launch an empty cell on the armed track (click it or press ENTER). **FILE › Record a
   take** does the same for the selected cell.
3. Recording starts at the next launch quantum. If the transport is stopped, it starts the transport and records
   from its first frame. The cell turns pink and shows `● REC m:ss`. The status bar shows `IN ● <level> · TAKE
   m:ss`.
4. Launch the cell (or any cell on that track) again, or stop, to end the take at the next quantum. The take
   becomes an audio clip named `TAKE n`, in whole bars at the song tempo, with a sampler added if the track needs
   one. If the transport is playing, the new clip is launched so it loops.

## Bounce to audio

![The bounce dialog](screenshots/audio-bounce.png)

Right-click a clip or a track › **Bounce to audio…**, or press **⌘B**.

- **WHAT:** the clip, the scene row, or the timeline loop.
- **TRACK:** the track the dialog opened on, or EVERY TRACK for the mix.
- **TAP:** POST-FX (the track's chain output) or POST-FADER (mute, solo, volume and pan count).
- **TAIL:** 0, 1 or 2 bars, kept in the sample after the clip's bars so reverb and delay tails ring out.
- **INTO:** an empty slot. By default this is the first empty track in the same row.

The bounce uses the same offline renderer as EXPORT, so it sounds identical. The result becomes an audio clip in
the chosen slot, with a sampler added there if needed. It is one undo step.

## Agent tools

The agent (see [agent.md](agent.md)) has the same workflows. Every call is one undo step:

| Tool · action | Does |
|---|---|
| `sample` · `import` | import from base64 bytes or an http(s) URL (the server must allow CORS) into a track and slot |
| `sample` · `list` | samples with length, size and which clips use them, plus used and budget MB |
| `sample` · `delete` | delete by id, id prefix or name; refused while in use |
| `sample` · `slice` | slice a clip by transients, a grid or a count, and return the notes |
| `sample` · `stretch` | turn warp on and wait for the stretched copy |
| `clip` · `audio` | place a stored sample, trim, gain, reverse, source bpm, warp |
| `track` · `bounce` | bounce a clip, scene row or loop into a slot |
| `record` · `arm` / `disarm` / `start` / `stop` | arm a track (the browser asks the person for the microphone) and record a take |

`read_clip` reports the audio fields of an audio clip, and `layout` accepts `bottom: 'wave'`.

## Keys

| Key | Does |
|---|---|
| **⌘I** | Import a sample into the selected slot |
| **⌘B** | Bounce to audio |
| **⇧R** | Arm or disarm the selected track |
| **●** then launch an empty cell | Record a take on the armed track |
| WAVE: drag edges · drag inside | Trim the region · shift it |

## For module authors: protocol 0.4

Protocol 0.4 adds samples. It is backward compatible: a device that does not declare `samples` never receives
any of the messages below.

- `hello.samples?: true` says the device plays samples. Any other value fails `checkHello`.
- `sample.load {id, frames, pcm}` (shell → device): `pcm` is a `Float32Array` of interleaved stereo at the
  configured sample rate, `frames` long. The shell sends each sample a track's clips use (source and stretched
  copies) once per device instance, before any render that needs it, and again after the device reloads.
- `sample.drop {id}` (shell → device): the device may forget the sample.
- Render event `{t, kind: 'zone', note, sample, start, frames, semis, gain, reverse?}`: which part of a loaded
  sample the note-on of `note` at the same `t` plays. It is always sent right before that `on`. `start` and
  `frames` are frames of the sample, `semis` is the transposition and `gain` is linear.

With `@wubl/device`, set `samples: true` in the definition. `create({ sampleRate, blockFrames, samples })` then
gets every loaded sample by id, and the processor's `zone(note, zone, pcm)` is called for each zone event, with
`pcm` null if the sample is missing. The SDK keeps samples across reconfigure, ignores a second load of the same
id, and holds at most 32M frames (about 256 MB). The bundled `devices/sampler` is the reference.

Samples travel over the device's channel today. NAP-RESOURCE is the planned route for delivering sample bytes to
modules, especially remote samples.

## Known gaps

- A take's input latency is not compensated, and a tempo change during a take is not followed.
- A bounce, like an export, stops live playback.
- Deleting a sample checks only the current project. Undoing back to a clip whose sample was deleted plays
  silence. A project opened on another machine has no samples and plays silence too (the console warns).
- Not built yet: the record popover from the mockups (input, channels, count-in, monitor), INSPECT's SAVE AS
  SAMPLE, the DRY bounce tap, the slices picker beside STEPS, click a slice row to hear it, and a notice when a
  tempo change re-stretches clips. WAVE draws the waveform unreversed (with a REVERSED tag) and shows the source
  rather than the stretched copy.
- `clip.launch` and `transport.launch_clip` don't start a take on an armed track. Agents use `record start`.

## Tests

`node tests/e2e/audio.mjs` (headless, part of `pnpm test:e2e`) imports through the store, the file picker and a
file drop, checks that the sampler received the sample and that the track renders non-silent, slices into STEPS,
warps, bounces a synth, records a take from Chromium's fake microphone, and calls every agent audio tool.
`node tests/e2e/screenshots-audio.mjs` writes the screenshots above.
