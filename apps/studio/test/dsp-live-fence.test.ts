import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { FRAMES, MAX_EVENTS, type DspCommand } from '../../../experiments/dsp-wasm/host/chain.ts';
import { DspRenderer, Projection } from '../src/audio/wasm/renderer.ts';
import { on, param, polyPatch, rate, start } from './dsp-fixtures.ts';

async function setup(native: boolean) {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => new Response(new Uint8Array(readFileSync(url)))));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const send = vi.fn<(command: DspCommand) => void>();
  const renderer = new DspRenderer('sync', { native, send, mixerPort: () => { throw Error('sync uses the control port'); } }, rate);
  const projection = new Projection('inst', 'poly', { ...polyPatch });
  await renderer.prepare();
  function plan(t0: number, events: DeviceEvent[]) {
    const queued = renderer.render({ track: 0, modules: [projection], t0, events: [events], direct: true }, () => {});
    if (queued) for (const event of events) projection.remember(event);
    return queued;
  }
  function open(t0: number, events: DeviceEvent[]) {
    expect(plan(t0, events)).toBe(!native);
    const open = send.mock.calls.map(([m]) => m).findLast(m => m.t === 'dspOpen')!;
    renderer.receive({ t: 'dspReady', track: 0, token: open.token });
    if (native) expect(plan(t0, events)).toBe(true);
    return open.token;
  }
  return { renderer, projection, send, plan, open };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([true, false])('keeps scheduled retriggers ahead of conflicting direct keys after a sync receipt (native: %s)', async native => {
  const { renderer, projection, send, plan, open } = await setup(native);
  const current = [on(start, 60), { kind: 'off', note: 60, t: start + 360 } as const, on(start + 400, 60, 0.4)];
  const token = open(start, current);
  const next = start + FRAMES;
  expect(plan(next, [])).toBe(true);
  renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
  renderer.advance(start + 128);

  const expression = { kind: 'data', data: { action: 'expression', note: 60, bend: 1, slide: 0, pressure: 0.5 } } as const;
  expect(renderer.live(0, projection.id, expression, next + FRAMES)).toBe(false);
  expect(renderer.live(0, projection.id, { kind: 'off', note: 60 }, next + FRAMES)).toBe(false);
  expect(renderer.live(0, projection.id, { kind: 'on', note: 61, vel: 0.3 }, next + FRAMES)).toBe(true);
  const direct = send.mock.calls.flatMap(([m]) => m.t === 'dspLive' ? [m.event] : []);
  expect(direct).toEqual([{ kind: 'on', note: 61, vel: 0.3 }]);

  renderer.advance(next - 1);
  renderer.receive({ t: 'dspFault', track: 0, token, message: 'lost callback' });
  const resumed = projection.resume(next, []).filter(e => e.kind === 'on' || e.kind === 'data');
  expect(resumed).toEqual([on(next, 60, 0.4), on(next, 61, 0.3)]);
});

it('bounds the fence to the acknowledged window and its route generation', async () => {
  const { renderer, projection, plan, open } = await setup(true);
  const next = start + FRAMES;
  const expression = { action: 'expression', note: 61, bend: 1, slide: 0, pressure: 0.5 } as const;
  const token = open(start, [
    on(start + 400, 60),
    { kind: 'data', t: start + 400, data: expression },
    on(start + 450, 62),
    on(start + 475, 63),
  ]);
  expect(plan(next, [])).toBe(true);
  renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
  renderer.advance(start + 400);
  expect(renderer.live(0, projection.id, { kind: 'off', note: 60 }, next)).toBe(false);
  expect(renderer.live(0, projection.id, { kind: 'off', note: 61 }, next)).toBe(false);
  renderer.advance(start + 451);
  expect(renderer.live(0, projection.id, { kind: 'off', note: 62 }, next)).toBe(true);

  renderer.release(projection.id);
  const replacement = open(next, []);
  expect(plan(next + FRAMES, [])).toBe(true);
  renderer.receive({ t: 'dspDone', track: 0, token: replacement, t0: next, ms: [null] });
  renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
  expect(renderer.live(0, projection.id, { kind: 'off', note: 63 }, next)).toBe(true);
});

it.each([true, false])('keeps the pitch fence while a playing plan still lacks a receipt (native: %s)', async native => {
  const { renderer, projection, send, plan, open } = await setup(native);
  const token = open(start, [on(start, 60)]);
  renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
  const current = start + FRAMES;
  const next = current + FRAMES;
  expect(plan(current, [{ kind: 'off', note: 60, t: current + 20 }])).toBe(true);
  expect(plan(next, [])).toBe(true);
  renderer.advance(current);

  expect(renderer.live(0, projection.id, { kind: 'on', note: 60, vel: 0.5 }, next + FRAMES)).toBe(false);
  expect(renderer.live(0, projection.id, { kind: 'on', note: 72, vel: 0.5 }, next + FRAMES)).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ t: 'dspLive', token, track: 0, event: { kind: 'on', note: 72, vel: 0.5 } });
});

function ramp(t0: number, count: number) {
  return Array.from({ length: count }, (_, i) => param(t0 + i * 3, 'cutoff', 400 + i * 8));
}

it.each([true, false])('keeps accepted blocks when later automation exceeds the DSP budget (native: %s)', async native => {
  const { renderer, projection, send, plan, open } = await setup(native);
  const token = open(start, [on(start, 60)]);
  const last = start + FRAMES;
  const cut = last + FRAMES;
  const done = vi.fn();
  expect(renderer.render({ track: 0, modules: [projection], t0: last, events: [[]], direct: true }, done)).toBe(true);
  expect(plan(cut, ramp(cut, MAX_EVENTS + 1))).toBe(false);
  expect(send).toHaveBeenLastCalledWith({ t: 'dspClose', track: 0, token, until: cut });
  expect(renderer.active).toBe(1);
  expect(renderer.failures).toBe(0);
  expect(done).not.toHaveBeenCalled();

  renderer.receive({ t: 'dspDone', track: 0, token, t0: start, ms: [null] });
  renderer.receive({ t: 'dspDone', track: 0, token, t0: last, ms: [0.01] });
  expect(done).toHaveBeenCalledExactlyOnceWith([0.01], undefined);
  expect(renderer.active).toBe(1);
  renderer.advance(cut);
  expect(renderer.active).toBe(0);
  expect(open(cut + FRAMES, [])).not.toBe(token);
});

it('takes the framed path when a first block only exceeds budget after restoring state', async () => {
  const { renderer, send, open, plan } = await setup(true);
  expect(plan(start, ramp(start, MAX_EVENTS))).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(renderer.active).toBe(0);
  expect(renderer.failures).toBe(0);
  open(start + FRAMES, []);
  expect(renderer.active).toBe(1);
});
