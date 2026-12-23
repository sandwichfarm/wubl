import { describe, expect, it } from 'vitest';
import { MIDI_KEY, MidiMap, parseMidi, parseTarget, scaleTo, targetAttr, targetLabel, type MidiHost, type MidiTarget } from '../src/midi-map.ts';

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, data };
}

function host() {
  const calls: string[] = [];
  const h: MidiHost & { calls: string[]; playing: boolean; rec: boolean } = {
    calls,
    project: { tracks: [
      { name: 'KIT', instrument: { id: 'd1', kind: 'drums' }, effects: [{ id: 'f1', kind: 'filter' }] },
      { name: 'SUB', instrument: null, effects: [] },
    ] },
    info: (ref) => (ref?.id === 'd1'
      ? { hello: { name: 'drums', params: [{ id: 'tone', name: 'Tone', min: 0, max: 1, default: 0.5 }, { id: 'tune', name: 'Tune', min: 20, max: 220, default: 48 }] } }
      : ref?.id === 'f1' ? { hello: { name: 'filter', params: [{ id: 'cutoff', name: 'Cutoff', min: 20, max: 20000, default: 1000, curve: 'exp' }] } } : undefined) as ReturnType<MidiHost['info']>,
    setParam: (inst, id, v) => calls.push(`param ${inst} ${id} ${v}`),
    setMix: (i, m, c) => calls.push(`vol ${i} ${m.volume} ${c}`),
    launchScene: (r) => calls.push(`scene ${r}`),
    togglePlay: () => { calls.push('toggle'); h.playing = !h.playing; },
    setRecording: on => { h.rec = on; },
    renderBlocks: () => false,
    playing: false,
    rec: false,
  };
  return h;
}

describe('parseMidi', () => {
  it('reads CC, note on and note off with channels from 1', () => {
    expect(parseMidi([0xb0, 21, 64])).toEqual({ type: 'cc', channel: 1, number: 21, value: 64 });
    expect(parseMidi([0x99, 36, 100])).toEqual({ type: 'noteon', channel: 10, number: 36, value: 100 });
    expect(parseMidi([0x90, 36, 0])).toMatchObject({ type: 'noteoff' });
    expect(parseMidi([0x8f, 36, 10])).toMatchObject({ type: 'noteoff', channel: 16 });
  });
  it('ignores everything else', () => {
    expect(parseMidi([0xe0, 0, 64])).toBeNull();
    expect(parseMidi([0xb0, 1])).toBeNull();
    expect(parseMidi([0xf8])).toBeNull();
  });
});

describe('targets', () => {
  it('round-trips the data attribute form', () => {
    const ts: MidiTarget[] = [{ kind: 'param', track: 0, chain: 1, param: 'a:b' }, { kind: 'volume', track: 3 }, { kind: 'scene', row: 2 }, { kind: 'transport', action: 'record' }];
    for (const t of ts) expect(parseTarget(targetAttr(t))).toEqual(t);
    expect(parseTarget('transport:jump')).toBeNull();
    expect(parseTarget('volume:x')).toBeNull();
  });
  it('labels as the musician reads them', () => {
    const h = host();
    expect(targetLabel(h, { kind: 'param', track: 0, chain: 0, param: 'tone' })).toBe('KIT › drums TONE');
    expect(targetLabel(h, { kind: 'volume', track: 1 })).toBe('SUB volume');
    expect(targetLabel(h, { kind: 'scene', row: 0 })).toBe('launch scene 1');
  });
});

describe('scaling', () => {
  it('keeps discrete scene and transport triggers out of the continuous value preview', () => {
    const h = host();
    expect(scaleTo(h, { kind: 'scene', row: 1 }, 127)).toBeNull();
    expect(scaleTo(h, { kind: 'transport', action: 'play' }, 0)).toBeNull();
  });

  it('spans a param range and the volume range', () => {
    const h = host();
    expect(scaleTo(h, { kind: 'param', track: 0, chain: 0, param: 'tune' }, 0)).toBe(20);
    expect(scaleTo(h, { kind: 'param', track: 0, chain: 0, param: 'tune' }, 127)).toBe(220);
    expect(scaleTo(h, { kind: 'volume', track: 0 }, 0)).toBe(-70);
    expect(scaleTo(h, { kind: 'volume', track: 0 }, 127)).toBe(6);
    expect(scaleTo(h, { kind: 'param', track: 1, chain: 0, param: 'tune' }, 64)).toBeNull();
  });
});

describe('learn and apply', () => {
  it('maps the next CC to the armed control, then moves it', () => {
    const h = host(); const m = new MidiMap(memory());
    m.setLearning(true);
    expect(m.handle(h, [0x90, 60, 100])).toBe(false); // nothing armed: notes still play
    m.arm({ kind: 'param', track: 0, chain: 0, param: 'tune' });
    expect(m.handle(h, [0xb0, 21, 5])).toBe(true);
    expect(m.mappings).toEqual([{ type: 'cc', number: 21, channel: 1, target: { kind: 'param', track: 0, chain: 0, param: 'tune' } }]);
    expect(m.armed).toBeNull();
    expect(h.calls).toEqual([]); // learning doesn't move it
    m.setLearning(false);
    expect(m.handle(h, [0xb0, 21, 127])).toBe(true);
    expect(h.calls).toEqual(['param d1 tune 220']);
    expect(m.handle(h, [0xb1, 21, 127])).toBe(false); // another channel
  });
  it('a source drives one target and a target answers one source', () => {
    const m = new MidiMap(memory());
    m.map({ type: 'cc', number: 1, channel: 1, target: { kind: 'volume', track: 0 } });
    m.map({ type: 'cc', number: 1, channel: 1, target: { kind: 'volume', track: 1 } });
    m.map({ type: 'cc', number: 2, channel: 0, target: { kind: 'volume', track: 1 } });
    expect(m.mappings).toEqual([{ type: 'cc', number: 2, channel: 0, target: { kind: 'volume', track: 1 } }]);
  });
  it('moves volume with a coalescing key and triggers scenes and the transport on presses', () => {
    const h = host(); const m = new MidiMap(memory());
    m.map({ type: 'cc', number: 7, channel: 0, target: { kind: 'volume', track: 1 } });
    m.map({ type: 'note', number: 36, channel: 10, target: { kind: 'scene', row: 0 } });
    m.map({ type: 'cc', number: 20, channel: 0, target: { kind: 'transport', action: 'play' } });
    m.map({ type: 'note', number: 40, channel: 0, target: { kind: 'transport', action: 'record' } });
    m.map({ type: 'note', number: 41, channel: 0, target: { kind: 'transport', action: 'stop' } });
    m.handle(h, [0xb5, 7, 127]);
    expect(m.handle(h, [0x99, 36, 90])).toBe(true);
    expect(m.handle(h, [0x89, 36, 0])).toBe(true); // its note off is eaten too
    m.handle(h, [0xb0, 20, 127]); m.handle(h, [0xb0, 20, 100]); m.handle(h, [0xb0, 20, 0]);
    m.handle(h, [0x90, 40, 100]);
    m.handle(h, [0x90, 41, 100]);
    m.handle(h, [0x90, 41, 100]);
    expect(h.calls).toEqual(['vol 1 6 midi:vol:1', 'scene 0', 'toggle', 'toggle']);
    expect(h.rec).toBe(true);
  });
  it('lets the studio refuse a record press while learning and faders keep working', () => {
    const h = host();
    const m = new MidiMap(memory());
    h.renderBlocks = () => { h.calls.push('blocked'); return true; };
    m.setLearning(true);
    m.arm({ kind: 'transport', action: 'record' });
    m.handle(h, [0xb0, 10, 127]);
    m.setLearning(false);
    m.map({ type: 'cc', number: 7, channel: 0, target: { kind: 'volume', track: 0 } });
    m.handle(h, [0xb0, 10, 127]);
    m.handle(h, [0xb0, 7, 127]);
    expect(h.calls).toEqual(['blocked', 'vol 0 6 midi:vol:0']);
    expect(h.rec).toBe(false);
    h.renderBlocks = () => false;
    m.handle(h, [0xb0, 10, 100]); // Held across completion. Only a fresh press should fire.
    expect(h.rec).toBe(false);
    m.handle(h, [0xb0, 10, 0]);
    m.handle(h, [0xb0, 10, 127]);
    expect(h.rec).toBe(true);
  });
  it('clears one or all', () => {
    const m = new MidiMap(memory());
    m.map({ type: 'cc', number: 1, channel: 0, target: { kind: 'volume', track: 0 } });
    m.map({ type: 'cc', number: 2, channel: 0, target: { kind: 'volume', track: 1 } });
    expect(m.clear(0)).toBe(1);
    expect(m.mappings.map((x) => x.number)).toEqual([2]);
    expect(m.clear()).toBe(1);
    expect(m.mappings).toEqual([]);
  });
});

describe('storage', () => {
  it('keeps mappings for the person and drops junk', () => {
    const s = memory();
    const a = new MidiMap(s);
    a.map({ type: 'note', number: 36, channel: 10, target: { kind: 'scene', row: 3 } });
    expect(new MidiMap(s).mappings).toEqual(a.mappings);
    s.setItem(MIDI_KEY, JSON.stringify([{ type: 'cc', number: 300, channel: 1, target: { kind: 'volume', track: 0 } }, { type: 'cc', number: 3, channel: 1, target: { kind: 'nope' } }, 5]));
    expect(new MidiMap(s).mappings).toEqual([]);
    s.setItem(MIDI_KEY, '{oops');
    expect(new MidiMap(s).mappings).toEqual([]);
  });
});
