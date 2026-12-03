# Direct manipulation: ideation

Goal: wubl should feel like an instrument, not a web page.
- No text highlighting anywhere.
- No browser context menu anywhere.
- Right-click gives a context menu on everything you can act on.
- Drag moves things, ⌥-drag copies them.

## 0. Foundations (one place each)

| Piece | What it does |
|---|---|
| **No selection** | `user-select: none` on the whole shell. Text inputs (rename fields, FIND, paste address) opt back in, so you can still select inside them. |
| **No browser menu** | One window-level `contextmenu` listener calls `preventDefault()` everywhere except inside text inputs. The device runtime does the same inside module frames, so a module that has no menu of its own shows nothing. |
| **`ContextMenu` component** | One menu, opened at the pointer: `store.menu = { x, y, items }`. It reuses `Menu.svelte`'s look: items, hints with the key, headers, danger items, separators. ESC or a click outside closes it. It flips at the screen edges and works from the keyboard (↑↓ ENTER; the ≣ key or ⇧F10 opens it on the focused thing). |
| **`dragGesture` helper** | One pointer-capture helper. Nothing happens until the pointer moves 4 px, so a plain click stays a click. ⌥ held at drop time = copy (the cursor shows `copy` and a ＋ badge on the ghost). ESC cancels. It reports the drop target through `data-drop` attributes. All drags go through it, so they all behave the same. |
| **One undo step** | Each drag and each menu action is one history entry, as module bursts already are. |

## 1. Context menus: where and what

| Target | Menu |
|---|---|
| **Clip cell** (GROOVE) | Launch · Edit · Rename · **Duplicate** (to the next free slot) · Copy · Cut · Paste · Length 1/2/4/8 · Colour ▸ · Delete |
| **Empty clip cell** | New clip · Paste |
| **Scene** | Launch · Rename · **Duplicate scene** (inserts a row with copies of every clip) · Insert empty scene · Place on timeline · Delete |
| **Track header** (GROOVE, TIMELINE, MIX) | Rename · Colour ▸ · **Duplicate track** (clips, chain, mix) · Mute · Solo · Editor ▸ · Plays from TL/GROOVE · Delete track |
| **Timeline region** | **Duplicate** (right after) · Copy · Cut · Delete · Loop it · Split at playhead · Edit clip · Make unique (copy its clip into a new slot) |
| **Timeline lane, empty** | Place clip here · Place scene here · Paste here |
| **Ruler / marker** | Set loop here · Add marker · Rename marker · Remove marker |
| **Chain card** (module) | **Duplicate** (same kind, same params, put right after) · Bypass · Open window · Show UI here · Reload · Move left/right · Copy params · Paste params · Remove |
| **Note** (ROLL) | Duplicate · Delete · Velocity ▸ · Quantise · Transpose ±1/±12 |
| **Step** (STEPS) | Accent · Velocity ▸ · Clear row · Fill every 2/4 |
| **Mixer strip / fader / pan** | Reset to 0 dB / centre · Mute · Solo · Open chain |
| **Browser module** | Add to this track · Add to new track · Open info |
| **Param row / encoder** | Reset to default · Copy value · Paste value · Automate (later) |
| **Module window title bar** | Dock in card · Fit to screen · Close |

## 2. Click-and-drag: where

| Drag | Plain drag | ⌥-drag |
|---|---|---|
| **Clip cell → clip cell** (any track, any scene) | Move | **Duplicate** |
| **Scene → scene row** | Reorder scenes | Duplicate the scene there |
| **Track header → between tracks** | Reorder tracks | Duplicate the track |
| **Timeline region** (move exists today) | Move (also to another track) | **Duplicate** |
| **Clip cell → timeline lane** | Place it (as ENTER does) | — |
| **Chain card → chain position** | Reorder the effects (the instrument stays first) | Duplicate the module |
| **Chain card → another track's strip** (MIX) | Move the module to that track | Copy it there |
| **Browser row → track / chain slot** | Add the module exactly there | — |
| **ROLL notes** (move exists today) | Move | **Duplicate** the selection |
| **ROLL empty area** | Rubber-band select | — |
| **STEPS** | Paint a row (drag across steps) | Erase |

## 3. Other ideas (later, not in this PR unless you want them)
- Multi-select clips with ⇧/⌘-click, then duplicate or drag them together.
- Drop an audio file onto a track (needs a sampler module).
- Drag the clip-length edge in GROOVE.
- Double-click an empty lane to make a clip there.
- Colour swatches you can drag onto clips and tracks.

## Proposed scope for this PR
1. Foundations: no selection, no browser menu (shell and module frames), ContextMenu, dragGesture.
2. Context menus on: clip cell, empty cell, scene, track header, timeline region, empty lane, chain card, mixer strip, browser row, ROLL note.
3. Drags:
   - clip ↔ clip (move / ⌥ duplicate);
   - scene reorder / ⌥ duplicate;
   - track reorder / ⌥ duplicate;
   - region ⌥-drag duplicate (and moving it to another track);
   - clip → timeline;
   - chain card reorder / ⌥ duplicate;
   - browser → track;
   - ROLL ⌥-drag duplicate.
4. Help (`?`), FIND and the status hints list the new gestures; e2e checks for each; screenshots in the PR.

*Approved as proposed (2026-12-03). What was built, and where it differs: [03-built.md](03-built.md).*
