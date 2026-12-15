---
title: "Mix and export"
description: "Set each track's volume and pan, mute and solo, watch the meters, then export the song, the scene sequence or one scene as a WAV file."
---

# Mix and export

When the parts are written, you balance the tracks and render the song to a WAV file. This page covers the mixer, the other places you can set volume and pan, and every way to export.

## Open the mixer

Press **3** to show MIX in the centre pane. For a bigger mixer, press **⇧5** for the MIX layout, or **⇧4** for MIX + DECK.

Each track has a strip, from top to bottom:

- its name, then a button for each module in its chain. Click one to select it and open the sidebar.
- **PAN:** drag sideways to pan, with **SHIFT** for fine moves. Double-click to centre it.
- the fader and meter. Drag the fader to set the volume, from -inf to +6 dB. Double-click it to go back to -6 dB. If a track's audio arrived late, a count of late blocks shows under it.
- the volume in dB, and **M** and **S** to mute and solo.

The **MASTER** strip on the right sets the level of the whole mix. Double-click its fader to go back to 0 dB.

With MIX focused, **←** and **→** select a strip, and **↑** and **↓** change its volume by 1 dB, or 0.1 dB with **SHIFT**.

## Mute and solo

- Press **⇧M** to mute the selected track and **⇧S** to solo it. Press again to turn it off.
- Or click **M** and **S** on a strip or under GROOVE's grid. TIMELINE track headers have an **M** too.

## Other places to mix

- **Under GROOVE's grid:** each track's volume and pan. Scroll over them to change them, and double-click to reset.
- **DECK:** pick **DECK** in the editor's bar. **Q** turns the selected track's volume and **W** its pan.
- **INSPECT** shows the selected track's volume and pan.
- Right-click a strip for **Volume to -6 dB** and **Pan to centre**.

## Rearrange the mix

Drag a strip's name onto another to move the track, and **⌥-drag** to copy it. Drag a module button from one strip to another to move it to that track, and **⌥-drag** to copy it.

## Export a WAV

Click **EXPORT** at the top right, or press **⌘E**. Playback stops, the button counts up to 100 %, and the browser downloads the file. The file is named after the song, for example **late-tram-home.wav**.

What **EXPORT** renders depends on the song:

- **When the timeline has regions,** it renders the timeline from the start to the end of the last region.
- **When it has none,** it renders the scene sequence: each scene row that has clips, in order, each for twice the length of its longest clip.

Every export ends with a two-second tail so echoes and reverbs can ring out. The file is a stereo, 16-bit WAV.

If there's nothing to export, the status bar says so.

## Choose what to export

**FILE** has more choices:

- **Export song (timeline)** or **Export song (scenes)**: the same as **EXPORT**. The label tells you which one you'll get.
- **Export scene sequence:** the scene rows in order. It's listed when the timeline has regions, so you can still export the scenes.
- **Export selected scene:** the selected scene row, looped for four times its longest clip. The file name ends with the scene's name.

## The same song, every time

Export uses the same modules and the same mixer as playback, so the file sounds like what you heard. Rendering is exact: export the same song twice and you get the same file, byte for byte.

## Related

- [Arrange on the timeline](/guides/arrange-on-the-timeline).
- [Shape the sound](/guides/shape-the-sound) to add effects to a track.
- [Save and open projects](/guides/save-and-open) to keep the song itself.
