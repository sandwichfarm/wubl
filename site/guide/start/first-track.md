---
title: "Your first track"
description: "A ten-minute tutorial: start a new song, program a drum beat and an acid bassline, turn the encoders, add a delay and export a WAV."
---

# Your first track

This tutorial takes about 10 minutes. You start from an empty song, write a drum beat and a bassline, shape the bass with the encoders, add an echo and export the loop as a WAV file.

You need a Chromium-based browser and a window at least 1180 × 600 pixels.

## 1. Open the studio

1. Open the studio at [wubl.one/app](https://wubl.one/app/).
2. Click anywhere, or press any key, to start the sound.

The first time, wubl opens its demo song, **late tram home**, on the TIMELINE. Press **SPACE** to hear it, and **SPACE** again to stop. You can open it again later with **FILE → New from → Demo song**.

## 2. Start an empty song

1. Click **FILE** at the top right (it shows the song's name), then **New project**.
2. Press **⇧1** to switch to the COMPOSE layout.

The song is empty now. On the left is the BROWSER, the list of modules. In the centre is GROOVE, a grid of slots: one column per track and one row per scene. Below it is the editor, and on the right is the sidebar.

[![The studio after New project in the COMPOSE layout: an empty GROOVE grid with eight numbered track columns, the BROWSER on the left, an empty editor below and the sidebar on the right.](/img/first-empty.webp)](/img/first-empty.webp)

*An empty song in COMPOSE.*

::: tip
**New project** keeps the song you were in as its own project. Open it again from **FILE → Recent** or **PROJECTS** (**⌘O**).
:::

## 3. Give track 1 a drum kit

1. Track 1 is selected. In the BROWSER, under INSTRUMENTS, click **drums**.

The track's header now reads DRUMS, and the sidebar lists the kit's parameters.

## 4. Make a clip

1. In GROOVE, click the top slot under DRUMS. The slot gets a cursor.
2. Press **ENTER**.

ENTER on an empty slot makes a new one-bar clip, named A1. The editor below shows STEPS, a grid with one row per drum voice (KICK, SNARE, CH, OH and the rest) and sixteen steps.

## 5. Program a beat

Click steps in the editor to turn them on. Click a lit step to turn it off.

1. **KICK:** steps 1, 5, 9 and 13.
2. **CLAP:** steps 5 and 13.
3. **CH** (closed hat): every odd step, 1, 3, 5 and so on to 15.

**⇧-click** a lit step to cycle its velocity, so some hits are softer.

![The STEPS editor for the DRUMS clip A1: KICK lit on steps 1, 5, 9 and 13, CLAP on 5 and 13, and CH on every odd step, the off-beat hats drawn shorter because they are softer.](/img/first-steps.webp)

*The beat in STEPS. Shorter bars are softer hits.*

## 6. Launch it

1. In GROOVE, click the clip A1.

The transport starts and the clip loops. Leave it playing. While the song plays, every launch waits for the next bar, so new clips come in on time.

## 7. Add a bass on track 2

1. Click the top slot of track 2 in GROOVE. This selects track 2.
2. In the BROWSER, click **acid**. Track 2 is now called ACID.
3. Click the same top slot again, then press **ENTER** to make a clip.

The editor shows ROLL, a piano roll, because acid plays pitches rather than drum voices.

![The ROLL editor for the ACID clip A2: eight blue notes around A2 and C3 across one bar, with their velocities drawn as bars along the bottom.](/img/first-roll.webp)

*A bassline in ROLL.*

## 8. Write the bassline

1. In ROLL, click to add a note. Drag right to make it longer. **⌥-click** a note to delete it.
2. Add six or eight notes across the bar. Try A and C near the bottom of the roll.
3. Click the clip in GROOVE to launch it.

Both clips now play together. To hear a note before you write it, play the bottom letter row of your keyboard: **Z** is C, **X** is D, **C** is E, and the row above holds the sharps. **[** and **]** change the octave.

![GROOVE with two playing clips in the top row: A1 under DRUMS in orange and A2 under ACID in blue, each with a progress line.](/img/first-groove.webp)

*Both clips playing in GROOVE.*

::: tip
You can also write notes from the keyboard. Turn on **REC** (the pink dot in the transport, at the top), press the backtick key `` ` `` until the editor has focus, and play the Z row. Each note is written at the cursor, and the cursor moves on. Turn **REC** off when you're done.
:::

## 9. Turn the encoders

Track 2 is selected, so the encoders turn acid's parameters. The sidebar's PARAMS view marks the four rows they turn with Q, W, E and R.

1. Hold **Q** and press **↑** or **↓** to open or close the filter (CUTOFF).
2. Hold **W** and press **↑** to add resonance (RESO).
3. Hold **E** for ENV MOD, and **R** for DECAY.
4. Press **TAB** to move to the next page of parameters, and **⇧TAB** to go back.

Hold **SHIFT** as well for fine steps. You can also drag a row in PARAMS, or scroll over it. Double-click a row to reset it.

![PARAMS for ACID: the FILTER page's CUTOFF, RESO, ENV MOD and DECAY rows marked Q, W, E and R in blue, green, white and orange, then the VOICE and OUTPUT pages.](/img/first-params.webp)

*The four rows marked Q W E R are the ones the encoders turn.*

## 10. Add an echo

1. With track 2 still selected, click **delay** under EFFECTS in the BROWSER.

The delay joins track 2's chain after acid, and PARAMS lists its rows under the instrument. The delay is now the selected module, so the encoders turn it: **Q** is TIME, **W** FDBK (feedback), **E** TONE and **R** MIX. Hold **R** and press **↓** if the echo is too loud.

To go back to acid's encoders, click its name in PARAMS.

![PARAMS with ACID above and FX-DELAY below it. The Q, W, E and R marks have moved to the delay's TIME, FDBK, TONE and MIX rows.](/img/first-delay.webp)

*With the delay added, the encoders turn its TIME, FDBK, TONE and MIX.*

## 11. Balance the two tracks

1. Press **3** to open the MIX view.
2. Drag each track's fader up or down. Double-click a fader to put it back at -6 dB.
3. Press **1** to go back to GROOVE.

![The MIX view: a strip per track with its modules, sends, pan, fader and meter. DRUMS and ACID show their levels; empty tracks 3 to 8 sit at -6 dB, and the returns and MASTER follow at the right edge.](/img/first-mix.webp)

## 12. Export a WAV

1. Click **EXPORT** at the top right, or press **⌘E**. The EXPORT dialog opens, set to **SONG** as a **MIX**.
2. Click **EXPORT** in the dialog.

![The EXPORT dialog: WHAT set to SONG, AS set to MIX, TAIL set to 2s, the tracks DRUMS and ACID listed as post-fader, and an orange EXPORT button.](/img/first-export.webp)

Playback stops, the button counts up to 100 %, and the browser downloads **untitled.wav**. This song has nothing on the timeline yet, so export plays the scenes in order: each scene with clips in it plays for twice the length of its longest clip, with a two-second tail at the end.

To hear the loop again, click a clip, or click the scene button at the end of its row to launch the whole row.

## What you have now

You have a two-track loop with a drum beat, an acid bassline with an echo, and a WAV of it. The song stays in your browser, and **FILE → Export → Song file (.wubl)** gives you a copy as a file.

## Next steps

- [Clips and scenes](/guides/clips-and-scenes): add more scenes and switch between them.
- [Arrange on the timeline](/guides/arrange-on-the-timeline): turn your scenes into a song.
- [Write notes](/guides/write-notes): ROLL, STEPS, TRACKER and recording.
- [Every bundled module](/reference/modules): try [poly](/reference/modules#poly), [keys](/reference/modules#keys) or [prism](/reference/modules#prism) instead of acid.
