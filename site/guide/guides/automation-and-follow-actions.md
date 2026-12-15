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

Each track can show an automation lane on the TIMELINE, under its own lane.

1. Click **A** on the track's header. Or right-click the track's header, its lane or one of its regions and choose **Show automation**.
2. In the lane header, **↳ TRACK AUTOMATION**, pick the parameter from the list. It lists every parameter of the track's modules.
3. Click in the lane to add points. They snap to sixteenths; hold **⇧** for finer steps.

Drag a point to move it. **⌥-click** it to remove it, or select it and press **BACKSPACE**. Between points the value moves in a straight line, and it holds before the first point and after the last.

### Show and hide lanes

- **▸ AUTOMATION**, at the top left of the TIMELINE beside the loop button, shows every track's lane. Click it again to hide them all. **⇧A** does the same from any view, and opens the TIMELINE if it isn't showing.
- **Show all automation** and **Hide all automation** are in the right-click menus of track headers, lanes and regions.
- Right-click an automation lane to hide it, hide them all, clear its points, or switch to another of the track's parameters that has points. Right-click a point to delete it.
- A track's **A** button is underlined in the track's colour when it has automation, even while its lane is hidden. Its tooltip says how many parameters are automated.

When the lanes don't fit, the TIMELINE scrolls up and down. The ruler, the TEMPO row and the markers stay in place.

Automation plays only while the track plays from the timeline. If you launch a clip on the track in GROOVE, the track leaves the timeline, and its automation with it, until you hand it back.

## Make scenes follow each other

A follow action launches another scene after a scene has played for a while, so a jam can move through a song by itself.

1. In GROOVE, right-click a scene button.
2. In the menu, set the follow action:
   - **After:** how many bars to wait, 1, 2, 4, 8 or 16.
   - **Then** and **or:** what to do. One choice across both rows: **NEXT**, **PREV** or **FIRST** scene, **ANY** other scene at random, the same scene **AGAIN**, or **STOP** every track. **OFF** removes the follow action.
   - **Chance:** how likely the action is to happen when it's due: 50 %, 75 % or 100 %. If it doesn't happen, the scene plays on and the roll is tried again after the same number of bars.

The first choice you make sets the rest to 4 bars and NEXT. The menu's **Follow** line sums it up, and the scene button shows a badge such as **→4**. Hover over the badge to read it in full.

The countdown starts when the scene lands. NEXT and PREV wrap round and skip empty scenes. A scene you launch by hand before the follow action is due wins.

## Related

- [Arrange on the timeline](/guides/arrange-on-the-timeline).
- [Clips and scenes](/guides/clips-and-scenes).
- [How wubl keeps time](/concepts/time).
