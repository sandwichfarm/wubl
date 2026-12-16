---
title: "Mix and export"
description: "Set each track's volume and pan, mute and solo, then export the song, a scene or the loop as a WAV mix or as one stem per track."
---

# Mix and export

When the parts are written, you balance the tracks and render the song to a WAV file. This page covers the mixer, the other places you can set volume and pan, and every way to export.

## Open the mixer

Press **3** to show MIX in the centre pane. For a bigger mixer, press **⇧5** for the MIX layout, or **⇧4** for MIX + DECK.

[![MIX with the demo song playing: eight track strips with their modules, OUT, sends, filters, pan, fader and meter, then the returns and MASTER at the right edge.](/img/mix.webp)](/img/mix.webp)

Each track has a strip, from top to bottom:

- its name, then a button for each module in its chain. Click one to select it and open the sidebar.
- **PAN:** drag sideways to pan, with **SHIFT** for fine moves. Double-click to centre it.
- the fader and meter. Drag the fader to set the volume, from -inf to +6 dB. Double-click it to go back to -6 dB. If a track's audio arrived late, a count of late blocks shows under it.
- the volume in dB, and **M** and **S** to mute and solo.

After the tracks come the two returns, **A** and **B**, and the **MASTER** strip, which sets the level of the whole mix. Double-click the master fader to go back to 0 dB. Each track strip also has two send knobs, **A** and **B**. See [Use returns, sends and the master chain](/guides/routing-returns-sends).

With MIX focused, **←** and **→** select a strip, returns and master included, and **↑** and **↓** change its volume by 1 dB, or 0.1 dB with **SHIFT**.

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

Click **EXPORT** at the top right, or press **⌘E**. The **EXPORT** dialog opens.

![The EXPORT dialog set to SONG and STEMS, with TAIL 2s, the eight tracks listed as post-fader stems, a note reading "one WAV per track, same length, start at bar 1", and the EXPORT button.](/img/export-dialog.webp)

1. Under **WHAT**, pick **SONG**, **SCENE** or **LOOP**.
2. Under **AS**, pick **MIX**, **STEMS** or **MIX + STEMS**.
3. Under **TAIL**, pick how long to let echoes and reverbs ring out after the end: **0s**, **2s** or **4s**.
4. Click **EXPORT**, or press **ENTER**. **ESC** closes the dialog.

Playback stops, the header's **EXPORT** button counts up to 100 %, and the browser downloads the files. Each file is a stereo, 16-bit WAV.

## What each choice renders

- **SONG:** when the timeline has regions, the timeline from the start to the end of the song. When it has none, every scene row that has clips, in order, each played twice through.
- **SCENE:** the selected scene row, played four times through.
- **LOOP:** the part of the timeline inside the loop brace. It's available once you've drawn the brace on the ruler.

The dialog's footer says what you'll get and the bar it starts at. If there's nothing to export, the status bar says so.

## Export stems

**STEMS** gives you one WAV per track, all the same length and starting at the same point, so they line up in another program. Each stem is taken after the track's fader. **MIX + STEMS** adds the full mix as well.

With STEMS chosen, the dialog lists the tracks. Each row shows **✓ post-fader** when it will be exported, **— skip** when it won't, or **no instrument**. Click a row to include or skip it. The returns appear in the list while they're in use, so you can export a reverb return as its own stem.

## File names

Files are named after the song. For a song called late tram home:

- the mix: **late-tram-home.wav**
- a track stem: **late-tram-home-01-DRUMS.wav**, with the track's number and name
- a return stem: **late-tram-home-return-A.wav**

A SCENE export adds the scene's name, and a LOOP export adds **-loop**. Stems download one file after another, not as a zip.

## The quick ways

**FILE** also has one-click exports of the mix, without the dialog:

- **Export song (timeline)** or **Export song (scenes)**, the same as SONG.
- **Export scene sequence:** the scene rows in order. It's listed when the timeline has regions, so you can still export the scenes.
- **Export selected scene:** the same as SCENE.

## The same song, every time

Export uses the same modules and the same mixer as playback, so the file sounds like what you heard. Rendering is exact: export the same song twice and you get the same file, byte for byte.

## Related

- [Use returns, sends and the master chain](/guides/routing-returns-sends).
- [Arrange on the timeline](/guides/arrange-on-the-timeline).
- [Shape the sound](/guides/shape-the-sound) to add effects to a track.
- [Save and open projects](/guides/save-and-open) to keep the song itself.
