import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyProject, mixDevice, returnsOf, sendParam } from '@wubl/engine';
import { setAutomation, trackLanes } from '../src/arrange.ts';
import { fmtAutoValue, paramLabel, stripParams } from '../src/ui/param-label.ts';

describe('paramLabel', () => {
  const list = [
    { device: 'd', param: 'kick_tune', name: 'TUNE' },
    { device: 'd', param: 'snare_tune', name: 'TUNE' },
    { device: 'd', param: 'snare_tone', name: 'TONE' },
    { device: 'd', param: 'x', name: 'LEVEL' },
    { device: 'd', param: 'y', name: 'LEVEL' },
    { device: 'e', param: 'tune', name: 'TUNE' },
  ];
  it('leaves a unique name alone', () => expect(paramLabel(list, list[2]!)).toBe('TONE'));
  it('qualifies a repeated name by its id', () => {
    expect(paramLabel(list, list[0]!)).toBe('KICK TUNE');
    expect(paramLabel(list, list[1]!)).toBe('SNARE TUNE');
  });
  it('falls back to the whole id when the id does not end in the name', () => expect(paramLabel(list, list[3]!)).toBe('X LEVEL'));
  it('only compares params of the same module', () => expect(paramLabel(list, list[5]!)).toBe('TUNE'));
});

describe('strip automation', () => {
  const p = emptyProject();
  const t = p.tracks[0]!;
  const rets = returnsOf(p);
  const list = stripParams(t.id, t, rets, t.sends ?? []);

  it('lists fader, pan and a send per return on the track strip', () => {
    expect(list.map((x) => x.name)).toEqual(['VOLUME', 'PAN', ...rets.map((_, k) => `SEND ${String.fromCharCode(65 + k)}`)]);
    expect(list.every((x) => x.device === mixDevice(t.id) && x.module === 'mix')).toBe(true);
    expect(list[0]).toMatchObject({ param: 'volume', min: -70, max: 6, def: t.volume });
    expect(list[1]).toMatchObject({ param: 'pan', min: -1, max: 1, def: t.pan });
    expect(list[2]).toMatchObject({ param: sendParam(rets[0]!.id), min: -70, max: 6 });
  });

  it('shows dB and L/C/R for strip lanes, plain numbers for module params', () => {
    const d = mixDevice(t.id);
    expect(fmtAutoValue(d, 'volume', -6)).toBe('-6.0 dB');
    expect(fmtAutoValue(d, 'volume', 3)).toBe('+3.0 dB');
    expect(fmtAutoValue(d, sendParam('r'), -70)).toBe('-∞ dB');
    expect(fmtAutoValue(d, 'pan', 0)).toBe('C');
    expect(fmtAutoValue(d, 'pan', -0.25)).toBe('L25');
    expect(fmtAutoValue(d, 'pan', 1)).toBe('R100');
    expect(fmtAutoValue('dev1', 'cutoff', 0.5)).toBe('0.50');
  });

  it('counts a strip lane as the track\'s own', () => {
    const a = setAutomation(p.arrangement ?? emptyArrangement(p.tracks.length), mixDevice(t.id), 'volume', [{ tick: 0, value: -12 }]);
    const q = { ...p, arrangement: a };
    expect(trackLanes(q, 0).map((l) => l.param)).toEqual(['volume']);
    expect(trackLanes(q, 1)).toEqual([]);
  });
});
