import { describe, expect, it } from 'vitest';
import { fits, MIN_H, MIN_W } from '../src/viewport.ts';

describe('minimum viewport', () => {
  it('is 1180 × 600, inclusive', () => {
    expect([MIN_W, MIN_H]).toEqual([1180, 600]);
    expect(fits(1180, 600)).toBe(true);
    expect(fits(1179, 900)).toBe(false);
    expect(fits(1920, 599)).toBe(false);
    expect(fits(390, 844)).toBe(false);
  });
});
