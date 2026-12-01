/** Tracker-style piano on the bottom rows: Z row = white keys, A row = black keys. Offsets in semitones from C of the current octave. */
export const PIANO: Readonly<Record<string, number>> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12, l: 13, '.': 14,
};

export const ENCODER_KEYS = ['q', 'w', 'e', 'r'] as const;
export const ENCODER_COLORS = ['#3D7BFF', '#1FD18A', '#F4F4F4', '#FF6B1A'] as const;

export const KEYMAP: readonly { keys: string; does: string }[] = [
  { keys: '1 2 3 4', does: 'Session · Device · Clip · Mix' },
  { keys: 'SPACE', does: 'Play / stop' },
  { keys: 'ARROWS', does: 'Move the cursor' },
  { keys: 'ENTER', does: 'Launch clip, or create one in an empty slot · toggle step/note (clip)' },
  { keys: 'SHIFT+ENTER', does: 'Launch the scene row' },
  { keys: 'SHIFT+N', does: 'New clip in the selected slot' },
  { keys: 'BACKSPACE', does: 'Delete clip / note' },
  { keys: 'CMD+D', does: 'Duplicate clip into the next empty slot' },
  { keys: 'Q W E R + ↑/↓', does: 'Turn encoders 1–4 (SHIFT for fine)' },
  { keys: 'TAB / SHIFT+TAB', does: 'Next / previous parameter page' },
  { keys: '← → (device view)', does: 'Previous / next device in the chain' },
  { keys: 'Z S X D C V G B H N J M ,', does: 'Play notes on the selected track' },
  { keys: '[ ]', does: 'Octave down / up' },
  { keys: '- =', does: 'Velocity down / up' },
  { keys: 'SHIFT+M / SHIFT+S', does: 'Mute / solo the selected track' },
  { keys: 'CMD+S / CMD+E', does: 'Save project file / export WAV' },
  { keys: 'ESC', does: 'Back to session' },
  { keys: '?', does: 'This help' },
];
