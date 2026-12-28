---
title: "What is a module?"
description: "What a wubl module is, why each one runs apart from the studio, how the studio draws the same controls for every module, and why LOAD checks it first."
---

# What is a module?

In wubl, every instrument and every effect is a **module**. The drum kit, the acid bass and the delay you used in [your first track](/start/first-track) are modules, and so is anything you [load by address](/guides/load-a-module) or the agent writes. This page explains what a module is and why wubl treats modules the way it does.

## A small, separate program

A module is a small program that makes or changes sound. It runs on its own, sealed off from the studio and from the other modules. It can't see your song, your files or your other tracks. It hears one thing from the studio, again and again: "render this block of audio", with the notes and parameter changes that fall inside it. It answers with the audio, and that's all.

![Diagram: the STUDIO box holds the clock, your song and files, the mixer and every track and clip. Arrows go to sealed module boxes (acid, delay) saying "render block + notes" and come back as "audio". A third module has crashed: it is marked STOPPED, its track is muted, and the song plays on.](/img/module-sealed.svg)

Because a module only ever renders the block it's asked for, the studio stays in charge of time. See [How wubl keeps time](/concepts/time).

## Why modules are kept apart

Anyone can write and publish a module, so wubl doesn't have to trust one to let you play it.

- A module can't reach your song or your data.
- The studio closes a module that crashes or stops answering and marks it **Stopped**. A stopped instrument falls silent. The studio skips a stopped effect. Other tracks keep playing.
- A module can't hold up the clock. The studio never waits for one.

## Modules declare, the studio draws

A module doesn't build its own controls in the studio. It declares what it is, and the studio draws the rest:

| The module declares | The studio gives it |
|---|---|
| it's an instrument | the instrument place on a track, the keyboard and a piano roll |
| it's an effect | a place in a track's chain, with audio routed through it |
| its drum voices | a step sequencer with one row per voice |
| note effects | choices in the tracker's FX column |
| its parameters, in pages | encoders and PARAMS rows for each page, with units and ranges |
| a screen of its own | a SURFACE that shows it |
| a colour | its name and the border of its screen |

So a new instrument gets the same encoders, the same keys and the same status dot as every other one. You learn wubl once, and every module plays the same way. A module that draws no screen of its own still gets a full page of parameters.

A page holds at most four parameters, one for each encoder: **Q**, **W**, **E** and **R**, always in that order and always in the same colours.

## Why LOAD checks a module first

When you load a module by address, wubl tries it out before it goes anywhere near a track. It fetches the module, starts it on its own, and waits for it to say what it is. Then it asks it to render one silent block and checks the answer.

Only a module that passes is placed. One that fails shows the reason, and your song isn't touched. If what the address points at isn't a module wubl can play, wubl says **not a wubl module**.

A module the agent writes goes through the same checks, and is also played once, with a note or a tone, to make sure its sound stays within bounds.

## Where modules come from

- **Bundled modules** come with wubl. They're listed in the BROWSER, and on [Every bundled module](/reference/modules).
- **Loaded modules** are published by their authors and loaded by address. They show in the BROWSER with **↓**. A [song file](/guides/save-and-open#which-module-version-plays) can carry the version used when it was saved.
- **Written modules** are written by the agent in your studio. They show with **✦**. The studio keeps their code in this browser and includes it in a song zip.

## Related

- [Load a module](/guides/load-a-module).
- [Shape the sound](/guides/shape-the-sound).
- Writing a module of your own: see the [developer docs](https://docs.wubl.one/dev/start/first-module.html), and the [protocol](https://docs.wubl.one/dev/protocol/) for how the studio and a module talk.
