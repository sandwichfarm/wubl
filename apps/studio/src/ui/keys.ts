/** Tracker-style piano on the bottom rows: Z row = white keys, A row = black keys. Offsets in semitones from C of the current octave. */
export const PIANO: Readonly<Record<string, number>> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12, l: 13, '.': 14,
};

export const ENCODER_KEYS = ['q', 'w', 'e', 'r'] as const;
export const ENCODER_COLORS = ['#3D7BFF', '#1FD18A', '#F4F4F4', '#FF6B1A'] as const;

/** What the nostr chords open: Discover, the Publish review, the publish queue drawer. */
export type NostrChord = 'discover' | 'publish' | 'queue' | 'profile' | 'feed';
const CHORDS: Readonly<Record<string, NostrChord>> = { KeyD: 'discover', KeyP: 'publish', KeyU: 'queue', KeyY: 'profile', KeyF: 'feed' };

/**
 * ⌘⇧D, ⌘⇧P, ⌘⇧U, ⌘⇧Y, ⌘⇧F (Ctrl elsewhere), read from the physical key. App calls it in capture and prevents the browser's own
 * (bookmark all tabs, print or a private window). The queue is not ⌘⇧Q: that is Log Out on macOS.
 */
export function nostrChord(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'code'>): NostrChord | null {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return null;
  return CHORDS[e.code] ?? null;
}

export const KEYMAP: readonly { group: string; keys: string; does: string }[] = [
  { group: 'ANYWHERE', keys: 'SPACE', does: 'Play / stop' },
  { group: 'ANYWHERE', keys: '1 2 3 4 5', does: 'Centre view: groove · timeline · mix · scene tracker · record' },
  { group: 'RECORD', keys: 'ENTER', does: 'Record a take · again: stop (twice: at once)' },
  { group: 'RECORD', keys: 'ESC', does: 'Throw the recording take away' },
  { group: 'ANYWHERE', keys: '⇧1 – ⇧5', does: 'Layout: compose · track · arrange · mix + deck · mix (then your own)' },
  { group: 'ANYWHERE', keys: '` / ⇧`', does: 'Next / previous pane (orange line = focus)' },
  { group: 'ANYWHERE', keys: '/  or ⌘K', does: 'Find any command, module, track, clip or view' },
  { group: 'ANYWHERE', keys: '⌘,', does: 'Settings: every preference in one place (right-click a control for its own)' },
  { group: 'ANYWHERE', keys: 'Q W E R + ↑/↓', does: 'Turn the selected module’s encoders (SHIFT fine)' },
  { group: 'ANYWHERE', keys: 'TAB / ⇧TAB', does: 'Next / previous parameter page (tracker: next track)' },
  { group: 'ANYWHERE', keys: 'Z S X D C V G B H N J M ,', does: 'Play notes · with REC on, write at the editor cursor' },
  { group: 'ANYWHERE', keys: '[ ]  - =', does: 'Octave · velocity (or drag the OCT / VEL chips)' },
  { group: 'ANYWHERE', keys: '⌘Z / ⌘⇧Z', does: 'Undo / redo' },
  { group: 'ANYWHERE', keys: '⌘⇧H', does: 'History: every step, YOU or AGENT; click one to jump there' },
  { group: 'ANYWHERE', keys: '⌘⇧U', does: 'Publish queue: signing, uploading, sending · pause, retry, cancel' },
  { group: 'ANYWHERE', keys: '⌘C ⌘X ⌘V ⌘D', does: 'Copy · cut · paste · duplicate the selected clip' },
  { group: 'ANYWHERE', keys: '⇧M / ⇧S', does: 'Mute / solo the selected track' },
  { group: 'ANYWHERE', keys: '⇧A', does: 'Show / hide every track’s automation lane on the TIMELINE (A on a track: just that one)' },
  { group: 'ANYWHERE', keys: '⌥⇧A', does: 'Show / hide every automated param as its own lane, side by side' },
  { group: 'ANYWHERE', keys: 'RIGHT-CLICK · ⇧F10', does: 'Menu for what is under the pointer · for the selection' },
  { group: 'ANYWHERE', keys: 'DRAG · ⌥DRAG · ESC', does: 'Move clips, scenes, tracks, regions, modules, notes · copy them · cancel' },
  { group: 'ANYWHERE', keys: '⌘S / ⌘⇧S', does: 'Save a version of the project (it autosaves too) / export the song file (.wubl)' },
  { group: 'ANYWHERE', keys: '⌘E', does: 'Export the mix or stems' },
  { group: 'ANYWHERE', keys: '⌘I', does: 'Import a sample (WAV AIFF FLAC MP3 OGG) into the selected slot · or drop files on a cell' },
  { group: 'ANYWHERE', keys: '⌘B', does: 'Bounce to audio: a clip, scene row or the loop into a new audio clip' },
  { group: 'ANYWHERE', keys: '⇧R', does: 'Arm / disarm the selected track; then ● + launch an empty cell records a take' },
  { group: 'ANYWHERE', keys: '⌘O / ⌘⌥N', does: 'Projects: open, search by name or tag, duplicate, rename, delete / start a new project' },
  { group: 'ANYWHERE', keys: '⌘⇧I', does: 'Project info: title, authors, tags, about, and what the song says about itself' },
  { group: 'ANYWHERE', keys: '⌘⇧P', does: 'Publish: see what of this song isn’t out yet, then send it to your relays and servers' },
  { group: 'ANYWHERE', keys: '⌘⇧D', does: 'Discover modules, presets and songs from the people you follow, their follows, or everyone' },
  { group: 'ANYWHERE', keys: '⌘⇧Y', does: 'Your profile: who you are on Nostr, your latest note and article, and your projects' },
  { group: 'ANYWHERE', keys: '⌘⇧F', does: 'Feed: songs, modules and comments from the people you follow, their follows, or everyone' },
  { group: 'GROOVE', keys: 'ARROWS · ENTER', does: 'Move · launch the clip, or make one in an empty slot' },
  { group: 'GROOVE', keys: '⇧ENTER · BACKSPACE', does: 'Launch the scene · delete the clip' },
  { group: 'GROOVE', keys: 'LAUNCH WHILE STOPPED', does: 'Plays only GROOVE (the song waits) · +SONG brings it in under the clip · stopping the last clip stops' },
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
  { group: 'WAVE', keys: 'DRAG EDGES · DRAG', does: 'Trim the region · shift it inside the sample' },
  { group: 'WAVE', keys: 'SLICE → STEPS', does: 'Cut at the markers: slice n plays on note 36 + n in STEPS' },
  { group: 'PANES', keys: '○ AUTO / ● PIN · ⤢ · —', does: 'Follow the selection or keep a view · maximise · collapse' },
  { group: 'PANES', keys: 'ESC', does: 'Restore a maximised pane · focus the centre' },
];
