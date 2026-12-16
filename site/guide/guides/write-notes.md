---
title: "Write notes"
description: "Write and edit notes in ROLL, STEPS and TRACKER, record from the computer keyboard or a MIDI controller, and enter notes step by step with REC."
---

# Write notes

A clip's notes can be shown three ways in the editor: ROLL, STEPS and TRACKER. They are views of the same notes, so you can switch between them at any time. This page shows how to write notes in each one, and how to record what you play.

The editor works on the selected track's clip in the selected scene. If the slot is empty, press **ENTER** in ROLL or STEPS to make a one-bar clip.

## Choose an editor

With **○ AUTO** on the editor's bar, a drum track opens in STEPS and every other track in ROLL. Click **ROLL**, **STEPS** or **TRACKER** on the bar to pick one yourself.

To give a track its own editor, open **INSPECT** in the sidebar and pick one under **EDITOR**, or right-click the track header and use the **Editor** row. Tick **LOCK EDITOR** as well, and the track keeps its editor even when you've pinned the pane to ROLL or STEPS.

## Play notes from the keyboard

The two bottom letter rows are a piano, as in a tracker. **Z** is C, and the Z row holds the white keys. The row above holds the black keys: **S** is C♯, **D** is D♯, and so on.

- **[** and **]** change the octave.
- **-** and **=** change the velocity.
- You can also drag the **OCT** and **VEL** chips in the header.

Notes play on the selected track. If your browser supports Web MIDI and a controller is connected, its keys play the selected track too. See [Use a MIDI controller](/guides/midi-controllers).

## ROLL

ROLL is a piano roll: pitch goes up, time goes right, and each column is a sixteenth.

![ROLL for the KEYS clip COMP, four bars long: green chord notes laid out by pitch and time, velocities along the bottom, and the strip on the left with the chain (keys, fx-tape, fx-reverb), LAUNCH, the length buttons, transpose, QUANT and LEGATO.](/img/editor-roll.webp)

| To | Do |
|---|---|
| Add a note | Click an empty cell |
| Make it longer | Drag right as you add it |
| Delete a note | **⌥-click** it |
| Select several notes | **⇧-click** them |
| Move the selected notes | Drag one of them |
| Copy the selected notes | **⌥-drag** them |
| Transpose | **⇧↑** or **⇧↓**; with **⌘** as well, by an octave |
| Change velocity | **⌥↑** or **⌥↓** |

With the editor focused, the arrow keys move a cursor, and **ENTER** adds or removes a note at the cursor. Right-click a note or a cell for more.

## STEPS

STEPS is a step sequencer for drum modules. Each row is one voice of the kit, and each column is a sixteenth. A clip longer than one bar shows **BAR** tabs along the top.

| To | Do |
|---|---|
| Turn a step on or off | Click it, or press **ENTER** at the cursor |
| Cycle its velocity | **⇧-click**, or **⇧ENTER** at the cursor |
| Change its velocity | Scroll over it, or **⌥↑** / **⌥↓** |
| Clear a step | **BACKSPACE** at the cursor |

## TRACKER

TRACKER shows the clip as tracker rows, one row per sixteenth from top to bottom. Each lane has three columns: **NOTE**, **VEL** and **FX**. If notes overlap, the tracker gives them extra lanes, so every note shows once.

![TRACKER for the BASS clip ROOTS: numbered rows 00, 01, 02 and on, with notes such as A#1 in the NOTE column, velocities like 6C in VEL, an OFF row, and dashes in the empty FX column.](/img/editor-tracker.webp)

| To | Do |
|---|---|
| Move | Arrow keys, through NOTE, VEL and FX |
| Change a value | **⇧↑** or **⇧↓** |
| Change it in big steps | **⌥⇧↑** or **⌥⇧↓**: an octave for a note, 16 for the other columns |
| Clear a value | **BACKSPACE**: in NOTE it deletes the note, in VEL it resets the velocity to the VEL chip, in FX it removes the effect |
| Add an effect to a note | Press **ENTER** in its FX column and pick from the list |

The FX list holds the note effects the instrument declares, such as slide and accent on [acid](/reference/modules#acid), and a **parameter lock** for each of its parameters. A lock sets that parameter for that one note.

Press **4** to open the scene tracker in the centre pane. It shows every track's clip in the selected scene side by side, and works the same way. There, **TAB** jumps to the next track.

![The scene TRACKER in the centre pane: DRUMS, BASS and KEYS side by side for the VERSE scene, each with NOTE, VEL and FX columns, rows numbered in hexadecimal.](/img/scene-tracker.webp)

*The scene tracker shows every track in one scene.*

## Enter notes step by step

Step entry writes notes at the editor's cursor, one at a time. It works whether the song is playing or not.

1. Turn on **REC**, the pink dot in the header's transport. The header shows a pink **REC** tag.
2. Focus the editor: click it, or press `` ` `` until its bar shows the orange line.
3. Move the cursor to where the first note goes.
4. Play notes on the Z row.

Each editor writes in its own way:

- **ROLL** writes the note at the cursor, and moves the cursor on by the note length.
- **STEPS** turns the key into a voice: C is the first row, C♯ the second, and so on. It turns that step on and moves one step right.
- **TRACKER** writes the note and moves down a row. Press **0** to write a note OFF, which ends the note above it. **ENTER** on an empty row repeats the last note.

In the tracker, writing into an empty slot makes the clip for you.

## Record what you play

To record in real time:

1. Launch a clip on the track you want to record into.
2. Turn on **REC**.
3. Make sure no editor has focus: press **ESC** to move focus to the centre pane. If the centre shows the scene TRACKER, press **1** for GROOVE first, because the tracker writes at its cursor instead.
4. Play on the keyboard or a MIDI controller.

Each note is written into the playing clip, snapped to the nearest sixteenth, as the clip loops. A new note replaces one of the same pitch at the same place. If no clip is playing on the selected track, the status bar says "launch a clip to record into".

## Tidy up a clip

The strip on the left of ROLL and STEPS has tools for the clip:

- **-1** and **+1** transpose by a semitone, **-12** and **+12** by an octave. In ROLL they move only the selected notes, if you selected any.
- **QUANT** opens the **QUANTISE** box: pick a **GRID** (1/4, 1/8, 1/16 or 1/32, and **T** for triplets), a **STRENGTH** (50, 75 or 100) and whether note **ENDS** **KEEP** their length or **SNAP** to the grid, then click **APPLY**.
- **LEGATO** makes each note last until the next one.

![The QUANTISE box open over the editor strip: GRID 1/4, 1/8, 1/16 (picked), 1/32 and T, STRENGTH 50, 75 or 100 (picked), ENDS KEEP (picked) or SNAP, and an orange APPLY button.](/img/editor-quantise.webp)

## Related

- [Every key](/reference/keys), grouped by editor.
- [Clips and scenes](/guides/clips-and-scenes).
- [Shape the sound](/guides/shape-the-sound) of the instrument that plays the notes.
