---
title: "Shape the sound"
description: "Turn a module's parameters with the Q W E R encoders, the PARAMS rows and the CHAIN cards, move between pages, and build a chain of effects."
---

# Shape the sound

Every module has parameters, grouped into pages of up to four. The four encoders turn the current page, and each encoder has a key and a colour: **Q** blue, **W** green, **E** white and **R** orange. This page shows the ways to turn them, and how to add, order and switch off effects.

The encoders always work on the **selected module**: the instrument or effect you last clicked on the selected track.

## Turn the encoders from the keyboard

1. Hold **Q**, **W**, **E** or **R**.
2. Press **↑** or **↓** to turn that encoder.
3. Hold **SHIFT** as well for fine steps.

This works wherever the focus is, except in a text field. When the DECK shows in the editor, **Q** turns the track's volume, **W** its pan, and **E** and **R** the first two parameters of the instrument's page.

## Move between pages

- Press **TAB** for the next page, and **⇧TAB** for the one before.
- Or click a page name: they're on the module's header in PARAMS and on its card in CHAIN.

The [module reference](/reference/modules) lists every bundled module's pages and what Q, W, E and R turn on each.

## Use PARAMS

PARAMS, in the sidebar, lists every parameter of every module on the track, page by page. The four rows the encoders turn right now are marked **Q**, **W**, **E** and **R**.

![PARAMS for the SUB track: poly's drawing of its oscillator, filter and envelope at the top, then the PRESET row, and the OSC page rows WAVE1, WAVE2, DETUNE and TUNE2 marked Q, W, E and R, followed by MIX, FILTER and ENV rows with value bars.](/img/params.webp)

- Drag along a row's bar to set it.
- Scroll over a row to step it, with **SHIFT** for fine steps.
- Double-click a row to reset it.
- Right-click a row for **Reset to …**, **Copy value** and **Paste value**. A copied value pastes onto any parameter, at the same point of its travel.

With PARAMS focused, **↑** and **↓** move between rows and **←** and **→** change the value.

Click a module's name in PARAMS to select it, and **×** to remove it.

## Use CHAIN

Pick **CHAIN** in the editor's bar to see the track's modules as cards, each with four encoders.

![CHAIN for the SUB track: two cards side by side, poly with four coloured encoders (WAVE1, WAVE2, DETUNE, TUNE2) and its page tabs, then fx-filter with CUTOFF, RES, TYPE and DRIVE.](/img/chain.webp)

- Drag an encoder up or down to turn it, with **SHIFT** for fine steps. You can scroll over it too.
- Double-click an encoder to reset it.
- With CHAIN focused, **←** and **→** select the next module.

## Build an effect chain

A track's chain is one instrument followed by its effects, and sound flows through them from left to right.

- Select the track and click a module under **EFFECTS** in the BROWSER to add it to the end of the chain. A chain holds up to eight effects. When it's full, a clicked effect replaces the last one, and a dragged one is refused.
- **Put it in a set place:** drag it from the BROWSER onto the chain, between two cards.
- **Reorder:** drag a card in CHAIN by its title bar.
- **Move it to another track:** drag its card, or its button in MIX, onto another track's header or chain. **⌥-drag** to copy it instead.
- **Remove it:** click **×** in PARAMS, or right-click the card and choose **Remove**.

Adding an instrument to a track that has one replaces it.

## Bypass, copy and reload

Right-click a module's card, or its row in MIX, for its menu:

- **Bypass** lets the sound pass through untouched. **Turn on** brings the module back. The status dot on a card also toggles bypass.
- **Duplicate** copies it. For an instrument, the copy goes to a free track.
- **Copy settings** and **Paste settings** copy every parameter from one module to another of the same kind.
- **Move left** and **Move right** reorder effects.
- **Reload** restarts the module.
- **Remove** takes it off the track.

## Module status

The dot on each module shows its health:

- **Green:** streaming, all well.
- **Yellow:** starved, its audio is arriving late.
- **Blue:** loading.
- **Pink:** stopped.

The studio closes a module that crashes or stops answering. A stopped instrument falls silent. A stopped effect lets the sound through. Click **RELOAD** to try again. If a saved copy was refused, [open an intact song file or choose a replacement](/guides/save-and-open#which-module-version-plays).

## A module's own interface

Some modules draw their own screen. For these:

![The piano's own interface in the editor's SURFACE view: preset buttons from CONCERT GRAND to JUST CHORALE, eight knobs (WARMTH, FELT, SIZE, BLOOM, RESONANCE, DISTANCE, AIR, AGE), a keyboard and three pedals.](/img/surface.webp)

- **SURFACE**, in the editor or the sidebar, shows the selected module's interface.
- **UI** on a CHAIN card shows the interface inside the card. Click it again to get the encoders back.
- **⧉** on a CHAIN card opens the interface in its own window.

The encoder keys still turn the module's parameters while its interface shows.

If the studio asks **Share tilt with Torus?**, choose **Allow tilt** to use your device's movement while the controls are visible. If the module stops or reconnects, tilt sharing ends. To resume, choose **Allow tilt** again. To return to fullscreen, use the fullscreen control on the visible Torus screen.

## Feed one track into another

Some instruments, such as [vocoder](/reference/modules#vocoder), take a second input: a sidechain. Select the instrument and open **INSPECT**. Under **SIDECHAIN**, pick the number of the track to listen to, or **LIVE** for your microphone. The chosen track is taken before its fader, so you can mute it and still use it.

Choosing **LIVE** asks for the microphone. If you said no, click **ARM** to ask again. **OFF** stops listening. Only arm the live input for modules you trust.

## Related

- [Every bundled module](/reference/modules), with every page and parameter.
- [Save and use presets](/guides/presets).
- [Use returns, sends and the master chain](/guides/routing-returns-sends) to share effects between tracks.
- [Load a module](/guides/load-a-module) that doesn't come with wubl.
- [Mix and export](/guides/mix-and-export).
