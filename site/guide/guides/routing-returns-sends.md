---
title: "Use returns, sends and the master chain"
description: "Share one reverb or delay between tracks with sends and the A and B returns, and put effects on the whole mix with the master chain."
---

# Use returns, sends and the master chain

A **return** is a shared effects track. Instead of putting a reverb on every track, you put one on a return and send each track to it, as much or as little as you like. The **master chain** holds effects for the whole mix. This page shows how to set up both in the MIX view.

Press **3** to open MIX. After the track strips come the two returns, **A** and **B**, and then **MASTER**.

## Put an effect on a return

Each return has two effect slots. An empty slot shows **+ effect**. Add an effect in one of two ways:

- Drag an effect from the BROWSER onto a slot, or onto the return's header.
- Or click the slot or the header to select the return, then click an effect in the BROWSER.

Returns take effects only. If you try to add an instrument, the status bar says so. With a return selected, the editor shows its chain in CHAIN, and PARAMS lists its effects.

## Send a track to a return

Every track strip has two send knobs, one for **A** and one for **B**. A send starts off.

![MIX with four tracks (KIT, SUB, KEYS, PAD), returns A with fx-reverb and B with fx-delay, and MASTER. KIT and KEYS have their A send turned up, and PAD sends to B pre-fader, marked B·PRE.](/img/mix-returns.webp)

*Sends feed returns A and B; each return has its own chain and fader.*

- Drag a knob up to turn the send on and raise it. Hold **⇧** for fine steps.
- Drag it down to lower it. All the way down is off.
- Double-click a knob to turn the send off.

Under each knob is its level in dB, or **off**. The return strip shows how many tracks send to it, as **IN ← 1 SEND**, **IN ← 2 SENDS** and so on.

## Pre-fader and post-fader

A send is post-fader at first: it follows the track's volume, so turning the track down turns its send down too. A pre-fader send ignores the track's volume, so the track can be quiet and still feed the return.

Right-click a send knob to choose:

- **Post-fader** or **Pre-fader**. A pre-fader send shows **·PRE** next to its name.
- **Send to -6 dB** or **Send off**.
- **Open return A** (or B), to see the return's chain.

Muting a track also silences its sends, and so does soloing another track.

## Mix the returns

A return strip has a **PAN**, a fader, and **M** and **S** like a track. Double-click its fader to set it to 0 dB. Right-click its header for **Volume to 0 dB**, **Pan to centre** and **Clear chain**.

Soloing a track never silences the returns, so the reverb stays on a soloed part. Soloing a return plays only the soloed returns.

A return keeps running while any track sends to it, and while it has an effect on it, so a reverb tail rings out after the sends stop.

## Put effects on the whole mix

The **MASTER** strip has a chain too, with two slots, shown as **CHAIN 0/2**, **1/2** or **2/2**. Add effects to it the same way as to a return. Everything you hear, and everything you export, goes through them. Right-click the master header for **Volume to 0 dB** and **Clear chain**.

## Chain limits

Every chain, on a track, a return or the master, holds up to two effects. Clicking an effect in the BROWSER when a chain is full replaces its last effect. Dragging one onto a full chain is refused, and the status bar tells you why.

## Keys

With MIX focused, **←** and **→** move through every strip, including the returns and the master. **↑** and **↓** change the selected strip's volume by 1 dB, or 0.1 dB with **⇧**.

## Related

- [Mix and export](/guides/mix-and-export).
- [Shape the sound](/guides/shape-the-sound), for effects on a single track.
