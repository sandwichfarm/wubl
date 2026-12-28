---
title: "Load a module"
description: "Load an instrument or effect that doesn't come with wubl: paste its address, press LOAD, and wubl checks it and puts it on the selected track."
---

# Load a module

wubl comes with a set of [bundled modules](/reference/modules), and anyone can write and publish more. To use a published one, you paste its address into the BROWSER. wubl checks the module before it plays a note, then puts it where it belongs.

## Before you start

You need the module's address. Its author gives it to you. An address starts with **naddr1** or **nevent1**, and may have **nostr:** in front.

## Load it

1. Select the track you want the module on.
2. At the foot of the BROWSER, click the **paste address** field and paste the address.
3. Press **LOAD**, or **ENTER**.

The box above the field says **checking** while wubl fetches the module, verifies it and waits for it to answer. Then one of two things happens.

## When it passes

The box shows the module's name and whether it's an instrument or an effect, and says which track it was put on.

You don't choose the kind: the module declares it. An instrument goes in the track's instrument place, and replaces the instrument that was there. An effect goes at the end of the track's chain.

The module joins the BROWSER list, under INSTRUMENTS or EFFECTS, marked with **↓**. It stays there in this browser, so next time you click it like any bundled module.

## When it fails

The box shows what went wrong on its first line and the reason under it. Nothing changes on your tracks: a module that fails is never placed.

![The foot of the BROWSER after a failed load: a yellow box with a ! reading "not a wubl module" and "no handshake in 8 s", above the paste address field and the LOAD button.](/img/load-fail.webp)

- **not a wubl module** means wubl couldn't use what the address points at. It may be an app made for somewhere else, or, if the reason starts with **could not fetch**, wubl couldn't get it from the network. Check the address and your connection.
- **wubl module, …** means it is a wubl module, but it failed one of the checks. The rest of the line says which.

Click **×** to close the box.

## Use the module

A loaded module works like a bundled one. Its parameters show in PARAMS and CHAIN, the encoders turn them, and if it draws its own screen, SURFACE shows it. See [Shape the sound](/guides/shape-the-sound).

If a module crashes or stops answering, the studio marks it **Stopped**. A stopped instrument falls silent. A stopped effect lets the sound through. Click **RELOAD** to try again.

When you [open a song file](/guides/save-and-open#which-module-version-plays), a **COPY** mark on a module means the studio is using the copy saved with the song. That version can differ from the one you get by loading the address today.

## Modules the agent writes

Modules written by the [agent](/guides/work-with-the-agent) go through the same checks, and are also played once before they're placed. They show in the BROWSER with **✦**. Their code stays in this browser and travels in the [song zip](/guides/save-and-open#save-a-file). If the module is missing on another machine, it shows as **Stopped** with "module bytes are not on this machine".

## Related

- [What is a module?](/concepts/modules) explains why wubl checks modules first.
- To write your own module, see the [developer docs](https://docs.wubl.one/dev/start/first-module.html).
