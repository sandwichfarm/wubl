---
title: "Save and open projects"
description: "How wubl keeps your song in the browser, how to save it as a file and open it again, and how to start a new song or reopen the demo."
---

# Save and open projects

wubl saves your song in the browser as you work, so it's still there when you come back. To keep a copy, share it or move it to another machine, you save it as a file. This page covers both, and how to start over.

## Your song is saved as you work

Every change is saved in this browser a moment after you make it. Close the tab, open [wubl.one](https://wubl.one) again, and the studio opens where you left off.

The browser keeps one song at a time this way. Starting a new song, or opening one, replaces it.

::: warning
The saved song lives in this browser's storage, in this profile. Clearing your site data removes it, and other browsers and other machines don't see it. Save a file of anything you want to keep.
:::

## Save a file

Choose **FILE → Save**, or press **⌘S**. The browser downloads the song as a file named after it, for example **late-tram-home.wubl.json**. A new song is called **untitled**.

The file holds the whole song: tempo, swing, tracks, modules and their settings, clips, scenes and the timeline.

## Open a file

1. Choose **FILE → Open…**.
2. Pick a **.wubl.json** file.

The song replaces the one in the studio. If the file isn't a wubl project, the status bar says so and nothing changes.

## Start a new song

- **FILE → New** gives you an empty song.
- **FILE → Demo song** opens **late tram home**, the song wubl opens with the first time.
- **FILE → Starter groove** opens a small groove in GROOVE.

Each of these replaces the current song, and stops playback. Press **⌘Z** straight after to get the old song back.

## Undo and redo

**⌘Z** undoes and **⌘⇧Z** redoes. The **↶** and **↷** buttons in the header do the same. A drag or an encoder turn counts as one step.

## What a song file doesn't hold

- **Layouts.** Layouts belong to you, not the song, and stay in this browser. **FILE → Save layout as file** downloads the current layout as **wubl-layout.json**.
- **Loaded modules.** The song refers to a [loaded module](/guides/load-a-module) by its address, so the studio fetches it again when you open the song.
- **Modules the agent wrote.** Their code stays in the browser where they were written. On another machine, they show as stopped until the same module is there too.
- **The agent's key.** It stays in this browser.

## Related

- [Mix and export](/guides/mix-and-export) to render a WAV.
- [The desktop app](/guides/desktop-app) keeps its own saved song, separate from the browser's.
