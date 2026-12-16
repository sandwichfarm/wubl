---
"@wubl/engine": minor
"@wubl/studio": minor
---

File management. The song on screen is always a project, and the FILE button shows its name and whether it is saved. FILE is reorganised into submenus: New project, New from (empty, demo, starter, a copy), Projects…, Recent, Project info…, Save version, Import and Export. ⌘S now saves a version; ⌘⇧S downloads the song file. PROJECTS (⌘O) is a manager with a sortable table (tags, bpm, key, length, tracks, versions), tag filters, the selected project's info and versions, and a PERSIST button for the browser's storage. Songs carry project info (`Project.meta`: authors, tags, about, created) that travels in song files, and PROJECT INFO (⌘⇧I) shows it next to what the song says about itself (bpm, length, tracks, modules…). Agents read and write it with the new project_info tool, which refuses song fields and the removal of authors; the musician can lock it with the `info` lock. Fixed: New, Demo song, Starter groove and opening a file used to overwrite the open project; each now starts a new project.
