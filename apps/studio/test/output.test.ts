import { describe, expect, it } from 'vitest';
import { inputLabel, readOutput } from '../src/audio/output.ts';

const jbl = { id: 'dev-1', name: 'Headset', rate: 44100, channels: 2, bluetooth: true, missing: false, muted: false, volume: 0.31, capture: null, error: null };

describe('readOutput', () => {
  it('says where the sound goes, with nothing to add when all is well', () => {
    expect(readOutput(jbl)).toEqual({ line: 'Headset · 44.1 kHz · volume 31%', alert: null, notes: [] });
    expect(readOutput(null).alert).toBeNull();
    expect(readOutput({ id: '', name: 'System default' }).line).toBe('System default');
  });
  it('no output, muted, at 0 and missing are alerts', () => {
    expect(readOutput({ ...jbl, id: null, name: '', error: 'No default audio output' }).alert).toBe('NO OUTPUT');
    expect(readOutput({ ...jbl, muted: true }).alert).toBe('OUTPUT MUTED');
    expect(readOutput({ ...jbl, volume: 0 }).notes[0]!.tag).toBe('VOLUME 0');
    expect(readOutput({ ...jbl, missing: true }).alert).toBe('OUTPUT MISSING');
  });
  it('a capturing app is a note, not an alert: the system does not say whose sound it takes', () => {
    const r = readOutput({ ...jbl, capture: 'Loopback' });
    expect(r.alert).toBeNull();
    expect(r.notes[0]).toMatchObject({ tag: 'CAPTURE', text: 'Loopback may be taking the sound' });
    expect(r.notes[0]!.alert).toBeUndefined();
  });
  it('every note fits on one line', () => {
    const all = readOutput({ ...jbl, channels: 1, missing: true, muted: true, capture: 'Rogue Amoeba (Loopback, SoundSource or Audio Hijack)' }).notes;
    expect(all).toHaveLength(4);
    for (const n of all) expect(`${n.tag} ${n.text}`.length).toBeLessThanOrEqual(56);
  });
  it('a headset in phone quality says why', () => {
    expect(readOutput({ ...jbl, rate: 16000, channels: 1 }).notes[0]!.more).toContain('another record input');
    expect(inputLabel(jbl)).toBe('Headset (Bluetooth)');
  });
});
