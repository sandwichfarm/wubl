# Direct manipulation: what was built

Steps: [ideation](01-ideation.md) → [mockups](02-mockups.md) → this. Checked headlessly by `tests/e2e/interactions.mjs` (42 checks, real pointer and key events). The structural edits are pure functions in `apps/studio/src/edit.ts`, unit-tested in `apps/studio/test/edit.test.ts`.

## Everywhere
- **No text highlighting.** The shell is `user-select: none`; text fields still select. Images and links can't be dragged.
- **No browser context menu.**
  - Every right-click is the studio's own.
  - Module frames block it too (`packages/device` runtime), so a module with no menu shows nothing.
  - A text field gets Cut / Copy / Paste / Select all.
  - Anywhere else gets a general menu: undo, redo, FIND, layouts, help.
- **Keyboard.** ⇧F10 (or the menu key) opens the menu of the selected thing. ↑↓ ENTER pick, ESC closes.
- **One gesture helper** (`ui/gesture.ts`). It captures the pointer, so releasing over a module frame still drops. A macOS ctrl-click is a right-click everywhere, never a press.
  - A drag starts after 4 px, so clicks stay clicks.
  - ⌥ at drop time copies (the cursor and a **+** badge show it). ESC cancels.
  - A label says what the drop will do.
  - One drag is one undo step.

## Menus
| Where | Items |
|---|---|
| Clip | Launch/Stop · Edit · Rename · **Duplicate** · Copy · Cut · Paste over · Length 1/2/4/8 · Place on timeline · Delete |
| Empty cell | New clip · Paste |
| Scene | Launch · Rename · **Duplicate scene** · Insert empty scene · Place on timeline · Delete scene |
| Track (GROOVE, TIMELINE, MIX headers) | Rename · Colour · **Duplicate track** · Mute · Solo · Editor · Back to timeline · Stop · Clear track |
| Mixer strip | Volume -6 dB · Pan centre · then the track menu |
| Region | **Duplicate** · Copy · Cut · Split at playhead · Loop it · Edit clip · Make unique · Delete |
| Empty lane | Place clip here · Place scene here · Paste here · Loop 4 bars from here · Add marker |
| Module (chain card, mixer chain) | **Duplicate** · Bypass · Open window · Show interface here · Copy/Paste settings · Move left/right · Reload · Remove |
| Parameter row | Reset to default · Copy value · Paste value |
| Browser row | Add to this track · Add to an empty track |
| ROLL note / empty | Duplicate after · Velocity · Quantise · Transpose · Delete / Add note · Select all · Quantise · Legato |
| Module window title | Show in its chain card · Fit to the screen · Close |

## Drags (⌥ copies)
| Drag | Drop | Move | ⌥ |
|---|---|---|---|
| Clip | any cell | moves; swaps with a full cell | copies (replaces a full cell) |
| Clip | the TIMELINE tab (opens it), then its own lane | places it at that bar | — |
| Scene | another scene | moves the row (its regions follow) | inserts a copy there |
| Track header | another header (any view) | moves the track and its lane | inserts a copy there |
| Region | time and/or another lane | moves (another track gets the clip too) | copies |
| Chain card title / mixer module | between cards, or a track header | reorders, or moves to another track | copies |
| Browser row | a track header, or between chain cards | adds the module exactly there | — |
| ROLL note(s) | steps and semitones | moves the selection | copies it (⌥-click alone still deletes) |

## The grid is fixed
A project has 8 tracks, 8 scene rows, and at most 2 effects per chain. So a copied track or scene takes the nearest empty one, and the rows between shift along. When there is no empty one, the studio says so and changes nothing. An instrument dropped on a track that has one is swapped (move) or replaced (copy); the label says which.

## Different from the mockups
- *Length*, *Colour*, *Velocity* and *Transpose* are rows of buttons inside the menu, not submenus: one click instead of two.
- Clips have no colour of their own (the track's colour is used), so the clip menu has no *Colour*; the track menu has it.
- Track *Delete* is *Clear track*: the grid keeps 8 tracks, so the place stays and its contents go.
- Painting in STEPS and a ruler menu were not in the approved scope. The lane menu covers the loop and markers.

## Known limits
- Modules loaded **by address** that don't use wubl's device runtime can still show the browser's menu inside their own frame. The shell can't reach into a sandboxed frame; every bundled module (and any built with `@wubl/device`) blocks it.
- Moving a clip to another slot while it plays: the track keeps playing that slot, which now holds the other clip. Moving tracks and scene rows keeps the right clip playing.

## Fixed on the way
- **Undo after removing a module** could restart it as "stopped (peer destroyed)". Remounting reused the same frame name while the old frame was still being torn down. Each mount now gets its own window id, and a module removed while loading isn't kept.
- **Reordering while playing.** The scheduler kept play state by position, so moving a track or a scene row (or undoing that) would have played another track's clip. Play state now follows its track and row.
- **ROLL selection** cleared on every edit (its reset effect tracked the clip object, not its id).
- **Right-click on faders, pan, encoders, chips, window bars and ROLL cells** acted like a left-drag (it set values, or added a note). They now ignore anything but the left button.
