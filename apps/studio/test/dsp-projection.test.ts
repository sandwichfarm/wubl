import type { DeviceEvent } from '@wubl/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { definition as poly } from '../../../devices/poly/src/device.ts';
import { FRAMES, type DspCommand } from '../../../experiments/dsp-wasm/host/chain.ts';
import { DspRenderer, Projection } from '../src/audio/wasm/renderer.ts';

const start = 4096;
const params = { ...Object.fromEntries(poly.params.map(param => [param.id, param.default])), atk: 1, dec: 5, sus: 100, rel: 420 };
const chord = [60, 61, 62, 63, 64, 65, 66, 67];
const on = (t: number, note: number): DeviceEvent => ({ kind: 'on', note, vel: 0.8, t });
const off = (t: number, note: number): DeviceEvent => ({ kind: 'off', note, t });
const release = (t: number, value: number): DeviceEvent => ({ kind: 'param', id: 'rel', value, t });

function held(projection: Projection, t: number) {
  return projection.resume(t, []).flatMap(event => event.kind === 'on' ? [event.note] : []);
}

function releasedChord(projection: Projection, t: number) {
  for (const note of chord) projection.remember(on(t, note));
  projection.remember(off(t + 256, 67));
}

afterEach(() => vi.restoreAllMocks());

it('counts active release tails when a ninth attack steals a slot', () => {
  const projection = new Projection('inst', 'poly', { ...params });
  releasedChord(projection, start);
  const before = projection.checkpoint();
  projection.remember(on(start + 512, 68));
  expect(held(projection, start + 1024)).toEqual([61, 62, 63, 64, 65, 66, 68]);

  projection.rewind(before);
  projection.remember(on(start + 48_000, 68));
  expect(held(projection, start + 49_000)).toEqual([60, 61, 62, 63, 64, 65, 66, 68]);
});

it('applies release automation at its frame and preserves checkpoints across replay', () => {
  const projection = new Projection('inst', 'poly', { ...params });
  releasedChord(projection, start);
  const before = projection.checkpoint();
  projection.remember(release(start + 384, 5));
  projection.remember(on(start + 1024, 68));
  expect(held(projection, start + 1024)).toContain(60);

  projection.rewind(before);
  projection.remember(on(start + 1024, 68));
  expect(projection.params.rel).toBe(420);
  expect(held(projection, start + 1024)).not.toContain(60);
});

it('removes release tails from the shadow when a new processor starts with a held-note rehydration', () => {
  const projection = new Projection('inst', 'poly', { ...params });
  releasedChord(projection, start);
  projection.restarted(start + FRAMES);
  projection.remember(on(start + FRAMES, 68));
  expect(held(projection, start + 2 * FRAMES)).toEqual([60, 61, 62, 63, 64, 65, 66, 68]);
});

it('folds scheduled amplitude changes into immediate live replay without replacing the ahead patch', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const sent: DspCommand[] = [];
  const engine = new DspRenderer('sync', { native:true, send:m => sent.push(m), mixerPort:() => { throw Error(); } }, 48_000);
  const projection = new Projection('inst', 'poly', { ...params });
  await engine.prepare();
  const done = () => {};
  expect(engine.render({ track: 0, modules: [projection], t0: start, events: [[]], direct: true }, done)).toBe(false);
  const token = sent[0]!.token;
  engine.receive({ t:'dspReady', track:0, token });
  const initial = [...chord.map(note => on(start, note)), off(start + 256, 67)];
  expect(engine.render({ track: 0, modules: [projection], t0: start, events: [initial], direct: true }, done)).toBe(true);
  for (const event of initial) projection.remember(event);
  engine.receive({ t:'dspDone', track:0, token, t0:start, ms:[null] });

  const next = start + FRAMES;
  const scheduled = [release(next, 5), on(next + 480, 68)];
  expect(engine.render({ track: 0, modules: [projection], t0: next, events: [scheduled], direct: true }, done)).toBe(true);
  for (const event of scheduled) projection.remember(event);
  const fallback = next + FRAMES;
  expect(engine.render({ track: 0, modules: [projection], t0: fallback, events: [[]], direct: true }, done)).toBe(true);
  const expression = { action:'expression', note:61, bend:5, slide:0, pressure:0.5 } as const;
  engine.advance(start);
  expect(engine.live(0, projection.id, { kind:'data', data:expression }, fallback + FRAMES)).toBe(true);
  expect(projection.params.rel).toBe(5);
  engine.advance(fallback - 1);
  engine.receive({ t:'dspFault', track:0, token, message:'lost callback' });
  expect(held(projection, fallback)).toEqual([60, 61, 62, 63, 64, 65, 66, 68]);
  expect(projection.resume(fallback, [])).toContainEqual({ kind:'data', data:expression, t:fallback });
});
