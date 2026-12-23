---
title: "Tour of the studio"
description: "A walk round the wubl studio: the header, the four panes and their views, the status bar, and where to find menus, keys and help."
---

# Tour of the studio

This page names every part of the studio screen, from top to bottom, so you know what the other pages mean when they say "the sidebar" or "the editor".

[![The whole studio with six numbered outlines: 1 the header along the top, 2 the BROWSER on the left, 3 the centre pane showing GROOVE, 4 the editor below it showing ROLL, 5 the sidebar on the right showing PARAMS, and 6 the status bar along the bottom.](/img/tour-map.webp)](/img/tour-map.webp)

*The studio in the COMPOSE layout: ① the header, ② BROWSER, ③ the centre, ④ the editor, ⑤ the sidebar, ⑥ the status bar.*

## The header

The bar along the top holds the controls that work everywhere.

![The left half of the header: the view tabs 1 GROOVE, 2 TIMELINE, 3 MIX, 4 TRACKER and 5 ● for RECORD, the transport buttons, then the BPM, TAP, POS, SWING, LAUNCH, OCT and VEL chips and the MIDI chip.](/img/tour-header-left.webp)

![The right end of the header: the layout menu showing COMPOSE, undo and redo arrows, HISTORY, / FIND, the FILE button showing the song name, EXPORT and ?.](/img/tour-header-right.webp)

*The header, left half and right end.*

- **1 GROOVE · 2 TIMELINE · 3 MIX · 4 TRACKER** pick what the centre pane shows. The keys **1** to **4** do the same. **5 ●** is RECORD, the view for recording audio takes.
- **The transport:** play and stop, stop all clips, **REC** (the pink dot), loop, and the metronome.
- **BPM** is the tempo. Drag it up or down, scroll over it, or click to type a value. **TAP** sets the tempo from your taps.
- **POS** is the song position as bar, beat and sixteenth, for example 005.3.1.
- **SWING** pushes every second sixteenth late. Double-click to reset it.
- **LAUNCH** is the launch quantise: how long a launch waits, from 1/16 to 4 BARS. It starts at 1 BAR.
- **OCT** and **VEL** are the octave and velocity of the notes you play from the keyboard.
- The four beat lights blink on each beat while the song plays.
- **LAYOUT** switches between saved layouts.
- **↶ ↷** undo and redo, and **HISTORY** lists every step. See [Undo and the history](/guides/undo-and-history).
- **MIDI** shows when a MIDI controller is connected. Click it to map the controller's knobs. See [Use a MIDI controller](/guides/midi-controllers).
- **/ FIND** opens the finder. Type part of a command, module, track, clip or view and press ENTER.
- **FILE** shows the song's name, with a dot that says whether it's saved. It holds New project, New from (an empty song, the demo song, the starter groove or a copy of this one), Projects…, Recent, Project info…, Save version, Import and Export. See [Save and open projects](/guides/save-and-open).
- **EXPORT** opens the export dialog, for a WAV mix or stems.
- **?** shows every key.

You change BPM, SWING, LAUNCH, OCT and VEL the same way: drag up or down, or scroll over them, and double-click to reset. Click BPM, SWING or VEL to type a value, and click LAUNCH to step through its choices.

## The four panes

Under the header, the screen splits into four panes. Each pane has a bar along its top with its name and the views it can show. The focused pane has an orange line on its bar, and the keys **ENTER**, **BACKSPACE** and the arrows go to it. Click a pane, or press `` ` ``, to move focus.

| Pane | Where | Views |
|---|---|---|
| BROWSER | left | the module list, layouts, and LOAD |
| centre | middle | GROOVE · TIMELINE · MIX · TRACKER |
| editor | below the centre | ROLL · STEPS · TRACKER · CHAIN · SURFACE · DECK |
| sidebar | right | PARAMS · INSPECT · SURFACE · AGENT |

### BROWSER

The BROWSER lists every module, in two groups: INSTRUMENTS and EFFECTS. Click one to add it to the selected track, or drag it onto a track header. The **search** field at the top finds modules and [presets](/guides/presets). Below the modules are the LAYOUTS, and at the foot is a field where you paste a module's address and press **LOAD**.

![The BROWSER pane: a search field, then the INSTRUMENTS list (acid, drums, dust, keys and more, each with a two-letter tag), the EFFECTS list, SAMPLES, and the paste address field with LOAD at the foot.](/img/tour-browser.webp)

### The centre

- **GROOVE** is the grid of clips: one column per track, one row per scene. The scene buttons at the end of each row launch the whole row. Under the grid, each track has a meter, its volume and pan, and **M** and **S** for mute and solo.
- **TIMELINE** is the arrangement: one lane per track, with regions placed along the bars.
- **MIX** shows a strip per track with its chain, sends, pan, fader and meter, then the returns and the MASTER strip. See [Use returns, sends and the master chain](/guides/routing-returns-sends).
- **TRACKER** is the scene tracker: every track's clip in the selected scene, side by side, in tracker columns.

### The editor

The editor works on the selected track and its clip in the selected scene.

- **ROLL** is a piano roll.
- **STEPS** is a step sequencer with one row per drum voice.
- **TRACKER** shows the clip as tracker columns: NOTE, VEL and FX.
- **CHAIN** shows the track's modules as cards with four encoders each.
- **SURFACE** shows the selected module's own interface, if it has one.
- **DECK** is a performance view: the transport, four big encoders (Q volume, W pan, E and R the instrument's page), a pad for each track's clip in the selected scene, and a stop pad under each.

The strip to the left of ROLL and STEPS shows the track's chain and the clip's tools. Set **BARS** (1–256) and **METER** here, or use LAUNCH, transpose, QUANT and LEGATO.

Drag the top edge of the editor to make it taller or shorter.

### The sidebar

- **PARAMS** lists every parameter of every module on the selected track, with a **PRESET** row for each module. The four rows the encoders turn are marked Q, W, E and R.
- **INSPECT** shows the selected track, clip, region and module: names, colour, editor, length, status and more.
- **SURFACE** shows the selected module's own interface.
- **AGENT** is where you talk to an AI agent. See [Work with the agent](/guides/work-with-the-agent).

## AUTO and PIN

The editor and the sidebar follow what you select. With **○ AUTO** on their bar, the editor shows STEPS for a drum track and ROLL for the rest, and the sidebar shows INSPECT when you select a region on the timeline, PARAMS when the track has a module, and INSPECT otherwise. Click a view's name, or click **○ AUTO**, to pin it: the bar then shows **● PIN** and the view stays put.

The editor also has **⤢** to fill the screen with it (ESC restores it), and every pane but the centre has **—** to fold it away. A folded pane leaves a thin rail you click to open it again.

## The status bar

The bar along the bottom shows how the studio is doing.

![The status bar shows FOCUS CENTRE, HORIZON 40ms with an AUTO button, LIVE 75ms, XRUN 0 in green, the message rate and MODULES 7.](/img/tour-status.webp)

- **FOCUS** names the focused pane.
- **HORIZON** is how far ahead the studio asks modules to render. Click its button to switch between AUTO, SAFE 150 and TIGHT 20.
- **LIVE** is the delay, in milliseconds, between a key you press and the note you hear.
- **XRUN** counts moments when audio arrived late. It stays green at 0.
- **FLOW** counts module render requests and block replies per second. A completed render counts twice.
- **MODULES** counts the running modules, and how many have stopped.

On the right, the status bar shows a hint for the focused pane and short messages, such as "copied A1".

See [How wubl keeps time](/concepts/time) for what these numbers mean.

## Menus and help

- **Right-click** anything for its menu: a clip, a scene, a track header, a region, a module card, a parameter row. **⇧F10** opens the menu for the selection.
- **/** or **⌘K** opens the finder.
- **?** shows every key. The same list is on [Every key](/reference/keys).
