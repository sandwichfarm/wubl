import { describe, expect, it } from 'vitest';
import { emptyArrangement, emptyProject, findModule, MASTER_CHAIN, newRegion, RETURN_A, returnsOf, TICKS_PER_BAR, withSend, withSlotShape, withStrip, type Project, type SlotPatch, type StripPatch } from '@wubl/engine';
import { bindProject, ToolError } from '../src/agent/args.ts';
import { bindReturns, busesOut, latencyMs, parseStripTone, setStrip, stripOut } from '../src/agent/routing.ts';
import { slotBlend, trackStructure } from '../src/agent/tools-structure.ts';
import { flattenTrack } from '../src/audio-clips.ts';

const FROZEN = 'sha256:' + 'a'.repeat(64);

/** Track 1 (KIT) with a synth and two effects, frozen, on the timeline; return A with a reverb. */
function base(): Project {
  const p = emptyProject('t');
  const clip = { id: 'c', name: 'C', lengthTicks: TICKS_PER_BAR, notes: [{ tick: 0, dur: 120, pitch: 60, vel: 0.8 }] };
  return {
    ...p,
    tracks: p.tracks.map((t, i) => (i === 0 ? withSend({
      ...t, name: 'KIT', instrument: { id: 'syn', kind: 'poly', params: {} },
      effects: [{ id: 'fx1', kind: 'fx-delay', params: {} }, { id: 'fx2', kind: 'fx-reverb', params: {} }],
      slots: t.slots.map((c, j) => (j === 0 ? clip : c)),
    }, 0, { db: -6 }) : t)),
    returns: returnsOf(p).map((b, r) => (r === 0 ? { ...b, effects: [{ id: 'rv', kind: 'fx-reverb', params: {} }] } : b)),
    arrangement: { ...emptyArrangement(p.tracks.length), lanes: p.tracks.map((_, i) => (i === 0 ? [newRegion(0, 0, 2 * TICKS_PER_BAR)] : [])) },
  };
}

/** The store's strip, slot, latency and flatten methods over a plain project, via the pure edits. */
function standIn(p = base()) {
  const s = {
    project: p,
    status: '',
    latency: {} as Record<number, number>,
    renameTrack() {},
    setMix() {},
    setSend() {},
    setReturn() {},
    setStrip(chain: number, m: StripPatch) { s.project = withStrip(s.project, chain, m); },
    chainLatency: (chain: number) => s.latency[chain] ?? 0,
    setSlot(id: string, m: SlotPatch) {
      const at = findModule(s.project, id);
      if (!at || at.slot === 0) return false;
      if (at.chain < 32 && s.project.tracks[at.chain]?.frozen) { s.status = 'KIT is frozen: unfreeze it to change its modules'; return false; }
      s.project = withSlotShape(s.project, id, m);
      return true;
    },
    async flatten(i: number) {
      const r = flattenTrack(s.project, i, { sample: FROZEN, frames: 48000 * 3 });
      if (typeof r === 'string') return { ok: false as const, reason: r };
      s.project = r;
      return { ok: true as const, track: i, slot: 0, sample: FROZEN };
    },
  };
  bindProject(() => s.project);
  bindReturns(() => returnsOf(s.project).length);
  return s;
}
type S = ReturnType<typeof standIn>;
const strip = (s: S, a: Record<string, unknown>) => setStrip(s as never, a) as Record<string, unknown>;

describe('agent strip tone and width', () => {
  it('parses cutoffs and width; null and 0 turn them off', () => {
    expect(parseStripTone({ hpf_hz: 80, lpf_hz: 12000, width: 0.5 })).toEqual({ hpf: 80, lpf: 12000, width: 0.5 });
    expect(parseStripTone({ hpf_hz: null, lpf_hz: 0, width: null })).toEqual({ hpf: null, lpf: null, width: null });
    expect(parseStripTone({ volume_db: -3 })).toEqual({});
    expect(() => parseStripTone({ hpf_hz: 5 })).toThrow(ToolError);
    expect(() => parseStripTone({ lpf_hz: 30000 })).toThrow(ToolError);
    expect(() => parseStripTone({ width: 3 })).toThrow(/width/);
  });

  it('sets a track, then clears it; the answer shows only what is set', () => {
    const s = standIn();
    const r = strip(s, { track: 1, hpf_hz: 120, lpf_hz: 9000, width: 0 });
    expect(r).toMatchObject({ ok: true, track: 1, hpf_hz: 120, lpf_hz: 9000, width: 0 });
    expect(s.project.tracks[0]).toMatchObject({ hpf: 120, lpf: 9000, width: 0 });
    const c = strip(s, { track: 1, hpf_hz: null, lpf_hz: 20000, width: 1 });
    expect(c.hpf_hz).toBeUndefined();
    expect(c.lpf_hz).toBeUndefined();
    expect(c.width).toBeUndefined();
    expect('hpf' in s.project.tracks[0]! || 'lpf' in s.project.tracks[0]! || 'width' in s.project.tracks[0]!).toBe(false);
  });

  it('a return takes tone and width too, and shows its latency', () => {
    const s = standIn();
    s.latency[RETURN_A] = 96;
    const r = strip(s, { track: 'A', lpf_hz: 6000, width: 1.5 });
    expect(r).toMatchObject({ track: 'A', lpf_hz: 6000, width: 1.5, latency_frames: 96, latency_ms: 2 });
    expect(returnsOf(s.project)[0]).toMatchObject({ lpf: 6000, width: 1.5 });
    expect(() => strip(s, { track: 'A', name: 'X' })).toThrow(/hpf_hz, lpf_hz and width/);
  });

  it('get_session pieces: stripOut and busesOut carry tone and latency', () => {
    expect(stripOut({ hpf: 40 }, 0)).toEqual({ hpf_hz: 40 });
    expect(stripOut({}, 100)).toEqual({ latency_frames: 100, latency_ms: 2.1 });
    expect(latencyMs(48)).toBe(1);
    const p = withStrip(base(), RETURN_A, { hpf: 200 });
    const b = busesOut(p, (e) => e.kind, (c) => (c === MASTER_CHAIN ? 480 : 0));
    expect(b.returns[0]).toMatchObject({ hpf_hz: 200 });
    expect(b.master).toMatchObject({ latency_frames: 480, latency_ms: 10 });
  });
});

describe('agent effect slot blend', () => {
  it('sets mix and mode, back to stereo full wet', () => {
    const s = standIn();
    const ref = s.project.tracks[0]!.effects[0]!;
    expect(slotBlend(s as never, ref, 1, { mix: 0.25, mode: 'mid' })).toEqual({ ok: true, chain: 1, mix: 0.25, mode: 'mid' });
    expect(s.project.tracks[0]!.effects[0]).toMatchObject({ mix: 0.25, ms: 'mid' });
    expect(slotBlend(s as never, ref, 1, { mode: 'side' })).toMatchObject({ mix: 0.25, mode: 'side' });
    expect(slotBlend(s as never, ref, 1, { mix: 1, mode: 'stereo' })).toMatchObject({ mix: 1, mode: 'stereo' });
    const e = s.project.tracks[0]!.effects[0]!;
    expect(e.mix).toBeUndefined();
    expect(e.ms).toBeUndefined();
  });

  it('refuses an instrument, nothing to set, bad values and a frozen track', () => {
    const s = standIn();
    const t = s.project.tracks[0]!;
    expect(() => slotBlend(s as never, t.instrument!, 0, { mix: 0.5 })).toThrow(/instrument/);
    expect(() => slotBlend(s as never, t.effects[0]!, 1, {})).toThrow(/mix .* mode/);
    expect(() => slotBlend(s as never, t.effects[0]!, 1, { mix: 2 })).toThrow(ToolError);
    expect(() => slotBlend(s as never, t.effects[0]!, 1, { mode: 'left' })).toThrow(/mode/);
    s.project = { ...s.project, tracks: s.project.tracks.map((x, i) => (i === 0 ? { ...x, frozen: { sample: FROZEN, frames: 1000 } } : x)) };
    expect(() => slotBlend(s as never, t.effects[0]!, 1, { mix: 0.5 })).toThrow(/frozen/);
  });

  it('works on a return effect', () => {
    const s = standIn();
    const ref = returnsOf(s.project)[0]!.effects[0]!;
    expect(slotBlend(s as never, ref, 1, { mix: 0.4 })).toMatchObject({ mix: 0.4, mode: 'stereo' });
    expect(returnsOf(s.project)[0]!.effects[0]!.mix).toBe(0.4);
  });
});

describe('agent flatten', () => {
  it('refuses a track that is not frozen', async () => {
    const s = standIn();
    await expect(trackStructure(s as never, 'flatten', { track: 1 })).rejects.toThrow(/not frozen: freeze it first/);
  });

  it('turns a frozen track into a sampler with one audio clip from bar 1', async () => {
    const s = standIn();
    s.project = withStrip({ ...s.project, tracks: s.project.tracks.map((x, i) => (i === 0 ? { ...x, frozen: { sample: FROZEN, frames: 48000 * 3 } } : x)) }, 0, { hpf: 90, width: 0.5 });
    const r = await trackStructure(s as never, 'flatten', { track: 1 }) as { ok: boolean; track: number; instrument: string; clip: { slot: number; bars: number; audio: boolean } };
    expect(r).toMatchObject({ ok: true, track: 1, frozen: false, instrument: 'sampler', clip: { slot: 1, audio: true } });
    expect(r.clip.bars).toBeGreaterThanOrEqual(1);
    const t = s.project.tracks[0]!;
    expect(t.frozen).toBeUndefined();
    expect(t.effects).toEqual([]);
    expect(t.slots[0]?.audio?.sample).toBe(FROZEN);
    // The strip and the send stay.
    expect(t).toMatchObject({ name: 'KIT', hpf: 90, width: 0.5 });
    expect(t.sends?.[0]?.db).toBe(-6);
    expect(s.project.arrangement!.lanes[0]!.map((g) => g.startTick)).toEqual([0]);
  });
});
