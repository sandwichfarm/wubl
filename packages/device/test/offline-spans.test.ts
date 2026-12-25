import { expect, it, vi } from 'vitest';
import type { DeviceToShell } from '@wubl/protocol';
import { createDeviceCore, type DeviceDefinition, type DeviceProcessor } from '../src/core.ts';
import { checkDevice, harness, runChecks } from '../src/conformance.ts';
import { struck } from './fixtures/instruments.ts';

const start = 2 ** 33;
const pull = {
  type: 'render', offline: true, offlineBlockFrames: 512, t0: start, events: [],
  frames: 1536, bpm: 142, playing: true,
};

function fixture(def: Partial<DeviceDefinition> = {}) {
  const render = vi.fn<DeviceProcessor['render']>((out, _offset, _frames, ctx) => {
    if (ctx.input) out.set(ctx.input);
    else out.fill(ctx.frame - start + 1);
  });
  const messages: DeviceToShell[] = [];
  const core = createDeviceCore({
    name: 'span', params: [], pages: [], role: 'instrument', offlineSpans: true,
    create: () => ({ render }), ...def,
  }, message => messages.push(message));
  core.handle({ type: 'configure', sampleRate: 48000, blockFrames: 512, encoding: 'f32' });
  messages.length = 0;
  return { core, render, messages };
}

it('preserves the time and DSP view of each block in a single event-free result', () => {
  const { core, render, messages } = fixture();
  expect(core.hello.offlineSpans).toBe(true);
  core.handle(pull);
  expect(render).toHaveBeenCalledTimes(3);
  for (const [i, [out, offset, frames, ctx]] of render.mock.calls.entries()) {
    expect([offset, frames, out.length]).toEqual([0, 512, 1024]);
    expect(ctx).toMatchObject({ frame: start + i * 512, bpm: 142, playing: true, offline: true, input: null });
  }
  const pcm = Float32Array.from({ length: 3072 }, (_, i) => 1 + Math.floor(i / 1024) * 512);
  expect(messages).toEqual([{ type: 'block', pcm, frames: 1536, t0: start, ms: 0 }]);
});

it('aligns stereo effect views and leaves ordinary offline requests alone', () => {
  const { core, render, messages } = fixture({ role: 'effect' });
  const input = Float32Array.from({ length: 8192 }, (_, i) => 0.25 - i / 16384);
  const request = { ...pull, input, frames: 4096 };
  core.handle(request);
  expect(render).toHaveBeenCalledTimes(8);
  expect(render.mock.calls.map(call => call[3].input?.length)).toEqual(Array(8).fill(1024));
  expect(messages).toEqual([{ type: 'block', pcm: input, frames: 4096, t0: start, ms: 0 }]);
  core.handle({ ...request, offlineBlockFrames: undefined });
  expect(render).toHaveBeenCalledTimes(9);
  expect(render.mock.calls[8]![2]).toBe(4096);
});

it('withholds the capability from ineligible definitions', () => {
  const variants: Partial<DeviceDefinition>[] = [
    { offlineSpans: false }, { sidechain: true }, { samples: true }, { reports: true },
    { encodings: ['i16b64'] },
  ];
  for (const def of variants) expect(fixture(def).core.hello).not.toHaveProperty('offlineSpans');
});

it('faults before DSP on an invalid marked pull or a changed configuration', () => {
  const { core, render, messages } = fixture();
  const bad = [
    { offline: false }, { recording: true }, { sidechain: new Float32Array(3072) },
    { events: [{ kind: 'panic', t: start }] }, { events: null },
    { frames: 512 }, { frames: 1023 }, { frames: 4608 },
    { offlineBlockFrames: 256 }, { input: new Float32Array(3072) },
  ];
  for (const patch of bad) core.handle({ ...pull, ...patch });
  for (const config of [{ encoding: 'i16b64', blockFrames: 512 }, { encoding: 'f32', blockFrames: 256 }]) {
    core.handle({ type: 'configure', ...config });
    core.handle(pull);
  }
  expect(render).not.toHaveBeenCalled();
  expect(messages.filter(m => m.type === 'fault')).toHaveLength(bad.length + 2);
  const fx = fixture({ role: 'effect' });
  for (const input of [undefined, 'not f32', new Float32Array(1024)]) fx.core.handle({ ...pull, input });
  expect(fx.messages).toEqual(Array(3).fill({ type: 'fault', message: 'invalid offline span' }));
  expect(fx.render).not.toHaveBeenCalled();
});

const effect: DeviceDefinition = {
  name: 'effect', role: 'effect', params: [], pages: [], offlineSpans: true,
  create: () => ({ render(out, _, __, ctx) { if (ctx.input) out.set(ctx.input); } }),
};

it.each([struck, effect])('matches grouped and single-block renders for $name', def => {
  const result = checkDevice({ ...def, offlineSpans: true });
  expect(result.checks).toContainEqual({ name: 'offline grouping preserves each block', ok: true });
});

it.each([
  ['group', 'invalid grouped block'],
  ['reference', 'invalid reference block'],
  ['data', 'offline samples differ'],
])('identifies a broken %s in the span conformance check', (failure, detail) => {
  const result = runChecks(effect, () => {
    const h = harness(effect);
    const send = h.send;
    h.send = msg => {
      const replies = send(msg);
      if (typeof msg !== 'object' || !msg || !('offline' in msg) || !('t0' in msg) || msg.t0 === 0) return replies;
      const grouped = 'offlineBlockFrames' in msg;
      if ((failure === 'group' && grouped) || (failure === 'reference' && !grouped)) return [];
      const output = replies[0];
      if (failure === 'data' && grouped && output?.type === 'block' && output.pcm instanceof Float32Array) {
        output.pcm[output.pcm.length - 1] = -1;
      }
      return replies;
    };
    return h;
  });
  expect(result.checks.find(c => c.name === 'offline grouping preserves each block')).toMatchObject({ ok: false, detail });
});
