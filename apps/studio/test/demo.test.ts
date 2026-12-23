import { describe, expect, it } from 'vitest';
import { checkProject, normalizeProject, songEnd, TICKS_PER_BAR as BAR, TICKS_PER_STEP as S, type Note } from '@wubl/engine';
import type { DeviceDefinition } from '@wubl/device';
import { demoProject, KEY_PCS, PROG, SONG_BARS } from '../src/demo.ts';
import { definition as drums } from '../../../devices/drums/src/device.ts';
import { definition as poly } from '../../../devices/poly/src/device.ts';
import { definition as keys } from '../../../devices/keys/src/device.ts';
import { definition as dust } from '../../../devices/dust/src/device.ts';
import { definition as tape } from '../../../devices/fx-tape/src/device.ts';
import { definition as reverb } from '../../../devices/fx-reverb/src/device.ts';
import { definition as delay } from '../../../devices/fx-delay/src/device.ts';

const DEFS: Record<string, DeviceDefinition> = { drums, poly, keys, dust, 'fx-tape': tape, 'fx-reverb': reverb, 'fx-delay': delay };

describe('demo song', () => {
  const p = demoProject();

  it('is a valid project that normalizes to itself', () => {
    expect(typeof checkProject(JSON.parse(JSON.stringify(p)))).toBe('object');
    const n = normalizeProject(p);
    expect(n.arrangement).toEqual(p.arrangement);
    expect(n.tracks.map((t) => t.slots)).toEqual(p.tracks.map((t) => t.slots));
  });

  it('is a full timeline composition', () => {
    expect(songEnd(p.arrangement)).toBe(SONG_BARS * BAR);
    expect(p.arrangement!.loop.on).toBe(false);
    expect(p.arrangement!.markers.length).toBeGreaterThanOrEqual(6);
    // Every track has an instrument and something to play.
    for (const [i, t] of p.tracks.entries()) {
      expect(t.instrument, t.name).not.toBeNull();
      expect(p.arrangement!.lanes[i]!.length, t.name).toBeGreaterThan(0);
    }
  });

  it('every region points at a clip', () => {
    p.arrangement!.lanes.forEach((lane, i) => {
      for (const r of lane) expect(p.tracks[i]!.slots[r.slot], `${p.tracks[i]!.name} row ${r.slot}`).not.toBeNull();
    });
  });

  it('uses only real modules and params, all in range', () => {
    for (const t of p.tracks) {
      for (const ref of [t.instrument!, ...t.effects]) {
        const def = DEFS[ref.kind];
        expect(def, ref.kind).toBeDefined();
        expect(def!.role).toBe(ref === t.instrument ? 'instrument' : 'effect');
        for (const [id, v] of Object.entries(ref.params)) {
          const spec = def!.params.find((s) => s.id === id);
          expect(spec, `${t.name}: ${ref.kind}.${id}`).toBeDefined();
          expect(v, `${t.name}: ${ref.kind}.${id}`).toBeGreaterThanOrEqual(spec!.min);
          expect(v, `${t.name}: ${ref.kind}.${id}`).toBeLessThanOrEqual(spec!.max);
        }
      }
    }
  });

  it('notes are sane: inside the clip, velocity 0..1, no overlapping duplicates', () => {
    for (const t of p.tracks) for (const c of t.slots) {
      if (!c) continue;
      for (const n of c.notes) {
        expect(n.tick, `${t.name}/${c.name}`).toBeGreaterThanOrEqual(0);
        expect(n.tick, `${t.name}/${c.name}`).toBeLessThan(c.lengthTicks);
        expect(n.dur).toBeGreaterThan(0);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
      }
      const seen = new Set(c.notes.map((n) => `${n.tick}:${n.pitch}`));
      expect(seen.size, `${t.name}/${c.name}`).toBe(c.notes.length);
    }
  });

  it('drum hits sit on the grid, so STEPS shows every one', () => {
    const t = p.tracks.find((x) => x.instrument!.kind === 'drums')!;
    for (const c of t.slots) if (c) for (const n of c.notes) expect(n.tick % S, `${c.name} tick ${n.tick}`).toBe(0);
  });

  function walkApproaches(song: ReturnType<typeof demoProject>) {
    const walk = song.tracks.flatMap(t => t.slots).find(c => c?.name === 'WALK')!;
    return walk.notes.filter(n => n.tick % BAR === 14 * S);
  }

  it('walks into each next bass root from the nearest scale note, including the loop back to bar one', () => {
    const approaches = walkApproaches(p);
    expect(approaches).toHaveLength(PROG.A.length);
    for (const [i, note] of approaches.entries()) {
      const root = PROG.A[i]!.root;
      const next = PROG.A[(i + 1) % PROG.A.length]!.root;
      const direction = Math.sign(root - next);
      expect(Math.sign(note.pitch - next)).toBe(direction);
      expect(KEY_PCS).toContain(note.pitch % 12);
      expect(Math.abs(note.pitch - next)).toBeLessThanOrEqual(2);
      if (Math.abs(note.pitch - next) === 2) expect(KEY_PCS).not.toContain((next + direction) % 12);
    }
  });

  it('lands early on the next root if a pentatonic gap leaves no passing note', () => {
    // D minor pentatonic has neither B♭ nor B between A and C.
    const natural = KEY_PCS.splice(0, KEY_PCS.length, 2, 5, 7, 9, 0);
    try {
      expect(walkApproaches(demoProject()).map(n => n.pitch)).toEqual([33, 36, 38, 36]);
    } finally {
      KEY_PCS.splice(0, KEY_PCS.length, ...natural);
    }
    expect(walkApproaches(demoProject())).toEqual(walkApproaches(p));
  });

  it('pitched parts stay in D minor (E♭ only in the bridge, B only over Am9)', () => {
    const pc = (n: Note) => ((n.pitch % 12) + 12) % 12;
    const pitched = p.tracks.filter((t) => t.instrument!.kind !== 'drums' && t.instrument!.kind !== 'dust');
    for (const t of pitched) for (const [row, c] of t.slots.entries()) {
      if (!c) continue;
      const prog = row === 3 ? PROG.BRIDGE : null;
      for (const n of c.notes) {
        const k = pc(n);
        if (KEY_PCS.includes(k)) continue;
        // Allowed colours: E♭ in the bridge row, B where the chord is Am9.
        const bar = Math.floor(n.tick / BAR);
        const okEb = k === 3 && prog !== null;
        const chords = row === 7 ? PROG.OUTRO : row === 2 || row === 5 ? PROG.B : row === 3 ? PROG.BRIDGE : PROG.A;
        const okB = k === 11 && chords[bar % chords.length]!.name === 'Am9';
        expect(okEb || okB, `${t.name}/${c.name} pitch ${n.pitch} at bar ${bar + 1}`).toBe(true);
      }
    }
  });
});
