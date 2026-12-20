---
title: "Use a MIDI controller"
description: "Play the selected track from a MIDI keyboard, and map a controller's knobs and pads to parameters, faders, scene launches and the transport."
---

# Use a MIDI controller

A MIDI controller can play notes into wubl, and its knobs, faders and pads can turn the studio's controls. This page shows how to connect one and map its controls.

For a Push 1, 2 or 3, choose **MIDI → PUSH 1 / 2 / 3**. You can also play the virtual pads without connecting a device. See [Play with Ableton Push](/guides/ableton-push).

## Connect a controller

Plug the controller in and open the studio in a browser that supports Web MIDI, such as Chrome. The browser may ask to allow MIDI access. When a controller is found, the header's **MIDI** chip shows the number of inputs.

If you refuse MIDI access, the computer keyboard still plays notes as usual.

## Play notes

Keys on the controller play the selected track, like the computer keyboard. With **REC** on and a clip playing, what you play is recorded into it. See [Write notes](/guides/write-notes).

## Map a knob, fader or pad

1. Click the **MIDI** chip in the header. The **MIDI · LEARN** panel opens.
2. Click the control you want to map. It lights up, and the panel shows "waiting…".
3. Move a knob or fader, or hit a pad, on the controller.

The mapping appears in the panel, with its source, such as "CC 74 · ch 1" or "NOTE 36 · any ch", and its target. Map as many controls as you like, then click **DONE** or press **ESC**.

![The MIDI · LEARN panel with PUSH 1 / 2 / 3, CLEAR and DONE buttons and a prompt to select a control.](/img/midi-learn.webp)

While the panel is open, clicking a control picks it for mapping instead of using it.

## What you can map

- **A parameter:** any row in PARAMS, on a track's module.
- **A track's volume:** its fader in MIX.
- **A scene launch:** a scene button in GROOVE.
- **The transport:** play and stop, the stop button, and **REC**.

Knobs and faders follow the controller as you move them. Pads and buttons fire when you hit them.

Mapping a control again, or mapping a source that's already in use, replaces the old mapping.

## Clear mappings

In the MIDI · LEARN panel, click **×** on a row to clear that mapping, or **CLEAR** to clear them all.

Mappings belong to you, not the song. They're kept in this browser and work in every song you open. The header chip shows how many you have.

## In the desktop app

The desktop app listens to MIDI notes from connected keyboards. A paired Push uses its own controls. See [The desktop app](/guides/desktop-app).

## Related

- [Shape the sound](/guides/shape-the-sound).
- [Clips and scenes](/guides/clips-and-scenes).
