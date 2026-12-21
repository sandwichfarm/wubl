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

After the tracks come the returns and the **MASTER** strip, which sets the level of the whole mix. Double-click the master fader to go back to 0 dB. Each track strip has a send knob for each return. See [Use returns, sends and the master chain](/guides/routing-returns-sends).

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

Click **EXPORT** at the top right, or press **⌘E**. The **EXPORT** window opens.

![The EXPORT window set to SONG and STEMS: the tracks with a tick and the file each one becomes on the left; WHAT, AS and TAIL, the length and size, and the EXPORT button on the right.](/img/export-dialog.webp)

1. Under **WHAT**, pick **SONG**, **SCENE** or **LOOP**.
2. Under **AS**, pick **MIX**, **STEMS** or **MIX + STEMS**.
3. Under **TAIL**, pick how long to let echoes and reverbs ring out after the end: **0s**, **2s** or **4s**.
4. Click **EXPORT**, or press **ENTER**.

Playback stops, the window shows how far the export is, and the browser downloads the files. Each file is a stereo, 16-bit WAV.

## While it exports

- **HIDE · KEEPS GOING** (or **ESC**) puts the window away and the export goes on. Click the percentage at the top right or **SHOW EXPORT** in the status bar, or press **⌘E**, to bring it back.
- **CANCEL EXPORT** stops it. Files already saved stay saved.
- The file keeps the song as it was when the export started. You can edit notes, clips, the timeline, the mix and module parameters. You can also undo and redo, browse and chat with the agent.

### When the live modules are rendering

**RENDERING · 42%** in the status bar means the render is using the modules that play your song. Play, clip and scene launches, joining the song, recording, arming, module faces, freeze, bounce and new exports dim. Hover or tab to a dimmed control to find out why. This also happens when the agent renders a preview.

Change a sound and the status bar adds **HEARD WHEN THE RENDER ENDS**. The controls come back when the render finishes, fails or is cancelled. While an export is **WAITING**, you can still show it and cancel it.

When **ENCODING** appears, the mix is ready. You can play again while wubl writes the WAV files. **CANCEL EXPORT** still works, including for stems waiting to be encoded.

You can also hide a bounce with **ESC**, bring it back with **SHOW BOUNCE** or cancel it from the status bar.

## If an export can't finish

- **FAILED** means the render stopped before it could save the file. The window shows where it stopped or which module could not run. **RETRY** starts again. **EXPORT WITHOUT IT** omits the named module. If another module fails, you get a separate choice.
- **WAITING** means a module stopped answering. The export resumes where it left off when the module answers. **START OVER** restarts that module and the export.
- **INCOMPLETE** marks a file you chose to save without one or more modules. Hover over the warning for the full list. **RETRY** tries to include them all again.

If you open another project, you can still review the previous export in the status bar. Open **OPTIONS** to start a new export for the current song. A scene export can only be retried with its original scene selected.

## What each choice renders

- **SONG:** when the timeline has regions, the timeline from the start to the end of the song. When it has none, every scene row that has clips, in order, each played twice through.
- **SCENE:** the selected scene row, played four times through.
- **LOOP:** the part of the timeline inside the loop brace. It's available once you've drawn the brace on the ruler.

The window says how long the files are, how big, and the bar they start at. If there's nothing to export, it says so.

## Export stems

**STEMS** gives you one WAV per track, all the same length and starting at the same point, so they line up in another program. Each stem is taken after the track's fader. **MIX + STEMS** adds the full mix as well.

With STEMS chosen, the window lists the tracks. Each row shows a tick and its file name when it will be exported, **skip** when it won't, or **no instrument**. Click a row to include or skip it. The returns appear in the list while they're in use, so you can export a reverb return as its own stem.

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
