---
title: "Clips and scenes"
description: "Make, launch, stop, rename, copy and move clips and scenes in GROOVE, and choose how long a launch waits before it starts."
---

# Clips and scenes

GROOVE is where you jam. Each column is a track and each row is a scene. A slot holds one clip, and launching a clip loops it on its track until you stop it or launch another. This page shows you how to work with clips and scenes there.

Press **1** to open GROOVE in the centre pane. Each instrument track has 16 slots, one for each scene. A song can have up to 64 tracks, including groups.

## Make a clip

Select an empty slot with the arrow keys or a click, then do one of these:

- Press **ENTER**.
- Double-click the slot. This also opens the clip in the editor below.
- Right-click it and choose **New clip**.

A new clip is one bar long and named after its row and track, for example A1 or C3. The track needs an instrument to make a sound. If it has none, click one in the BROWSER first.

## Launch and stop clips

- Click a clip, or select it and press **ENTER**, to launch it. If the song is stopped, it starts.
- Click or press **ENTER** on a playing clip to stop it.
- Click the **■** under a column to stop that track's clip.
- Click **■ STOP ALL** under the grid, or the stop button in the header, to stop every clip.
- Press **SPACE** to stop the transport. Every clip stops with it.

[![GROOVE with the demo song: eight track columns (DRUMS, BASS, KEYS, PIANO, PAD, ARP, LEAD, DUST) and eight scene rows from INTRO to OUTRO. The VERSE row is playing, its clips filled in colour, with a stop square under each column and STOP ALL at the end.](/img/groove-grid.webp)](/img/groove-grid.webp)

*GROOVE: playing clips are filled; the scene buttons are on the right.*

While the song plays, a launch waits for the launch quantum before it starts. Until then the clip shows a blinking dashed outline. A playing clip is filled and shows a progress bar.

## Set how long a launch waits

The **LAUNCH** chip in the header sets the launch quantum: 1/16, 1/4, 1 BAR, 2 BARS or 4 BARS. Click it to cycle through them, or drag or scroll over it. Double-click it to go back to 1 BAR.

Live notes you play on the keyboard don't wait. They play straight away.

## Launch a scene

A scene is a row. Launching it launches the clip in that row on every track at once.

- Click the scene button at the end of the row.
- Or select any slot in the row and press **⇧ENTER**.

Tracks with an empty slot in that row stop. This is how you switch from one section of a song to the next.

## Set a clip's length and meter

Enter a whole number from 1 to 256 in **BARS** to the left of the editor. Set **METER** on the same strip to give the clip its own grid. For example, enter `6/8` or group seven eighth notes as `2+2+3/8`. The song's meter stays the same.

For common lengths, use the 1, 2, 4 or 8 bar buttons on that strip or under **CLIP** in **INSPECT**. Right-click a clip for more presets up to 64 bars in the **Length** row.

## Rename clips, tracks and scenes

- **Track:** double-click its header, or select it and press **F2**.
- **Scene:** double-click the scene button.
- **Clip:** right-click it and choose **Rename**, or type a new name in **INSPECT**.

Press **ENTER** to keep the new name, or **ESC** to cancel.

## Copy, move and delete

| To | Do |
|---|---|
| Duplicate a clip into the next empty slot below | **⌘D** |
| Copy, cut or paste a clip | **⌘C**, **⌘X**, **⌘V** |
| Move a clip | Drag it onto another slot. If that slot is full, the two swap. |
| Copy a clip to another slot | **⌥-drag** it |
| Delete a clip | **BACKSPACE** |
| Move or copy a scene | Drag its scene button onto another row, or **⌥-drag** to copy |
| Move or copy a track | Drag its header onto another track, or **⌥-drag** to copy |

Press **ESC** during a drag to cancel it. **⌘Z** undoes any of these.

## Use the menus

Right-click for everything else:

![The right-click menu of the clip WALK on BASS: Launch, Edit, Rename, Duplicate, Copy, Cut, Paste over it, Length 1 2 4 8, Place on timeline at the cue, Bounce to audio…, Arm for recording and Delete, each with its key.](/img/groove-clip-menu.webp)

- **A clip:** Launch, Edit, Rename, Duplicate, Copy, Cut, Paste over it, Length, Place on timeline at the cue, and Delete.
- **A scene button:** Launch, Rename, Duplicate scene, Insert empty scene below, Place on timeline at the cue, the follow action, and Delete scene. A follow action launches another scene after a number of bars. See [Automate tempo, parameters and scenes](/guides/automation-and-follow-actions#make-scenes-follow-each-other).
- **A track header:** Rename, Colour, Duplicate track, Mute, Solo, Editor, Show automation, Show all automation, Stop its clip and Clear track.

## Related

- [Write notes](/guides/write-notes) into a clip.
- [Arrange on the timeline](/guides/arrange-on-the-timeline) to turn scenes into a song.
- [How wubl keeps time](/concepts/time) explains why launches land on the bar.
