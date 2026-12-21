# Licences

A song has one licence, and it covers the song and every part made in it: modules written here, clips, presets and
samples. The exception is a sample whose ABOUT names its own licence: a sound from someone else keeps theirs.

| Where | What |
|---|---|
| SETTINGS › SHARING › Default licence | for new songs, and for publishing anything that names none (EVERYTHING OF MINE) |
| PROJECT INFO › LICENCE (⌘⇧I) | the open song's licence (`Project.meta.license`) |
| PUBLISH › LICENCE | the same value, changeable just before sending |

The list (`apps/studio/src/licenses/catalogue.ts`) opens with what music uses. First comes all rights reserved
(`LicenseRef-All-Rights-Reserved`, the default), then Creative Commons 4.0, CC0, the Public Domain Mark, the
Unlicense and the Free Art License. Next come licences used for code, then every licence SPDX lists (`spdx.json`,
regenerated with `pnpm licenses:update`). Each one links to its official text.

## On the wire and in files

- Every item event and NIP-5D manifest carries `["license", "<id>"]` and the `license:<id>` facet. wubl writes
  all rights reserved instead of leaving the tag out. An unlisted song's event carries nothing readable, so it has
  no licence tag.
- Sample WAVs, both published and in `.wubl.zip` files, carry the licence in the RIFF `LIST/INFO` `ICOP` field
  (`licenses/wav.ts`). Changing the licence changes the file, so its hash changes too.
- A licence other than all rights reserved is part of each item's content hash. Changing it shows published items
  as MODIFIED.

## What a licence changes in the studio (`licenses/rules.ts`)

- **Your own restrictive licence** (all rights reserved, no derivatives, non-commercial): PUBLISH asks first.
  Enforcement is up to you; wubl is not a law firm and takes no part in licence disputes.
- **A song opened from DISCOVER** keeps the licence its signed event carried (`Project.meta.origin`). An event with
  no tag counts as all rights reserved.
  - All rights reserved or no derivatives: it can be played and studied, but PUBLISH refuses it.
  - Share-alike: the licence is locked to the same one.
  - Non-commercial: only non-commercial licences.
  - Otherwise publishing is open, and the published song links to the original (`a … remix`) and credits its author
    (`p … original`).
- Agents can read a song's licence and the default, but they never set either.
