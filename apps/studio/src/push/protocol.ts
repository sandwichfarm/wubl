/** Push MIDI wire format. See docs/push-protocol.md for references and port semantics. */
export const pushNames = { push1: 'Push 1', push2: 'Push 2', push3: 'Push 3' } as const;
export type PushModel = keyof typeof pushNames;
export type ColorModel = Exclude<PushModel, 'push1'>;
export type PushColor = 'off' | 'dim' | 'white' | 'red' | 'amber' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'pink' | 'orange';

export interface PadExpression {
  bend: number; // semitones
  slide: number; // -1..1
  pressure: number; // 0..1
}

export interface PushFrame {
  /** Reading order (top left first). Button keys are the hardware CC numbers. */
  pads: PushColor[];
  buttons: Record<number, PushColor>;
  padStates: ('playing' | 'queued' | 'recording' | null)[];
  padText: string[];
  sceneText: string[];
  padLabels: string[];
  buttonLabels: Record<number, string>;
  /** Live-module actions in this layout, by pad index or button CC. */
  livePads: number[];
  liveButtons: number[];
  encoderLabels: string[];
  encoderValues: string[];
  encoderPositions: (number | null)[];
  trackNames: string[];
  lines: string[];
  /** Active MPE gestures keyed by the hardware pad note, before scale mapping. */
  fingers?: Record<number, PadExpression>;
  gesture?: string;
  selectedPad?: number;
  jog?: { label: string; position: number; browsing: boolean };
}

export function blankFrame(): PushFrame {
  return {
    pads: Array(64).fill('off'), buttons: {}, livePads: [], liveButtons: [], padStates: Array(64).fill(null),
    padText: Array(64).fill(''), sceneText: Array(8).fill(''),
    padLabels: Array(64).fill(''), buttonLabels: {}, lines: Array(4).fill(''),
    encoderLabels: Array(8).fill(''), encoderValues: Array(8).fill(''),
    encoderPositions: Array(8).fill(null), trackNames: Array(8).fill(''),
  };
}

// Track, upper and encoder are the first CC of each bank of eight. On Push 1 the
// 20–27 row sits ABOVE 102–109, while on Push 2 and 3 the display separates them.
export const CC = {
  tapTempo: 3, metronome: 9, tempo: 14, swing: 15, track: 20, master: 28, stop: 29,
  setup: 30, layout: 31, convert: 35, left: 44, right: 45, up: 46, down: 47,
  select: 48, shift: 49, note: 50, session: 51, addDevice: 52, addTrack: 53,
  octaveDown: 54, octaveUp: 55, repeat: 56, accent: 57, scale: 58, user: 59,
  mute: 60, solo: 61, pageLeft: 62, pageRight: 63, sustain: 64, foot: 69,
  encoder: 71, masterEncoder: 79, play: 85, record: 86, new: 87, duplicate: 88,
  automate: 89, fixedLength: 90, upper: 102, device: 110, browse: 111, mix: 112,
  clip: 113, volume: 114, panSend: 115, quantize: 116, double: 117, delete: 118, undo: 119,
} as const;

// Keep actual wire addresses in events, LED frames and virtual controls. Two
// Push 3 encoder presses reuse addresses assigned to other controls on Push 2.
export const P3 = {
  tempoPress: 15, add: 32, swap: 33, sessionScreen: 34, capture: 65, jog: 70,
  sets: 80, learn: 81, save: 82, lock: 83, center: 91, new: 92,
  jogLeft: 93, jogPress: 94, jogRight: 95, volumePress: 111,
} as const;

// In contrast to the screen coordinates, the hardware numbers rows from the bottom.
export function padNote(x: number, y: number): number { return 92 - y * 8 + x; }
export function sceneCC(y: number): number { return 43 - y; }

export type PushEvent =
  | { type: 'pad'; x: number; y: number; note: number; velocity: number; channel?: number }
  | { type: 'expression'; channel: number; axis: 'pressure' | 'slide' | 'bend'; value: number }
  | { type: 'button'; cc: number; down: boolean }
  | { type: 'encoder'; cc: number; delta: number }
  | { type: 'touch'; note: number; down: boolean }
  | { type: 'pressure'; note: number | null; value: number }
  | { type: 'strip'; value: number };

function dataByte(n: number): boolean { return Number.isInteger(n) && n >= 0 && n <= 127; }

function isButton(cc: number, model: PushModel): boolean {
  if (model === 'push3') {
    if ([52, 53, 87, 114, 115].includes(cc)) return false;
    if (cc === P3.tempoPress || (cc >= 32 && cc <= 34) || cc === P3.capture ||
        (cc >= 80 && cc <= 83) || (cc >= 91 && cc <= 95)) return true;
  }
  return cc === 3 || cc === 9 || (cc >= 20 && cc <= 31) || (cc >= 35 && cc <= 63)
    || (cc >= 85 && cc <= 90) || (cc >= 102 && cc <= 119);
}

/** One complete message. Controls use channel 1. Push 3 MPE assigns one
 * member channel (low nibble 1–15) per strike, even in Session mode. */
export function decodePush(data: ArrayLike<number>, model: PushModel = 'push2'): PushEvent | null {
  const status = data[0]!, n = data[1]!, v = data[2]!;
  if (!Number.isInteger(status) || status < 0x80 || status > 0xef || !dataByte(n)) return null;
  const channel = status & 15;
  if (channel && model !== 'push3') return null;
  if (status === 0xd0 && data.length === 2) return { type: 'pressure', note: null, value: n };
  if ((status & 0xf0) === 0xd0 && data.length === 2) return { type: 'expression', channel, axis: 'pressure', value: n };
  if (data.length !== 3 || !dataByte(v)) return null;
  const command = status & 0xf0;
  if (command === 0x90 || command === 0x80) {
    const velocity = command === 0x80 ? 0 : v;
    if (n >= 36 && n <= 99) {
      return { type: 'pad', x: (n - 36) % 8, y: Math.floor((99 - n) / 8), note: n, velocity, ...(channel && { channel }) };
    }
    if (channel) return null;
    const touch = model === 'push3' ? n <= 13 && n !== 9 : n <= 10 || n === 12;
    return touch ? { type: 'touch', note: n, down: velocity > 0 } : null;
  }
  if (channel) {
    // Never mistake per-finger Y for encoder 4, or X for the touch strip.
    if (command === 0xb0 && n === 74) return { type: 'expression', channel, axis: 'slide', value: v };
    if (command === 0xe0) return { type: 'expression', channel, axis: 'bend', value: n + v * 128 - 8192 };
    return null;
  }
  switch (status) {
    case 0xa0:
      if (n >= 36 && n <= 99) return { type: 'pressure', note: n, value: v };
      break;
    case 0xb0:
      // The strip can be configured to send 7-bit modulation instead of pitch bend.
      if (n === 1) return { type: 'strip', value: v << 7 };
      if (n === CC.tempo || n === (model === 'push3' ? P3.jog : CC.swing) || (n >= CC.encoder && n <= CC.masterEncoder)) {
        return v === 0 ? null : { type: 'encoder', cc: n, delta: v >= 64 ? v - 128 : v };
      }
      if (n === CC.sustain || n === CC.foot) return { type: 'button', cc: n, down: v >= 64 };
      if (isButton(n, model) && (v === 0 || v === 127)) return { type: 'button', cc: n, down: v === 127 };
      break;
    case 0xe0: return { type: 'strip', value: n + v * 128 };
  }
  return null;
}

const abletonHeader = [0xf0, 0x00, 0x21, 0x1d, 0x01, 0x01];
const modeHeader = {
  push1: [0xf0, 0x47, 0x7f, 0x15, 0x62, 0x00, 0x01],
  push2: [...abletonHeader, 0x0a],
  push3: [...abletonHeader, 0x0a],
};

export function pushMode(model: PushModel, port: 'live' | 'user'): number[] {
  return [...modeHeader[model], port === 'live' ? 0 : 1, 0xf7];
}

export function decodePushMode(model: PushModel, data: ArrayLike<number>): 'live' | 'user' | 'dual' | null {
  if (data.length !== 9 || data[8] !== 0xf7 || !modeHeader[model].every((b, i) => data[i] === b)) return null;
  if (data[7] === 0) return 'live';
  if (data[7] === 1) return 'user';
  return data[7] === 2 && model !== 'push1' ? 'dual' : null;
}

/** Device Inquiry replies on the requesting MIDI endpoint. */
export function pushInquiry(model: ColorModel = 'push2'): number[] {
  return [0xf0, 0x7e, model === 'push3' ? 0x7f : 0x01, 0x06, 0x01, 0xf7];
}

const identity = {
  push2: [0xf0, 0x7e, 0x01, 0x06, 0x02, 0x00, 0x21, 0x1d, 0x67, 0x32, 0x02, 0x00],
  push3: [0xf0, 0x7e, 0x01, 0x06, 0x02, 0x00, 0x21, 0x1d, 0x69, 0x32, 0x03, 0x00],
};

export function decodePushFirmware(data: ArrayLike<number>, model: ColorModel = 'push2'): string | null {
  const end = model === 'push3' ? 25 : 22;
  if (data.length !== end + 1 || data[end] !== 0xf7 || !identity[model].every((b, i) => data[i] === b)) return null;
  // Validate the reply without extracting or storing the controller's serial number.
  for (let i = 12; i < end; i++) if (!dataByte(data[i]!)) return null;
  if (model === 'push2' && data[20]! > 15) return null;
  return `${data[12]}.${data[13]}.${data[14]! + data[15]! * 128}`;
}

/** Push 2 and 3 display backlight. The query expects a reply and the setter does not. */
export function pushBrightness(value?: number): number[] {
  if (value === undefined) return [...abletonHeader, 0x09, 0xf7];
  if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError('Expected display brightness from 0 to 255');
  return [...abletonHeader, 0x08, value & 127, value >> 7, 0xf7];
}

export function decodePushBrightness(data: ArrayLike<number>): number | null {
  if (data.length !== 10 || data[9] !== 0xf7 || data[6] !== 0x09 || !abletonHeader.every((b, i) => data[i] === b)) return null;
  if (!dataByte(data[7]!) || (data[8] !== 0 && data[8] !== 1)) return null;
  return data[7]! + data[8] * 128;
}

export type PadMode = 'channel' | 'poly' | 'mpe';
const padModes: PadMode[] = ['channel', 'poly', 'mpe'];
export function push3PadMode(mode?: PadMode): number[] {
  return mode ? [...abletonHeader, 0x1e, padModes.indexOf(mode), 0xf7] : [...abletonHeader, 0x1f, 0xf7];
}

export function decodePush3PadMode(data: ArrayLike<number>): PadMode | null {
  if (data.length !== 9 || data[8] !== 0xf7 || data[6] !== 0x1f || !abletonHeader.every((b, i) => data[i] === b)) return null;
  return padModes[data[7]!] ?? null;
}

// Use the factory presets, leaving the controller's writable palette alone.
const colorPalette = { off: 0, dim: 124, white: 122, red: 127, amber: 3, yellow: 8, green: 126, cyan: 15, blue: 125, purple: 22, pink: 25, orange: 3 };
const palette: Record<PushModel, Record<PushColor, number>> = {
  push1: { off: 0, dim: 1, white: 3, red: 5, amber: 96, yellow: 13, green: 21, cyan: 37, blue: 45, purple: 49, pink: 57, orange: 9 },
  push2: colorPalette, push3: colorPalette,
};

function buttonValue(model: PushModel, cc: number, color: PushColor): number {
  if (color === 'off') return 0;
  const trackOrScene = (cc >= 20 && cc <= 27) || (cc >= 36 && cc <= 43);
  if (cc >= 102 && cc <= 109) return palette[model][color];
  if (model !== 'push1') {
    if (trackOrScene || [29, 60, 61, 85, 86, 89].includes(cc)
      || (model === 'push3' && [28, 65, 83, 91].includes(cc))) return colorPalette[color];
    return color === 'dim' ? 16 : 127;
  }
  if (!trackOrScene) return color === 'dim' ? 1 : 4;
  // Push 1 bicolor LEDs have fixed dim/bright/blink groups of six.
  if (color === 'dim') return 7;
  if (color === 'red' || color === 'pink') return 4;
  if (color === 'green') return 16;
  if (color === 'cyan') return 13;
  // Keep a selected track (white) brighter than a yellow track.
  if (color === 'yellow') return 19;
  return color === 'white' ? 22 : 10;
}

function ledCCs(model: PushModel): number[] {
  const missing: number[] = model === 'push1' ? [CC.setup, CC.layout, CC.convert]
    : model === 'push3' ? [P3.tempoPress, P3.volumePress, P3.jogLeft, P3.jogPress, P3.jogRight]
    : [CC.volume, CC.panSend];
  return Array.from({ length: 120 }, (_, i) => i).filter((cc) => isButton(cc, model) && !missing.includes(cc));
}
const buttons = { push1: ledCCs('push1'), push2: ledCCs('push2'), push3: ledCCs('push3') };

/** Printable, fixed-width LCD rows for the preview and the SysEx payload. */
export function push1Lines(frame: PushFrame): string[] {
  return Array.from({ length: 4 }, (_, row) => (frame.lines[row] ?? '')
    .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[–—−]/g, '-').replace(/[›→]/g, '>')
    .replace(/[‹←]/g, '<').replace(/[^ -~]/gu, '?').slice(0, 68).padEnd(68));
}

/**
 * Pass null on connection, a fresh blankFrame() on release. Compare encoded
 * values so changing two logical colors with the same LED value sends nothing.
 */
export function pushFeedback(model: PushModel, frame: PushFrame, previous: PushFrame | null, sysex: boolean): number[][] {
  const messages: number[][] = [];
  for (let i = 0; i < 64; i++) {
    const value = palette[model][frame.pads[i] ?? 'off'];
    if (!previous || value !== palette[model][previous.pads[i] ?? 'off']) {
      messages.push([0x90, padNote(i % 8, Math.floor(i / 8)), value]);
    }
  }
  for (const cc of buttons[model]) {
    const value = buttonValue(model, cc, frame.buttons[cc] ?? 'off');
    if (!previous || value !== buttonValue(model, cc, previous.buttons[cc] ?? 'off')) {
      messages.push([0xb0, cc, value]);
    }
  }
  if (model === 'push1' && sysex) {
    const old = previous && push1Lines(previous);
    push1Lines(frame).forEach((line, row) => {
      if (line === old?.[row]) return;
      messages.push([0xf0, 0x47, 0x7f, 0x15, 0x18 + row, 0, 69, 0, ...Array.from(line, c => c.charCodeAt(0)), 0xf7]);
    });
  }
  return messages;
}
