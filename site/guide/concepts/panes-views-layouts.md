---
title: "Panes, views and layouts"
description: "Why the studio is four panes that each show one of several views of the same song, how AUTO follows your selection, and why layouts belong to you."
---

# Panes, views and layouts

The studio doesn't have fixed screens. It has four panes, and each pane shows one of several **views** of the same song. This page explains how the panes, views and layouts fit together, and why they work this way.

## Four panes

| Pane | Where | Views |
|---|---|---|
| BROWSER | left | modules, layouts and LOAD |
| centre | middle | GROOVE · TIMELINE · MIX · TRACKER |
| editor | below the centre | ROLL · STEPS · TRACKER · CHAIN · SURFACE · DECK |
| sidebar | right | PARAMS · INSPECT · SURFACE · AGENT |

[![The studio with its six parts outlined and numbered: 1 the header, 2 the BROWSER on the left, 3 the centre pane, 4 the editor below it, 5 the sidebar on the right, and 6 the status bar.](/img/tour-map.webp)](/img/tour-map.webp)

*① header ② BROWSER ③ centre ④ editor ⑤ sidebar ⑥ status bar.*

One pane has focus at a time. It has an orange line on its bar, and the status bar names it under **FOCUS**. The arrow keys, **ENTER** and **BACKSPACE** go to the focused pane. Everything else, such as **SPACE**, the encoders, the piano keys, **1** to **4** and **/**, works whichever pane has focus.

## Views of the same song

The views in a pane aren't separate documents. They're different ways of looking at the same tracks, clips and modules.

- **ROLL, STEPS and TRACKER** show the same notes. Write a note in one and it's in the others. The tracker gives overlapping notes their own lanes, so every note shows exactly once and nothing is lost when you switch.
- **PARAMS and CHAIN** show the same parameters, as rows or as encoder cards.
- **GROOVE, TIMELINE and MIX** all show the same tracks, so a track you rename or recolour changes everywhere.

## Selection is shared

When you select a return or the master in MIX, the editor shows its chain in CHAIN and PARAMS shows its effects, because a return or the master has no notes.


The selected track, clip and module are the same in every pane. Click a track in GROOVE, and the editor, PARAMS and INSPECT all move to it. Select a region on the timeline, and its clip opens in the editor. This keeps the panes in step without you having to point each one at the same thing.

## AUTO follows, PIN stays

The editor and the sidebar can follow what you select. With **○ AUTO** on their bar:

- the editor shows the track's own editor if you set one, STEPS for a drum track, and ROLL otherwise;
- the sidebar shows INSPECT when you select a region on the timeline, PARAMS when the track has a module, and INSPECT when it has none.

Pick a view by name, and the pane pins it: the bar shows **● PIN**, and the view stays until you click AUTO again. The centre pane always shows the view you chose, with **1** to **4**.

A track can have its own editor, set under **EDITOR** in INSPECT, and AUTO then opens that one for it. Tick **LOCK EDITOR** as well, and the track keeps its editor even when you've pinned the pane to ROLL or STEPS.

## Fold, maximise and resize

- **—** folds the BROWSER, the editor or the sidebar into a thin rail, which you click to open again.
- **⤢** fills the screen with the editor. **ESC** brings the other panes back.
- Drag the editor's top edge to change its height.

The panes slim down when the window is narrower than 1280 pixels. The studio needs at least 1180 × 600 to show at all.

## Layouts

A **layout** is a saved state of all four panes: which are open, and which view each shows. wubl comes with five.

![The open LAYOUT menu in the header: COMPOSE ⇧1, TRACK ⇧2, ARRANGE ⇧3 (highlighted), MIX + DECK ⇧4, MIX ⇧5, save current as new, and Save layout as file.](/img/layout-menu.webp)

| Layout | Key | What it's for |
|---|---|---|
| COMPOSE | ⇧1 | GROOVE, with the BROWSER, editor and sidebar |
| TRACK | ⇧2 | the scene tracker with PARAMS |
| ARRANGE | ⇧3 | TIMELINE, the editor below and INSPECT |
| MIX + DECK | ⇧4 | MIX with the DECK below |
| MIX | ⇧5 | MIX with CHAIN below |

Change any pane and the header shows **LAYOUT —**, because the screen no longer matches a saved layout. To keep it, open the **LAYOUT** menu and choose **save current as new**. Your layouts are named MY 1, MY 2 and so on, take the next keys after **⇧5**, and appear in the BROWSER under LAYOUTS.

## Why layouts belong to you

Layouts aren't part of the song. They're kept in your browser, so the way you like to work comes with you to every song you open, and a song someone sends you doesn't rearrange your screen. **LAYOUT → Save layout as file** downloads the current layout if you want a copy.

## Related

- [Tour of the studio](/start/tour) names every part of each pane.
- [Every key](/reference/keys), including the PANES keys.
