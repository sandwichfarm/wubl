import { describe, expect, it } from 'vitest';
import { paramLabel } from '../src/ui/param-label.ts';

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
