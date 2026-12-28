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

Close the tab, open [wubl.one/app](https://wubl.one/app/) again, and the studio opens where you left off.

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

![The open FILE menu: PROJECT · late tram home, New project ⌘⌥N, New from, Projects… ⌘O, Recent, Project info… ⌘⇧I, Save version ⌘S, Import, Export, and "saved · autosave on" at the foot.](/img/file-menu.webp)

Anything that puts a new song on screen makes it a new project, so the project you were in keeps what it had.

## Keep songs in PROJECTS

Open PROJECTS with **FILE → Projects…** or **⌘O**. It lists your songs in a table with their tags, tempo, key, length, tracks, versions and when they last changed. The open one has an orange dot.

![The PROJECTS window: a search field and a table with one song, late tram home, with its tempo, length, tracks and update time; on the right, PROJECT INFO with title, authors, tags and about fields, facts read from the song, and buttons OPEN NOW, SAVE VERSION, DUPLICATE, FILE, SHARE and DELETE.](/img/projects.webp)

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

Some of what a song uses lives only in this browser, so a plain file would open elsewhere without it. A song like that saves as **late-tram-home.wubl.zip** instead: the song plus

- each module written in this studio (by the agent or in the BENCH),
- each imported, recorded or generated sample the song plays, with its name, licence and where it came from,
- a copy of each available [module loaded by address](/guides/load-a-module), including the author's signed record and the module's files.

**SHARE** downloads the zip too, because the clipboard can't carry modules or samples. Built-in modules don't go in the file: every studio has them. If something the song uses is missing from this browser, the save still goes ahead and the status bar says how many things stayed out.

When you load a module by address, the studio keeps a copy in this browser for the next save. A song can use two versions of a module at the same address. The zip keeps each version separately.

## Open a file

A **.wubl.zip** or **.wubl.json** opens in any of three ways:

- Choose **FILE → Import → Song file (.wubl.zip, .wubl.json)…**, or click **OPEN FILE** in PROJECTS, and pick the file.
- Drop the file anywhere on the studio. Audio files dropped the same way still import as samples.
- Ask the agent to open it: it can take the file's bytes or a link to it.

The song goes on screen and becomes a new project in **PROJECTS**. The project that was open keeps what it had. The status bar says what came with the file, for example "opened late tram as a new project with 2 modules and 3 samples".

What the zip carries is kept in this browser:

- Modules written in a studio run, and they appear in the LOAD list.
- Samples appear in SAMPLES and play in their clips.
- The studio checks each signed module against its address, the author's signature and the contents of every file.

If a module written in another studio is missing here, it shows as **Stopped**. A clip with a missing sample plays silence. The status bar counts missing items, for example "1 module or sample it uses is not on this machine". If this browser's sample storage is full, the samples that don't fit are left out.

If the file isn't a wubl project, the status bar says so and nothing changes. The studio also refuses a zip if a module or sample no longer matches its saved contents.

### Which module version plays

When the zip includes a verified copy, the song uses that version even if the author has published a newer one. If an older song includes a copy without naming the version, wubl remembers the version it verified. Saving again keeps that choice.

If you see **COPY** on the module card, the inspector says it “plays the copy saved with the song”. This can happen while you're online.

If the song names a particular version without including its files, wubl looks for that exact version. If an older song has only the address, wubl looks up the module there. When that address is unavailable, the studio can verify and use a copy it kept earlier.

A missing file listed in a signed copy can prevent the zip from opening. If the studio can't verify the signature on an older copy with no version selected, the song can open with that module **Stopped**. The studio won't silently substitute a different version. Open an intact copy of the song or [load a replacement](/guides/load-a-module) yourself.

## Undo and redo

**⌘Z** undoes and **⌘⇧Z** redoes. See [Undo and the history](/guides/undo-and-history).

## What a song file doesn't hold

- **Layouts.** Layouts belong to you, not the song, and stay in this browser. **LAYOUT → Save layout as file** downloads the current layout as **wubl-layout.json**.
- **Built-in modules.** The song identifies which ones to use. The studio supplies their files.
- **Samples and module files in a .wubl.json.** Only a .wubl.zip carries these files. A .wubl.json can still name a module by address.
- **The agent's key.** It stays in this browser.
- **Presets.** [Presets](/guides/presets) belong to the module and stay in this browser.

## Related

- [Mix and export](/guides/mix-and-export) to render a WAV.
- [The desktop app](/guides/desktop-app) keeps its own saved song, separate from the browser's.
