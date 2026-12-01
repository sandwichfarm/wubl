# wubl design philosophy

wubl is an instrument first and an app second. Think OP-1 × M8 × Live: one
loud surface, four encoders, a cursor that goes everywhere, and clips you
launch in time. The mockups are in `docs/mockups/`.

## Seven rules

1. **Time belongs to the shell.** There is one sample clock, the worklet's. Every note, parameter change and launch carries a sample time. Nothing plays "on message arrival". A device renders the future it is asked for, and the mixer plays block `t0` at frame `t0`.
2. **Devices are guests.** They are sandboxed, nostr-agnostic and speak only NAP-INC. A crashed or silent device is marked **Stopped** and its track is muted, but the song keeps going. A guest can never stall the host's clock. Today every device frame shares one renderer process, so a device that *hangs* starves the others until the watchdog stops it (about 1.5 s); per-device isolation is on the roadmap.
3. **The shell becomes the device.** Devices declare and the shell draws. A new instrument gets the same encoders, keys and health readout as every other one. A device paints pixels only on its own surface, and a device without one still gets a full page.
4. **Four encoders, four colours.** Blue, green, white and orange always sit on Q W E R, in that order. The colour tells you the position, never decoration. A page has at most four parameters.
5. **Loud, flat, fast.** A black ground and saturated colour, with no gradients and no shadows. Animations run at 60 fps or don't ship. No main-thread task may take more than 8 ms (D1); hot widgets draw on canvas or as CSS transforms.
6. **Show the machine.** The horizon, live latency, underruns, INC rate and device health are always on screen. Musicians trust what they can see, and wubl says so when it is late.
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

## Interaction grammar

- **Keyboard first, never keyboard-only.** Every action has a key (press `?`), and the mouse and touch work everywhere.
- **One cursor.** Arrows move it through the session grid, steps and the piano roll. ENTER acts on the cell under it (launches a clip, or creates one in an empty slot).
- **Views are numbers:** `1` Session, `2` Device, `3` Clip, `4` Mix. ESC always returns to Session.
- **Encoders:** hold Q/W/E/R and press ↑/↓, drag vertically, or scroll. SHIFT gives fine control and a double-click resets.
- **Play notes on the bottom rows** (tracker layout: Z row white keys, A row black keys). `[ ]` changes octave and `- =` changes velocity.
- **Everything quantises to the bar,** except live notes, which play at the next block (the live latency shown in the top bar).

## How the shell adapts to devices

| The device declares | The shell renders |
|---|---|
| `role: instrument` | a chain slot 0, the piano/keyboard input, a piano roll |
| `voices: [...]` | a step sequencer with one row per voice (notes 36+) |
| `role: effect` | chain slots 1–2, audio routed through it |
| `params` + `pages` | encoders per page, value formatting, units and curves |
| `surface: {w,h}` | the device's sandboxed frame placed over the surface slot |
| no surface | a full parameter page drawn by the shell |
| `color` | the device title and surface border |

The device never learns about tracks, scenes, clips or the UI. It only hears
"render this block", and the shell decides everything else.
