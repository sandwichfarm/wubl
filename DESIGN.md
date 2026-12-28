# wubl design philosophy

wubl is an instrument first and an app second. Think OP-1 × M8 × Live: one
loud surface, four encoders, a cursor that goes everywhere, and clips you
launch in time. The mockups are in `docs/mockups/`.

## Seven rules

1. **Time belongs to the shell.** One sample clock comes from the audio worklet or the native mixer. Every note, parameter change and launch carries a sample time. Nothing plays "on message arrival". A device renders the future it is asked for, and the mixer plays block `t0` at frame `t0`.
2. **Devices are guests.** They are sandboxed and nostr-agnostic. The shell opens one private standalone FLOW session per instance. Older HTML keeps its original callbacks through an adapter inside the sandbox. Only the shell can admit a device, authorize a capability or select an implementation. If a device crashes or stops answering, mark it **Stopped**. Silence that instrument or skip that effect and keep the song playing. The mixer clock runs independently of the guest. Compiled processors and restricted HTML scripts run in dedicated workers. Reviewed and historical frames can still share renderer time. A worker does not guarantee a separate OS process.
3. **The shell becomes the device.** Devices declare and the shell draws. A new instrument gets the same encoders, keys and health readout as every other one. A device paints pixels only on its own surface, and a device without one still gets a full page.
4. **Four encoders, four colours.** Blue, green, white and orange always sit on Q W E R, in that order. The colour tells you the position, never decoration. A page has at most four parameters.
5. **Loud, flat, fast.** A black ground and saturated colour, with no gradients and no shadows. Target 60 fps. During live playback, meters and transport visuals can step down to 30 or 15 updates per second under pressure. Restore the full rate as headroom returns. No main-thread task may take more than 8 ms (D1); hot widgets draw on canvas or as CSS transforms.
6. **Show the machine.** The horizon, live latency, underruns, FLOW rate and module health are always on screen, in the status bar. Musicians trust what they can see, and wubl says so when it is late.
7. **Same song, same bytes.** Rendering is deterministic: devices use seeded noise, and export uses the same devices and the same mixer math as playback.

## Visual language

| Token | Value | Use |
|---|---|---|
| ground | `#0A0A0C` | background |
| panel / card / cell | `#0F0F12` / `#16161B` / `#121216` | surfaces, darkest to lightest |
| line | `#22222A`, `#2A2A32` | 1px dividers |
| text / muted | `#EDEDF0` / `#9A9AA6` | contrast ≥ 4.5:1 on ground |
| encoders | `#3D7BFF` `#1FD18A` `#F4F4F4` `#FF6B1A` | Q W E R |
| track colours | orange, blue, green, purple, yellow, cyan, pink, white | one per track, which also colours its clips |
| health | green streaming · yellow starved · blue loading · pink stopped | device status dot |

Type: **Space Grotesk** for names, headings and prose, bold and tight.
**JetBrains Mono** for every number, key and value, with uppercase labels at
0.12em tracking. Both are bundled, so wubl works offline.

Clip states are distinct in shape as well as colour: empty is a hollow square,
stopped is an outlined clip, queued is a blinking dashed outline, and playing
is filled with a progress bar.

## Panes, views and layouts

wubl's layout is malleable too: every pane shows one of several **views of the same data**, and what a pane shows comes from you, from context, or from a saved layout.

| Pane | Views | AUTO (unpinned) follows |
|---|---|---|
| left | BROWSER | modules grouped by the kind they declare; LOAD at the foot |
| centre | GROOVE · TIMELINE · MIX · TRACKER (the scene tracker: every track of one scene) | pinned; `1 2 3 4` switch it |
| bottom | ROLL · STEPS · TRACKER · CHAIN · SURFACE · DECK (transport, Q volume · W pan · E R the module page, 8 launch + 8 stop pads) | the selected track's editor setting: voices → STEPS, otherwise ROLL, or a locked TRACKER |
| right | PARAMS · INSPECT · SURFACE | INSPECT when a timeline region is selected; else PARAMS when the track has a module, otherwise INSPECT |

- Every pane bar has a view picker, **○ AUTO / ● PIN**, **⤢** (maximise: the old full-screen device and clip views) and **—** (collapse to a rail).
- **Layouts** are saved pane states: COMPOSE (`⇧1`), TRACK (`⇧2`), ARRANGE (`⇧3`: TIMELINE, editor below, INSPECT), MIX + DECK (`⇧4`), MIX (`⇧5`), plus your own. They belong to the person, not the song.
- ROLL, STEPS and TRACKER are views of the same notes; the tracker packs notes into lanes so every note shows exactly once (lossless). A track can lock its editor.
- Panes fold as the window narrows: below 1280 px they slim down, and below 1100 px the browser becomes a rail.

## Interaction grammar

- **Keyboard first, never keyboard-only.** Every action has a key (press `?`, or `/` to find anything), and the mouse and touch work everywhere.
- **One focused pane,** marked by an orange line on its bar. Click a pane or press `` ` `` to move focus. Arrows, ENTER and BACKSPACE go to the focused pane; SPACE, Q W E R, `[ ] - =`, `1–4`, `⇧1–5`, `/` and `⌘Z` work everywhere.
- **The timeline, as in Live.** Each track plays its lane until a GROOVE launch takes it over (the lane dims and its header says GROOVE). **↩ BACK TO TIMELINE** hands every track back on the next launch quantum. Regions are placed clips: they play a slot's clip from a song position, for a length, at an offset into the clip, and loop it. The loop brace wraps the song position on the exact tick; the transport keeps counting, so launches and the metronome never jump. With ● armed, launches in GROOVE are written as regions and scene launches as markers. ● alone, with no launch, still only records notes into the playing clip.
- **Selection is shared.** The selected track, clip and module are the same in every pane, so panes stay in step.
- **Encoders:** hold Q/W/E/R and press ↑/↓, drag vertically, or scroll. SHIFT gives fine control and a double-click resets. The PARAMS rows the encoders turn are marked Q W E R.
- **Header values are chips:** drag ↕ or scroll to change, click to type, double-click to reset (BPM, swing, launch quantise, octave, velocity).
- **Play notes on the bottom rows** (tracker layout: Z row white keys, A row black keys). With **REC** on, live notes are recorded into the playing clip, and in a focused editor the Z row writes at the cursor (step entry).
- **Everything launches on the LAUNCH quantum** (1 bar by default), except live notes, which play at the next block (the live latency in the status bar).
- **Never say napplet.** To the musician, a sandboxed instrument or effect is a **module**; anything that fails the handshake is "not a wubl module".

## How the shell adapts to devices

| The device declares | The shell renders |
|---|---|
| `role: instrument` | a chain slot 0, the piano/keyboard input, a piano roll |
| `voices: [...]` | a step sequencer with one row per voice (notes 36+) |
| `noteFx: [...]` | choices in the tracker's FX column (alongside a per-note lock of any param) |
| `role: effect` | chain slots 1–2, audio routed through it |
| `params` + `pages` | encoders per page, value formatting, units and curves |
| `surface: {w,h}` | the device's sandboxed frame placed over the surface slot |
| no surface | a full parameter page drawn by the shell |
| `color` | the device title and surface border |

The device never learns about tracks, scenes, clips or the UI. It only hears
"render this block", and the shell decides everything else.
