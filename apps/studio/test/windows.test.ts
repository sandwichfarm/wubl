import { describe, expect, it } from 'vitest';
import { firstPlacement } from '../src/state.svelte.ts';

describe('module window placement', () => {
  it('opens a small interface at its own size where it always did', () => {
    expect(firstPlacement('a', { w: 480, h: 240 }, 0, 1440, 900)).toEqual({ id: 'a', x: 260, y: 120, scale: 1 });
  });
  it('scales a large interface down to fit, fully on screen', () => {
    const w = firstPlacement('a', { w: 1040, h: 660 }, 0, 1280, 720);
    expect(w.scale).toBeLessThan(1);
    expect(w.x).toBeGreaterThanOrEqual(0); expect(w.y).toBeGreaterThanOrEqual(0);
    expect(w.x + 1040 * w.scale).toBeLessThanOrEqual(1280);
    expect(w.y + 660 * w.scale + 36).toBeLessThanOrEqual(720);
  });
});
