---
title: "Save and open projects"
description: "Keep songs in the project library with named versions, save and open song files, and start a new song or reopen the demo."
---

# Save and open projects

wubl saves your song in the browser as you work, so it's still there when you come back. To keep a copy, share it or move it to another machine, you save it as a file. This page covers both, and how to start over.

## Your song is saved as you work

Every change is saved in this browser a moment after you make it. Close the tab, open [wubl.one](https://wubl.one) again, and the studio opens where you left off.

::: warning
Everything on this page except files lives in this browser's storage, in this profile. Clearing your site data removes it, and other browsers and other machines don't see it. Save a file of anything you want to keep.
:::

## Keep songs in the project library

The library holds as many songs as you like, each with its own saved versions. Open it with **FILE → Projects…** or **⌘O**. The **PROJECTS** dialog lists your songs, most recently changed first. Type in the search field to find one by name or by version label.

- **+ NEW** starts a new song.
- **OPEN** opens the selected song. **ENTER** does the same, and **ESC** closes the dialog.
- **DUPLICATE** makes a copy named "… copy". The copy starts with no versions.
- **RENAME** gives the song a new name. Press **ENTER** to keep it.
- **DELETE** removes the song and its versions from the library, after you confirm. The song on screen stays open.

While a library song is open, every change is saved to it as you work.

## Save a version

A version is a named snapshot of the song that you can go back to.

1. Press **⌘⇧S**, or click **SAVE VERSION** in the PROJECTS dialog.
2. Type a label, or keep the suggested "version 2", and press **ENTER**.

The first time you save a version, the song on screen joins the library. To go back to a version, open PROJECTS, select the version under its song, and click **RESTORE**. **⌘Z** straight after brings back what you had.

## Save a file

Choose **FILE → Save**, or press **⌘S**. The browser downloads the song as a file named after it, for example **late-tram-home.wubl.json**. A new song is called **untitled**. In the PROJECTS dialog, **FILE ⤓** downloads the selected song, and **SHARE** copies it to the clipboard so you can paste it to someone.

The file holds the whole song: tempo, swing, tracks, modules and their settings, sends, returns, clips, scenes and the timeline.

Some of what a song uses lives only in this browser, so a plain file would open elsewhere without it. A song like that saves as **late-tram-home.wubl.zip** instead: the song plus

- each module written in this studio (by the agent or in the BENCH),
- each imported, recorded or generated sample the song plays, with its name, licence and where it came from,
- a copy of each module loaded by address: the author's signed manifest and the module's files.

**SHARE** downloads the zip too, because the clipboard can't carry modules or samples. Built-in modules don't go in the file: every studio has them. If something the song uses is missing from this browser, the save still goes ahead and the status bar says how many things stayed out.

When the song opens, wubl still fetches a [module loaded by address](/guides/load-a-module) from its address first. If the address can't be reached (you're offline, or it's gone), wubl checks the copy instead: it must be the module that address names, signed by its author, with every byte unchanged. Only then does it play. The module shows a **COPY** mark on its card, and the inspector says it "plays the copy saved with the song". A copy that fails the check is refused, and the module stays stopped. Each time a module loads from its address, the studio keeps a copy in this browser, so the next save can include it.

## Open a file

A **.wubl.zip** or **.wubl.json** opens in any of three ways:

- Choose **FILE → Open song file…**, or click **OPEN FILE** in the PROJECTS dialog, and pick the file.
- Drop the file anywhere on the studio. Audio files dropped the same way still import as samples.
- Ask the agent to open it: it can take the file's bytes or a link to it.

The song goes on screen and becomes a new project in **PROJECTS**. The project that was open keeps what it had. The status bar says what came with the file, for example "opened late tram with 2 modules and 3 samples".

What the zip carries is kept in this browser:

- Modules written in a studio run, and they appear in the LOAD list.
- Samples appear in SAMPLES and play in their clips.
- Copies of modules loaded by address are kept for when the address can't be reached. Before such a copy runs, the studio checks the author's signature, the address and every file, as it does for a module it fetches.

Anything the song uses that isn't in the file stays as it was. A module written elsewhere shows as stopped, a clip whose sample isn't here plays silence, and a module loaded by address is fetched from its address. The status bar counts the modules and samples that are missing, for example "1 module or sample it uses is not on this machine". If this browser's sample storage is full, the samples that don't fit are left out and their clips stay silent.

If the file isn't a wubl project, the status bar says so and nothing changes. A zip whose modules or samples were changed after saving is refused.

## Start a new song

- **FILE → New** gives you an empty song.
- **FILE → Demo song** opens **late tram home**, the song wubl opens with the first time.
- **FILE → Starter groove** opens a small groove in GROOVE.

Each of these replaces the current song, and stops playback. Press **⌘Z** straight after to get the old song back.

## Undo and redo

**⌘Z** undoes and **⌘⇧Z** redoes. See [Undo and the history](/guides/undo-and-history).

## What a song file doesn't hold

- **Layouts.** Layouts belong to you, not the song, and stay in this browser. **FILE → Save layout as file** downloads the current layout as **wubl-layout.json**.
- **Built-in modules.** Every studio has them, so the file only names them.
- **Samples and modules, in a .wubl.json.** Only a .wubl.zip carries them. A song that uses any always saves as a zip.
- **The agent's key.** It stays in this browser.
- **Presets.** [Presets](/guides/presets) belong to the module and stay in this browser.

## Related

- [Mix and export](/guides/mix-and-export) to render a WAV.
- [The desktop app](/guides/desktop-app) keeps its own saved song, separate from the browser's.
