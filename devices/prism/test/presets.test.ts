import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import { params } from '../src/params.ts';
import { PRESETS } from '../src/presets.ts';
import { withDefaults } from './util.ts';

describe('prism presets', () => {
  const spec = new Map(params.map((p) => [p.id, p]));
  for (const pr of PRESETS) {
    it(`${pr.name}: every value names a param and sits in its range`, () => {
      for (const [id, v] of Object.entries(pr.values)) {
        const p = spec.get(id);
        expect(p, id).toBeDefined();
        expect(v, id).toBeGreaterThanOrEqual(p!.min); expect(v, id).toBeLessThanOrEqual(p!.max);
      }
    });
    it(`${pr.name}: plays, bounded`, () => {
      const h = harness(withDefaults(pr.values));
      let peak = 0;
      for (let b = 0; b < 60; b++) {
        const y = h.render(b === 0 ? [{ t: h.t, kind: 'on', note: 48, vel: 0.9 }, { t: h.t, kind: 'on', note: 55, vel: 0.9 }] : b === 40 ? [{ t: h.t, kind: 'off', note: 48 }, { t: h.t, kind: 'off', note: 55 }] : []);
        for (const v of y) peak = Math.max(peak, Math.abs(v));
      }
      expect(peak).toBeGreaterThan(0.01); expect(peak).toBeLessThanOrEqual(1);
    });
  }
});
