---
title: "Arrange on the timeline"
description: "Turn clips and scenes into a song on the TIMELINE: place regions, move and trim them, loop a section, add markers and record your launches."
---

# Arrange on the timeline

The TIMELINE turns your clips into a song. Each track has a lane, and a lane holds **regions**. A region plays one of the track's clips from a song position, for a length, and loops the clip if the region is longer than it. This page shows you how to build an arrangement from the clips you made in GROOVE.

Press **2** to open the TIMELINE, or **⇧3** for the ARRANGE layout: TIMELINE in the centre, the editor below and INSPECT on the right.

## Set the position

The **position** is where placing and playing start. It shows in the header as **POS** and on the timeline as a thin line.

[![The TIMELINE with the demo song: a ruler of bars 1 to 85, a TEMPO row, markers INTRO, VERSE, LIFT, BREAK and OUTRO, the loop brace over bars 9 to 17, and one lane of coloured regions per track.](/img/timeline.webp)](/img/timeline.webp)

*The TIMELINE: the ruler and loop brace on top, then markers, then one lane per track.*

- Click the ruler to move the position to that bar.
- With the TIMELINE focused, press **←** or **→** to move it by a bar, or with **SHIFT** by a beat.
- Press **HOME** to go to the start of the song.

Press **SPACE** to play the timeline from the position.

## Place clips and scenes

Select a clip first: its track and its row. In GROOVE, move to it with the arrow keys, because a click launches it. On the TIMELINE, **↑** and **↓** pick the track. Then, with the TIMELINE focused:

- Press **ENTER** to place the selected clip at the position. The position moves to the end of the new region, so you can press **ENTER** again to place it again straight after.
- Press **⇧ENTER** to place the whole scene: every track's clip in that row, plus a marker with the scene's name. The position moves on past it.

There are other ways too:

- Double-click a lane to place that track's clip at the bar you clicked.
- Drag a clip from GROOVE onto the **2 TIMELINE** tab in the header. The timeline opens, and you drop the clip on its own track's lane.
- Right-click a clip or a scene button in GROOVE and choose **Place on timeline at the cue**.
- Right-click a lane and choose **Place … here** or **Place scene … here**.

## Move, trim and copy regions

| To | Do |
|---|---|
| Move a region | Drag it. It snaps to bars; hold **SHIFT** to snap to beats. |
| Move it to another track | Drag it up or down onto another lane |
| Trim it | Drag its left or right edge |
| Copy it | **⌥-drag** it |
| Nudge it | **⌥←** or **⌥→**, by a bar, or a beat with **SHIFT** |
| Duplicate it | **⌘D** |
| Copy, cut or paste at the position | **⌘C**, **⌘X**, **⌘V** |
| Delete it | **BACKSPACE** |
| Edit its clip | Double-click it |

Press **ESC** during a drag to cancel. With the TIMELINE focused, **↑** and **↓** move to the next track and select the region under the position.

Trimming the left edge moves where the region starts in the clip. To set this exactly, select the region and use **START**, **LENGTH** and **OFFSET** in INSPECT. Each **−** or **+** moves it by a beat, or a bar with **SHIFT**.

## More on a region's menu

Right-click a region for:

![The right-click menu of a BASS region at bar 41: Duplicate, Copy, Cut, Split at playhead, Loop it, Edit clip, Make unique, Show automation, Show all automation, Show every automated lane and Delete.](/img/timeline-region-menu.webp)

- **Split at playhead:** cut the region in two at the position.
- **Loop it:** set the loop brace to the region.
- **Edit clip:** open its clip in the editor.
- **Make unique:** copy its clip to a free slot on the track, so you can change this region without changing the others that use the same clip.
- **Show automation** / **Show all automation:** open this track's automation lane, or a lane on every track. **Show every automated lane** opens every automated parameter as its own lane. See [Show and hide lanes](/guides/automation-and-follow-actions#show-and-hide-lanes).

## Loop a section

The loop brace sits on the ruler. When the loop is on, playback wraps from its end back to its start.

- Drag along the ruler to draw the brace.
- Select a region and press **L** to loop it. With no region selected, **L** turns the loop on or off.
- Click the brace, the **⟲ LOOP** button, or the loop button in the header to turn it on or off.
- Right-click a lane and choose **Set loop: 4 bars from here**.

## Add markers

Markers name places in the song. Placing a scene adds one for you. To add one yourself, right-click a lane and choose **Add marker here**. Click a marker to move the position to it, and **⌥-click** it to remove it. The finder (**/**) lists every marker too.

## Record your launches

You can jam in GROOVE and have the timeline write down what you play.

1. Turn on **REC**, the pink dot in the header.
2. Press **SPACE** to play.
3. Launch clips and scenes in GROOVE.

Each launch is written into the timeline as a region, and each scene launch as a marker. With **REC** on and no launches, only live notes are recorded, into the playing clip.

## Hand tracks back to the timeline

Each track plays its lane until you launch a clip on it in GROOVE. The launch takes the track off the timeline: its lane dims and its header says **GROOVE** instead of **TL**.

![The TIMELINE while playing, after a clip was launched on KEYS in GROOVE: the KEYS lane is dimmed and its header shows an orange GROOVE label instead of TL, and ↩ BACK TO TIMELINE is lit at the top left.](/img/timeline-groove-override.webp)

*KEYS plays from GROOVE: its lane dims and its header says GROOVE.*

- Click **↩ BACK TO TIMELINE** to hand every track back. They return at the next launch quantum.
- Click a track's **GROOVE** label to hand back that one track.
- Or use **PLAYS FROM** in INSPECT.

## Tempo changes and automation

The **TEMPO** row above the lanes holds tempo changes, and each track can show an automation lane. See [Automate tempo, parameters and scenes](/guides/automation-and-follow-actions).

## Export the arrangement

When the timeline has regions, exporting the SONG renders the timeline. You can also export only the part inside the loop brace, with LOOP. See [Mix and export](/guides/mix-and-export).

## Related

- [Clips and scenes](/guides/clips-and-scenes).
- [How wubl keeps time](/concepts/time) explains the loop and the launch quantum.
- [Every key](/reference/keys), under Timeline.
