import { describe, expect, it } from 'vitest';
import { readOutput, unheard } from '../src/audio/output.ts';

const jbl = { id: 'dev-1', name: 'Headset', rate: 44100, channels: 2, bluetooth: true, missing: false, muted: false, volume: 0.31, capture: null, error: null };

describe('where the sound goes', () => {
  it('says only the device when nothing is surely wrong, a capturing app included', () => {
    const line = 'Headset · 44.1 kHz · volume 31%';
    expect(readOutput(jbl)).toEqual({ line, alert: null, fix: null });
    expect(readOutput({ ...jbl, capture: 'Loopback' })).toEqual({ line, alert: null, fix: null });
    expect(readOutput(null).alert).toBeNull();
  });
  it('a sure problem is one word with one fix', () => {
    expect(readOutput({ ...jbl, muted: true })).toMatchObject({ alert: 'MUTED', fix: 'unmute' });
    expect(readOutput({ ...jbl, volume: 0 })).toMatchObject({ alert: 'MUTED', fix: 'unmute' });
    expect(readOutput({ ...jbl, missing: true })).toMatchObject({ alert: 'MISSING', fix: 'default' });
    expect(readOutput({ ...jbl, id: null })).toMatchObject({ alert: 'NO OUTPUT', fix: null });
  });
  it('an unheard sound check names one cause, the likeliest first', () => {
    const capture = 'Rogue Amoeba (Loopback, SoundSource or Audio Hijack)';
    expect(unheard({ ...jbl, capture, muted: true })).toBe('Unmute the output');
    expect(unheard({ ...jbl, capture })).toBe('Rogue Amoeba may be taking the sound: stop capturing wubl there');
    expect(unheard({ ...jbl, volume: 0.1 })).toBe('Turn the system volume up');
    expect(unheard(jbl)).toBe('Try another output');
  });
});
