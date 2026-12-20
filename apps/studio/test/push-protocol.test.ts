import { describe, expect, it } from 'vitest';
import {
  blankFrame, CC, decodePush, decodePushBrightness, decodePushFirmware, decodePushMode, padNote, push1Lines,
  decodePush3PadMode, push3PadMode, pushBrightness, pushFeedback, pushInquiry, pushMode, sceneCC,
} from '../src/push/protocol.ts';

describe('Push controls (independent MIDI fixtures)', () => {
  it('numbers all 64 pads and all eight scene buttons from the bottom', () => {
    const starts = [92, 84, 76, 68, 60, 52, 44, 36];
    expect(starts.map((_, y) => sceneCC(y))).toEqual([43, 42, 41, 40, 39, 38, 37, 36]);
    starts.forEach((first, y) => {
      for (let x = 0; x < 8; x++) {
        const note = first + x;
        expect(padNote(x, y)).toBe(note);
        expect(decodePush(new Uint8Array([0x90, note, 96]))).toEqual({ type: 'pad', x, y, note, velocity: 96 });
        expect(decodePush([0x80, note, 64])).toEqual(decodePush([0x90, note, 0]));
      }
    });
  });

  it('separates encoder turns, touches, button edges, sustain and pressure from playing notes', () => {
    for (const cc of [14, 15, 71, 72, 73, 74, 75, 76, 77, 78, 79]) {
      for (const [value, delta] of [[1, 1], [63, 63], [64, -64], [124, -4], [127, -1]] as const) {
        expect(decodePush([0xb0, cc, value])).toEqual({ type: 'encoder', cc, delta });
      }
    }
    for (const note of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12]) {
      expect(decodePush([0x90, note, 127])).toEqual({ type: 'touch', note, down: true });
      expect(decodePush([0x90, note, 0])).toEqual({ type: 'touch', note, down: false });
    }
    expect(decodePush([0xb0, 85, 127])).toEqual({ type: 'button', cc: CC.play, down: true });
    expect(decodePush([0xb0, 49, 0])).toEqual({ type: 'button', cc: CC.shift, down: false });
    expect(decodePush([0xb0, 64, 64])).toEqual({ type: 'button', cc: CC.sustain, down: true });
    expect(decodePush([0xb0, 64, 63])).toEqual({ type: 'button', cc: CC.sustain, down: false });
    expect(decodePush([0xd0, 100])).toEqual({ type: 'pressure', note: null, value: 100 });
    expect(decodePush([0xa0, 71, 40])).toEqual({ type: 'pressure', note: 71, value: 40 });
    expect(decodePush([0xe0, 64, 127])).toEqual({ type: 'strip', value: 16320 });
    expect(decodePush([0xb0, 1, 64])).toEqual({ type: 'strip', value: 8192 });
  });

  it('rejects malformed, unrelated and out-of-range messages', () => {
    for (const data of [[], [0xf8], [0x91, 36, 42], [0x90, 36], [0x90, 36, 127, 0], [0x90, 35, 127],
      [0x90, 100, 1], [0xb0, 119, 53], [0xb0, 71, 0], [0xb0, 127, 127], [0x90, 36, 128],
      [0x90, 36, -1], [0x90, 36, NaN], [0xa0, 9, 0], [0xd0, 50, 3], [0xd0, 2.25]]) {
      expect(decodePush(data)).toBeNull();
    }
  });
});

describe('Push 3 input', () => {
  it('separates member channels from strip, knob, button and sensor traffic', () => {
    const p3 = (...bytes: number[]) => decodePush(bytes, 'push3');
    for (let c = 1; c <= 15; c++) {
      expect(p3(0x90 | c, 36, 80)).toEqual({ type: 'pad', x: 0, y: 7, note: 36, velocity: 80, channel: c });
      expect(p3(0x80 | c, 36, 64)).toEqual(p3(0x90 | c, 36, 0));
      expect(p3(0xd0 | c, 80)).toEqual({ type: 'expression', axis: 'pressure', value: 80, channel: c });
      expect(p3(0xb0 | c, 74, 0)).toEqual({ type: 'expression', axis: 'slide', value: 0, channel: c });
      expect(p3(0xe0 | c, 0, 64)).toEqual({ type: 'expression', axis: 'bend', value: 0, channel: c });
      expect(p3(0xe0 | c, 127, 127)).toMatchObject({ value: 8191 });
      expect(p3(0xe0 | c, 0, 0)).toMatchObject({ value: -8192 });
      for (const bytes of [[0x90 | c, 0, 127], [0xb0 | c, 85, 127], [0xb0 | c, 1, 45], [0xd0 | c, 1, 0], [0xa0 | c, 36, 2]]) {
        expect(p3(...bytes)).toBeNull();
      }
      for (const old of ['push1', 'push2'] as const) {
        expect(decodePush([0xb0 | c, 74, 70], old)).toBeNull();
        expect(decodePush([0xd0 | c, 90], old)).toBeNull();
        expect(decodePush([0x90 | c, 36, 80], old)).toBeNull();
      }
    }
    expect(p3(0xb0, 74, 127)).toEqual({ type: 'encoder', cc: 74, delta: -1 });
    expect(p3(0xe0, 0, 64)).toEqual({ type: 'strip', value: 8192 });
    expect(p3(0xd0, 30)).toEqual({ type: 'pressure', note: null, value: 30 });
    expect(p3(0xa0, 40, 30)).toEqual({ type: 'pressure', note: 40, value: 30 });
  });

  it('distinguishes knob clicks, turns, jog tilts and touches by generation', () => {
    for (const cc of [15, 93, 94, 95, 111]) {
      expect(decodePush([176, cc, 127], 'push3')).toEqual({ type: 'button', cc, down: true });
      expect(decodePush([176, cc, 0], 'push3')).toEqual({ type: 'button', cc, down: false });
      expect(decodePush([176, cc, 1], 'push3')).toBeNull();
    }
    for (const cc of [14, 70, 79]) expect(decodePush([176, cc, 125], 'push3')).toEqual({ type: 'encoder', cc, delta: -3 });
    for (const cc of [52, 53, 87, 114, 115]) expect(decodePush([176, cc, 127], 'push3')).toBeNull();
    for (const note of [8, 10, 11, 12, 13]) {
      expect(decodePush([144, note, 127], 'push3')).toEqual({ type: 'touch', note, down: true });
      expect(decodePush([144, note, 0], 'push3')).toEqual({ type: 'touch', note, down: false });
    }
    expect(decodePush([144, 9, 127], 'push3')).toBeNull();
    expect(decodePush([176, 15, 127], 'push2')).toEqual({ type: 'encoder', cc: 15, delta: -1 });
    expect(decodePush([176, 70, 1], 'push2')).toBeNull();
  });

  it('reads the previous pressure mode without sending a write', () => {
    const read = [240,0,33,29,1,1,31,247];
    expect(push3PadMode()).toEqual(read);
    expect(decodePush3PadMode(read)).toBeNull();
    for (const [value, mode] of (['channel', 'poly', 'mpe'] as const).entries()) {
      const reply = [240,0,33,29,1,1,31,value,247];
      expect(decodePush3PadMode(reply)).toBe(mode);
      expect(push3PadMode(mode)).toEqual(reply.with(6, 30));
      for (const invalid of [reply.with(6, 30), reply.with(0, 0), reply.with(7, 3), reply.with(8, 0), [...reply, 247]]) {
        expect(decodePush3PadMode(invalid)).toBeNull();
      }
    }
  });
});

describe('Push hardware feedback', () => {
  it('identifies Push 3 without accepting another model, serial bytes or a partial reply as a firmware version', () => {
    expect(pushInquiry('push3')).toEqual([240,126,127,6,1,247]);
    const reply = [240,126,1,6,2,0,33,29,105,50,3,0,1,0,91,0,0,0,0,0,0,3,1,20,4,247];
    expect(decodePushFirmware(reply, 'push3')).toBe('1.0.91');
    expect(decodePushFirmware(reply.with(15, 1).with(16, 100), 'push3')).toBe('1.0.219');
    expect(decodePushFirmware(reply, 'push2')).toBeNull();
    for (const bad of [reply.with(8, 103), reply.with(10, 2), reply.with(23, 128), reply.with(25, 0), reply.slice(0, 23)]) {
      expect(decodePushFirmware(bad, 'push3')).toBeNull();
    }
    const mode = [240,0,33,29,1,1,10,1,247];
    expect(pushMode('push3', 'user')).toEqual(mode);
    expect(decodePushMode('push3', mode)).toBe('user');
    expect(decodePushMode('push3', mode.with(7, 2))).toBe('dual');
  });

  it('uses only the 71 lit Push 3 buttons and its 34 RGB destinations', () => {
    const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    const rgb = [...range(20, 29), ...range(36, 43), 60, 61, 65, 83, 85, 86, 89, 91, ...range(102, 109)];
    const mono = [3, 9, ...range(30, 35), ...range(44, 51), ...range(54, 59), 62, 63, 80, 81, 82,
      88, 90, 92, 110, 112, 113, ...range(116, 119)];
    const frame = blankFrame();
    for (const cc of [...rgb, ...mono]) {
      frame.buttons[cc] = 'green';
      expect(decodePush([176, cc, 127], 'push3')).toEqual({ type: 'button', cc, down: true });
    }
    const all = pushFeedback('push3', frame, null, true);
    expect(all).toHaveLength(64 + 71);
    expect(all.slice(64)).toEqual([...rgb, ...mono].sort((a, b) => a - b).map(cc => [176, cc, rgb.includes(cc) ? 126 : 127]));
    expect(pushFeedback('push3', frame, frame, true)).toEqual([]);
    const next = structuredClone(frame);
    next.buttons[92] = 'off';
    next.pads[56] = 'red';
    expect(pushFeedback('push3', next, frame, true)).toEqual([[144, 36, 127], [176, 92, 0]]);
  });

  it('checks the entire Push 2 identity and returns only the firmware version', () => {
    expect(pushInquiry()).toEqual([240, 126, 1, 6, 1, 247]);
    const reply = [240, 126, 1, 6, 2, 0, 33, 29, 103, 50, 2, 0, 1, 0, 60, 0, 6, 5, 4, 3, 2, 1, 247];
    expect(decodePushFirmware(new Uint8Array(reply))).toBe('1.0.60');
    expect(decodePushFirmware(reply.with(14, 47))).toBe('1.0.47');
    expect(decodePushFirmware(reply.with(13, 6).with(15, 2))).toBe('1.6.316');
    expect(decodePushFirmware(reply.with(16, 85).with(21, 3))).toBe('1.0.60');
    for (const bad of [pushInquiry(), reply.slice(0, -1), [...reply, 247], reply.with(2, 127), reply.with(4, 1),
      reply.with(7, 0), reply.with(9, 0), reply.with(10, 3), reply.with(14, 128), reply.with(20, 16),
      reply.with(21, 0.5), reply.with(22, 0)]) {
      expect(decodePushFirmware(bad)).toBeNull();
    }
  });

  it('keeps backlight queries, replies and writes distinct across the full 8-bit range', () => {
    expect(pushBrightness()).toEqual([240, 0, 33, 29, 1, 1, 9, 247]);
    const reply = [240, 0, 33, 29, 1, 1, 9, 64, 0, 247];
    expect(decodePushBrightness(new Uint8Array(reply))).toBe(64);
    for (let value = 0; value <= 255; value++) {
      const low = value % 128, high = value < 128 ? 0 : 1;
      expect(pushBrightness(value)).toEqual([240, 0, 33, 29, 1, 1, 8, low, high, 247]);
      expect(decodePushBrightness(reply.with(7, low).with(8, high))).toBe(value);
    }
    for (const value of [-1, 0.5, 256, NaN, Infinity]) expect(() => pushBrightness(value)).toThrow(RangeError);
    for (const bad of [pushBrightness(), pushBrightness(255), reply.with(3, 7), reply.with(6, 7),
      reply.with(7, 128), reply.with(8, 2), reply.with(8, -1), reply.with(9, 0), [...reply, 247]]) {
      expect(decodePushBrightness(bad)).toBeNull();
    }
  });

  it('encodes port selection and accepts only complete model-specific mode notifications', () => {
    const one = [240, 71, 127, 21, 98, 0, 1, 1, 247];
    const two = [240, 0, 33, 29, 1, 1, 10, 0, 247];
    expect(pushMode('push1', 'user')).toEqual(one);
    expect(pushMode('push2', 'live')).toEqual(two);
    expect(decodePushMode('push1', one)).toBe('user');
    expect(decodePushMode('push2', two)).toBe('live');
    expect(decodePushMode('push2', two.with(7, 2))).toBe('dual');
    expect(decodePushMode('push1', one.with(7, 2))).toBeNull();
    expect(decodePushMode('push1', two)).toBeNull();
    expect(decodePushMode('push2', two.slice(0, -1))).toBeNull();
    expect(decodePushMode('push2', two.with(6, 3))).toBeNull();
  });

  it('initializes only documented LEDs for the selected model and omits disabled SysEx', () => {
    for (const model of ['push1', 'push2'] as const) {
      const frame = blankFrame();
      frame.buttons[64] = frame.buttons[71] = frame.buttons[120] = 'red';
      const packets = pushFeedback(model, frame, null, false);
      const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
      const expected = model === 'push1'
        ? [3, 9, ...range(20, 29), ...range(36, 63), ...range(85, 90), ...range(102, 119)]
        : [3, 9, ...range(20, 31), ...range(35, 63), ...range(85, 90), ...range(102, 113), ...range(116, 119)];
      expect(packets.slice(0, 64).map(p => p[1]).sort((a, b) => a! - b!)).toEqual(range(36, 99));
      expect(packets.slice(64)).toEqual(expected.map(cc => [0xb0, cc, 0]));
      expect(pushFeedback(model, frame, frame, false)).toEqual([]);
      for (const cc of expected) {
        expect(decodePush([176, cc, 127])).toEqual({ type: 'button', cc, down: true });
        frame.buttons[cc] = 'green';
      }
      if (model === 'push2') {
        // Ableton Push2-map.json, Parts.Buttons entries with Color set.
        const rgb = [...range(20, 27), 29, ...range(36, 43), 60, 61, 85, 86, 89, ...range(102, 109)];
        const leds = pushFeedback(model, frame, blankFrame(), false);
        expect(leds).toEqual(expected.map(cc => [176, cc, rgb.includes(cc) ? 126 : 127]));
      }
    }
  });

  it('sends only changed wire values and clears vacated LEDs', () => {
    const frame = blankFrame();
    frame.pads[7] = 'red';
    frame.pads[56] = 'green';
    frame.buttons = { 20: 'green', 28: 'white', 43: 'amber', 50: 'dim', 85: 'green', 102: 'blue' };
    expect(pushFeedback('push1', frame, blankFrame(), false)).toEqual([
      [144, 99, 5], [144, 36, 21], [176, 20, 16], [176, 28, 4], [176, 43, 10], [176, 50, 1], [176, 85, 4], [176, 102, 45],
    ]);
    expect(pushFeedback('push2', frame, blankFrame(), true)).toEqual([
      [144, 99, 127], [144, 36, 126], [176, 20, 126], [176, 28, 127], [176, 43, 3], [176, 50, 16], [176, 85, 126], [176, 102, 125],
    ]);
    const next = structuredClone(frame);
    next.buttons[28] = 'blue'; // still bright white on a monochrome button
    delete next.buttons[43];
    next.pads[7] = 'off';
    next.padLabels[56] = 'New label';
    expect(pushFeedback('push2', next, frame, false)).toEqual([[144, 99, 0], [176, 43, 0]]);
  });

  it('uses fixed palette indices and keeps the Push 1 selection brighter than a yellow track', () => {
    const frame = blankFrame();
    frame.pads.splice(0, 12, 'off', 'dim', 'white', 'red', 'amber', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'orange');
    const colors = (model: 'push1' | 'push2') => pushFeedback(model, frame, null, true).slice(0, 12).map(packet => packet[2]);
    expect(colors('push1')).toEqual([0, 1, 3, 5, 96, 13, 21, 37, 45, 49, 57, 9]);
    expect(colors('push2')).toEqual([0, 124, 122, 127, 3, 8, 126, 15, 125, 22, 25, 3]);
    const selected = blankFrame();
    selected.buttons = { 20: 'white', 21: 'yellow' };
    expect(pushFeedback('push1', selected, blankFrame(), false)).toEqual([[176, 20, 22], [176, 21, 19]]);
  });

  it('renders Push 1 rows as exactly 68 printable bytes with no embedded status bytes', () => {
    const frame = blankFrame();
    frame.lines = ['Café → C#🎵\u00f7\n\u0000', 'x'.repeat(80), '', 'ROW FOUR'];
    const rows = push1Lines(frame);
    expect(rows).toEqual(['Cafe > C#????'.padEnd(68), 'x'.repeat(68), ' '.repeat(68), 'ROW FOUR'.padEnd(68)]);
    const lcd = pushFeedback('push1', frame, null, true).filter(p => p[0] === 240);
    expect(lcd).toHaveLength(4);
    lcd.forEach((p, row) => {
      expect(p).toHaveLength(77);
      expect(p.slice(0, 8)).toEqual([240, 71, 127, 21, 24 + row, 0, 69, 0]);
      expect(String.fromCharCode(...p.slice(8, -1))).toBe(rows[row]);
      expect(p.at(-1)).toBe(247);
    });
    const next = structuredClone(frame);
    next.lines[0] = '';
    expect(pushFeedback('push1', next, frame, true)).toEqual([[240, 71, 127, 21, 24, 0, 69, 0, ...Array(68).fill(32), 247]]);
    expect(pushFeedback('push1', next, frame, false)).toEqual([]);
    expect(pushFeedback('push2', next, frame, true)).toEqual([]);
  });
});
