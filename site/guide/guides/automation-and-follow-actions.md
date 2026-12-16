---
title: "Automate tempo, parameters and scenes"
description: "Change tempo over the song with jumps and ramps, draw parameter automation on the timeline, and let scenes launch the next one with follow actions."
---

# Automate tempo, parameters and scenes

A song changes over time. On the TIMELINE you can change the tempo and draw a module's parameters, and in GROOVE you can let one scene launch the next by itself. This page covers all three.

## Change the tempo

The TIMELINE has a **TEMPO** row above the lanes. Before any tempo point, it shows the song's tempo from the **BPM** chip, as **♩ 120**.

- **Add a point:** click the row. The point goes at the start of that bar, at the tempo already playing there.
- **Set its tempo:** double-click the point and type a BPM from 20 to 300. Press **ENTER** to keep it, or **ESC** to cancel.
- **Move it:** drag it. It snaps to bars; hold **⇧** to snap to beats.
- **Remove it:** **⌥-click** it.

Right-click a point for **Jump** or **Ramp**. A jump changes the tempo at the point. A ramp glides from the previous tempo over 1, 2, 4 or 8 bars, and the point then shows as **♩ 120 · RAMP 2 BARS**.

Tempo points play when the timeline plays. When you play from GROOVE, the **BPM** chip sets the tempo.

## Automate a parameter

Each track can show automation lanes on the TIMELINE, under its own lane: one, or several stacked so you can compare them.

![The TIMELINE with an automation lane open under BASS: the lane header reads poly CUTOFF with 6 pts, and a line through six points rises and falls across the bars.](/img/automation-lane.webp)

*An automation lane for the bass CUTOFF.*

1. Click **A** on the track's header. Or right-click the track's header, its lane or one of its regions and choose **Show automation**.
2. In the lane header, click the parameter button (**module PARAM ▾**). A list opens with a filter: type a few letters of the module or parameter name, use **↑ ↓** to move and **ENTER** to choose. Parameters that already have points are listed first, under **AUTOMATED**, with a dot in the track's colour and their point count. Where a module repeats a name, such as the drum voices' TUNE, the name says which one: **KICK TUNE**, **SNARE TUNE**.
3. Click in the lane to add points. They snap to sixteenths; hold **⇧** for finer steps.

![The parameter picker for BASS: a filter field reading filter 28 params, SHOW ALL and HIDE ALL, CUTOFF under AUTOMATED with 6 pts, then WAVE1, WAVE2, DETUNE and more under NOT AUTOMATED.](/img/automation-picker.webp)

Drag a point to move it. **⌥-click** it to remove it, or select it and press **BACKSPACE**. Between points the value moves in a straight line, and it holds before the first point and after the last.

### Several lanes on one track

- In the list, the circle at the end of each row shows that parameter as a lane of its own, under the others, and hides it again. **⇧ENTER** does the same for the highlighted row. The list stays open so you can pick several.
- **+** in the lane header opens the list to add another lane. **×** hides just that lane.
- **SHOW ALL** at the top of the list opens a lane for every automated parameter on the track. **HIDE ALL** hides every lane on the track.
- Each lane names its parameter in its top-left corner.

### Show and hide lanes

- **▸ AUTOMATION**, at the top left of the TIMELINE beside the loop button, opens a lane on every track. Click it again to hide them all. **⇧A** does the same from any view, and opens the TIMELINE if it isn't showing.
- **≡**, next to it, shows every automated parameter on every track as its own lane. **⌥⇧A** does the same, and pressed again hides them.
- **✕** hides every lane on every track.
- **Show all automation**, **Show every automated lane** and **Hide all automation** are in the right-click menus of track headers, lanes and regions. When a track automates more than one parameter, they also offer **Show all N automated lanes** for that track.
- Right-click an automation lane to hide it, keep only it, clear its points, or also show another of the track's parameters that has points. Right-click a point to delete it.
- A track's **A** button is underlined in the track's colour when it has automation, even while its lanes are hidden. Its tooltip says how many parameters are automated.

When the lanes don't fit, the TIMELINE scrolls up and down. The ruler, the TEMPO row and the markers stay in place.

Automation plays only while the track plays from the timeline. If you launch a clip on the track in GROOVE, the track leaves the timeline, and its automation with it, until you hand it back.

## Make scenes follow each other

A follow action launches another scene after a scene has played for a while, so a jam can move through a song by itself.

1. In GROOVE, right-click a scene button.
2. In the menu, set the follow action:
   - **After:** how many bars to wait, 1, 2, 4, 8 or 16.
   - **Then** and **or:** what to do. One choice across both rows: **NEXT**, **PREV** or **FIRST** scene, **ANY** other scene at random, the same scene **AGAIN**, or **STOP** every track. **OFF** removes the follow action.
   - **Chance:** how likely the action is to happen when it's due: 50 %, 75 % or 100 %. If it doesn't happen, the scene plays on and the roll is tried again after the same number of bars.

![The right-click menu of the VERSE scene button: Launch, Rename, Duplicate scene, Insert empty scene below, Place on timeline at the cue, then Follow · off with After 1 2 4 8 16, Then NEXT PREV FIRST, or ANY AGAIN STOP OFF, Chance 50% 75% 100%, and Delete scene.](/img/scene-follow-menu.webp)

The first choice you make sets the rest to 4 bars and NEXT. The menu's **Follow** line sums it up, and the scene button shows a badge such as **→4**. Hover over the badge to read it in full.

The countdown starts when the scene lands. NEXT and PREV wrap round and skip empty scenes. A scene you launch by hand before the follow action is due wins.

## Related

- [Arrange on the timeline](/guides/arrange-on-the-timeline).
- [Clips and scenes](/guides/clips-and-scenes).
- [How wubl keeps time](/concepts/time).
