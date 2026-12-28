---
title: "How wubl keeps time"
description: "Why launches land on the bar, why live notes have a small delay, what the horizon is, and why an export sounds exactly like playback."
---

# How wubl keeps time

wubl has one clock, and everything in the studio is placed on it. This page explains how that clock works, and why it makes launches tight, exports exact and a crashed module harmless.

## One clock for everything

The clock counts audio samples. On the web, the browser's audio engine drives it, and in the desktop app the native engine does. Every note, every parameter change and every launch is stamped with the sample it belongs to before it plays. Nothing plays "when the message arrives".

Musical time sits on top of that clock. A bar is four beats, a beat is four sixteenths, and the tempo (**BPM**) sets how many samples each one takes. **POS** in the header shows the song position as bar, beat and sixteenth: 005.3.1 is bar 5, beat 3, the first sixteenth.

## Why launches land on the bar

When you launch a clip while the song plays, wubl doesn't start it at once. It waits for the next **launch quantum**, set by the **LAUNCH** chip in the header: 1 BAR unless you change it. Until then the clip blinks. Then it starts exactly on the boundary, on the same sample as the beat.

![Diagram: four bars on a line. A click in the middle of bar 2 is marked; the clip waits until the start of bar 3, then plays from exactly that boundary.](/img/time-launch.svg)

This is why you can launch clips by hand and still stay in time. It doesn't matter when in the bar you click.

Scene launches and hand-backs to the timeline follow the same rule. Live notes are the exception: see below.

## Why modules render ahead

A module doesn't make its sound at the moment you hear it. The studio asks each one, a little ahead of time, to render the next short block of audio, and plays each block exactly when its time comes. How far ahead it asks is the **horizon**, shown in the status bar.

![Diagram: a module's audio as a row of blocks. Blocks left of NOW have played; blocks between NOW and the horizon are rendered and waiting; blocks past the horizon have not been asked for yet.](/img/time-horizon.svg)

- **AUTO** adapts the horizon to how the machine is coping.
- **SAFE 150** fixes it at 150 ms, for a busy machine.
- **TIGHT 20** fixes it at 20 ms, which leaves modules less time to render.

Click the button next to **HORIZON** to switch.

## Why live notes have a small delay

A note you play on the keyboard can't be known in advance, so it plays at the next block instead of on the launch quantum. The status bar's **LIVE** shows that delay in milliseconds.

## What XRUN means

If a module's audio isn't ready by the time it has to play, that moment plays late or silent. **XRUN** in the status bar counts these. It stays at 0, in green, while everything keeps up. If it climbs, try **SAFE 150**, or remove a heavy module. In MIX, a track whose audio arrived late shows a count under its fader.

## Why a crashed module can't stop the song

The mixer keeps its own clock. A late module can miss its chance to play a block. If the module crashes or stops answering, the studio closes it and marks it **Stopped**. A stopped instrument falls silent. The studio skips a stopped effect. **RELOAD** starts the module again.

A module that draws its own screen can slow down the studio and other modules if it hangs. During ordinary playback the studio allows about a second and a half for an outstanding reply. It allows more time while modules load.

## The loop wraps on the exact tick

When the timeline's loop is on, the song position jumps from the end of the brace back to its start on the exact tick. The transport keeps counting underneath, so launches and the metronome never skip a beat across the wrap.

## Tempo changes

Tempo points on the TIMELINE change the tempo, at once or in a ramp of sixteenth steps. They apply while the timeline plays. When you play from GROOVE, the **BPM** chip sets the tempo. See [Automate tempo, parameters and scenes](/guides/automation-and-follow-actions).

## Swing

**SWING** pushes every second sixteenth late, by up to half a sixteenth at 100 %. It applies to the whole song.

## Same song, same file

Export uses the same modules, the same clock and the same mixer as playback, and modules use seeded noise rather than true randomness. So an export sounds like what you heard, and exporting the same song twice gives the same file, byte for byte.

## Related

- [Tour of the studio](/start/tour) shows where the status bar is.
- [Clips and scenes](/guides/clips-and-scenes) covers the launch quantum in practice.
