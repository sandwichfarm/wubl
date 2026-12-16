---
title: "Save and open projects"
description: "Every song is a project: manage them in PROJECTS, give them tags and authors, save versions, and save and open song files."
---

# Save and open projects

wubl saves your song in the browser as you work, so it's still there when you come back. To keep a copy, share it or move it to another machine, you save it as a file. This page covers both, and how to start over.

## Your song is saved as you work

The song on screen is always a project, and every change is saved into it a moment after you make it. The **FILE** button in the header shows the project's name, with a dot that says where it stands:

- **green**: saved.
- **yellow**: a change is about to be saved.
- **hollow**: the browser refused storage, so the song isn't kept.

Close the tab, open [wubl.one](https://wubl.one) again, and the studio opens where you left off.

::: warning
Everything on this page except files lives in this browser's storage, in this profile. Clearing your site data removes it, and other browsers and other machines don't see it. Save a file of anything you want to keep. **PERSIST** in PROJECTS asks the browser not to clear the storage when space runs low.
:::

## The FILE menu

| Item | What it does |
| --- | --- |
| **New project** (**⌘⌥N**) | Starts an empty song as a new project. |
| **New from →** | **Empty song**, **Demo song** (**late tram home**), **Starter groove**, or **Copy of this project**, each as a new project. |
| **Projects…** (**⌘O**) | Opens PROJECTS. |
| **Recent →** | Your other projects, most recently changed first. |
| **Project info…** (**⌘⇧I**) | Opens PROJECT INFO. |
| **Save version** (**⌘S**) | Keeps the song as it is now as the next version. |
| **Import →** | **Sample…** (**⌘I**), or **Song file (.wubl)…**, which opens a file as a new project. |
| **Export →** | **Mix or stems…** (**⌘E**), the song or a scene as a WAV, **Bounce to a clip…** (**⌘B**), **Song file (.wubl)** (**⌘⇧S**) and **Copy song to clipboard**. |

Anything that puts a new song on screen makes it a new project, so the project you were in keeps what it had.

## Keep songs in PROJECTS

Open PROJECTS with **FILE → Projects…** or **⌘O**. It lists your songs in a table with their tags, tempo, key, length, tracks, versions and when they last changed. The open one has an orange dot.

- Type in the search field to find a song by name, tag, author, about text or version label.
- Click a tag above the table to show only songs with that tag. Click more tags to narrow it further.
- Sort by updated, created, name, tempo or length with **SORT**, or click a column header.
- **+ NEW** starts an empty song, the demo or the starter groove. **OPEN FILE** opens a song file.

The panel on the right shows the selected song's info and versions:

- **OPEN** opens it. **ENTER** or a double-click does the same, and **ESC** closes PROJECTS.
- **DUPLICATE** makes a copy named "… copy", with no versions.
- Change **TITLE** to rename it.
- **FILE ⤓** downloads it, and **SHARE** copies it to the clipboard so you can paste it to someone.
- **DELETE** removes it and its versions, after you confirm. If it's the open song, it stays on screen.

## Project info

**FILE → Project info…** or **⌘⇧I** shows the open project's info. PROJECTS shows the same for the selected song.

- **TITLE**, **AUTHORS**, **TAGS** and **ABOUT** are yours to write. They're saved in the song, so they travel with its file. Press **ENTER** in **TAGS** to add a tag, and click a tag to remove it.
- **FROM THE SONG** comes from the song itself: tempo, swing, length, tracks, clips, modules and samples. It's kept up to date and you can't type in it. **KEY** shows the key from the brief.

The agent can read and write the same info. To stop it, lock **INFO** in BRIEF › LOCKED FROM AGENTS.

## Save a version

A version is a named snapshot of the song that you can go back to.

1. Press **⌘S**, or choose **FILE → Save version**. To name it, click **SAVE VERSION** in PROJECTS and type a label.
2. To go back, open PROJECTS, select the version, and click **RESTORE**. Press **⌘Z** straight after to bring back what you had.

## Save a file

Choose **FILE → Export → Song file (.wubl)**, or press **⌘⇧S**. The browser downloads the song as a file named after it, for example **late-tram-home.wubl.json**.

The file holds the whole song: tempo, swing, tracks, modules and their settings, sends, returns, clips, scenes, the timeline and the project info.

If the song uses modules written in this studio (by the agent or in the BENCH), their code lives only in this browser, so a plain file would open elsewhere with those modules stopped. Such a song saves as **late-tram-home.wubl.zip** instead: the song plus each of those modules. Opening the zip on another machine brings the modules with it: they run, and they appear in the LOAD list. **SHARE** downloads the zip too, because the clipboard can't carry modules. Modules loaded by address, and the built-in ones, aren't put in the file: the studio fetches them again when the song opens. Imported samples aren't in the file yet either.

## Open a file

1. Choose **FILE → Import → Song file (.wubl)…**, or click **OPEN FILE** in PROJECTS.
2. Pick a **.wubl.json** or **.wubl.zip** file.

The song opens as a new project. If the file isn't a wubl project, the status bar says so and nothing changes. A zip whose modules were changed after saving is refused.

## Undo and redo

**⌘Z** undoes and **⌘⇧Z** redoes. See [Undo and the history](/guides/undo-and-history).

## What a song file doesn't hold

- **Layouts.** Layouts belong to you, not the song, and stay in this browser. **LAYOUT → Save layout as file** downloads the current layout as **wubl-layout.json**.
- **Loaded modules.** The song refers to a [loaded module](/guides/load-a-module) by its address, so the studio fetches it again when you open the song.
- **Modules the agent wrote.** Their code stays in the browser where they were written. On another machine, they show as stopped until the same module is there too.
- **The agent's key.** It stays in this browser.
- **Presets.** [Presets](/guides/presets) belong to the module and stay in this browser.

## Related

- [Mix and export](/guides/mix-and-export) to render a WAV.
- [The desktop app](/guides/desktop-app) keeps its own saved song, separate from the browser's.
