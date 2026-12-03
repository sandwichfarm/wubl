/** Tracker-style piano on the bottom rows: Z row = white keys, A row = black keys. Offsets in semitones from C of the current octave. */
export const PIANO: Readonly<Record<string, number>> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12, l: 13, '.': 14,
};

export const ENCODER_KEYS = ['q', 'w', 'e', 'r'] as const;
export const ENCODER_COLORS = ['#3D7BFF', '#1FD18A', '#F4F4F4', '#FF6B1A'] as const;

export const KEYMAP: readonly { group: string; keys: string; does: string }[] = [
  { group: 'ANYWHERE', keys: 'SPACE', does: 'Play / stop' },
  { group: 'ANYWHERE', keys: '1 2 3 4', does: 'Centre view: groove · timeline · mix · scene tracker' },
  { group: 'ANYWHERE', keys: '⇧1 – ⇧5', does: 'Layout: compose · track · arrange · mix + deck · mix (then your own)' },
  { group: 'ANYWHERE', keys: '` / ⇧`', does: 'Next / previous pane (orange line = focus)' },
  { group: 'ANYWHERE', keys: '/  or ⌘K', does: 'Find any command, module, track, clip or view' },
  { group: 'ANYWHERE', keys: 'Q W E R + ↑/↓', does: 'Turn the selected module’s encoders (SHIFT fine)' },
  { group: 'ANYWHERE', keys: 'TAB / ⇧TAB', does: 'Next / previous parameter page (tracker: next track)' },
  { group: 'ANYWHERE', keys: 'Z S X D C V G B H N J M ,', does: 'Play notes · with REC on, write at the editor cursor' },
  { group: 'ANYWHERE', keys: '[ ]  - =', does: 'Octave · velocity (or drag the OCT / VEL chips)' },
  { group: 'ANYWHERE', keys: '⌘Z / ⌘⇧Z', does: 'Undo / redo' },
  { group: 'ANYWHERE', keys: '⌘C ⌘X ⌘V ⌘D', does: 'Copy · cut · paste · duplicate the selected clip' },
  { group: 'ANYWHERE', keys: '⇧M / ⇧S', does: 'Mute / solo the selected track' },
  { group: 'ANYWHERE', keys: 'RIGHT-CLICK · ⇧F10', does: 'Menu for what is under the pointer · for the selection' },
  { group: 'ANYWHERE', keys: 'DRAG · ⌥DRAG · ESC', does: 'Move clips, scenes, tracks, regions, modules, notes · copy them · cancel' },
  { group: 'ANYWHERE', keys: '⌘S / ⌘E', does: 'Save project file / export WAV' },
  { group: 'GROOVE', keys: 'ARROWS · ENTER', does: 'Move · launch the clip, or make one in an empty slot' },
  { group: 'GROOVE', keys: '⇧ENTER · BACKSPACE', does: 'Launch the scene · delete the clip' },
  { group: 'GROOVE', keys: 'DOUBLE-CLICK · F2', does: 'Rename a track or scene · open a clip in the editor' },
  { group: 'GROOVE', keys: 'DRAG · ⌥DRAG', does: 'A clip onto a cell (swaps) · a scene or track header onto another · ⌥ copies' },
  { group: 'CHAIN', keys: 'DRAG TITLE · ⌥', does: 'Reorder effects, or carry a module to another track · ⌥ copies' },
  { group: 'BROWSER', keys: 'DRAG', does: 'Drop a module on a track header or between chain cards' },
  { group: 'TIMELINE', keys: 'ENTER · ⇧ENTER', does: 'Place the selected clip · the whole scene (with a marker) at the position' },
  { group: 'TIMELINE', keys: 'DRAG · EDGES · ⇧', does: 'Move · trim a region (bar grid; SHIFT beats) · double-click opens it' },
  { group: 'TIMELINE', keys: '⌥DRAG · UP/DOWN', does: 'Copy a region · drag it to another track' },
  { group: 'TIMELINE', keys: '←→ · ⌥←→ · HOME', does: 'Move the position · nudge the region · song start' },
  { group: 'TIMELINE', keys: '⌘D · ⌘C ⌘X ⌘V · BKSP', does: 'Duplicate · copy, cut, paste at the position · delete' },
  { group: 'TIMELINE', keys: 'L · RULER DRAG', does: 'Loop the selected region (or toggle) · draw the loop brace' },
  { group: 'TIMELINE', keys: '● + LAUNCH · ↩', does: 'Record GROOVE launches as regions · hand every track back' },
  { group: 'DECK', keys: 'PADS · ENCODERS', does: 'Launch / stop the selected scene · Q vol W pan E R the module page' },
  { group: 'ROLL', keys: 'CLICK · DRAG · ⌥CLICK', does: 'Add · lengthen · delete; ⇧CLICK selects several' },
  { group: 'ROLL', keys: 'DRAG NOTE · ⌥DRAG', does: 'Move the selected notes · copy them' },
  { group: 'ROLL', keys: '⇧↑↓ · ⌘⇧↑↓ · ⌥↑↓', does: 'Transpose · by octave · velocity' },
  { group: 'STEPS', keys: 'ENTER · ⇧ENTER · ⌥↑↓', does: 'Toggle · cycle velocity · velocity' },
  { group: 'TRACKER', keys: 'ARROWS · TAB', does: 'Move through NOTE / VEL / FX · next track' },
  { group: 'TRACKER', keys: '0 · ⇧↑↓ · ⌥⇧↑↓', does: 'OFF (with REC) · change value · by 16 / an octave' },
  { group: 'TRACKER', keys: 'ENTER on FX', does: 'Pick a note FX or a parameter lock the module declared' },
  { group: 'PANES', keys: '○ AUTO / ● PIN · ⤢ · —', does: 'Follow the selection or keep a view · maximise · collapse' },
  { group: 'PANES', keys: 'ESC', does: 'Restore a maximised pane · focus the centre' },
];
