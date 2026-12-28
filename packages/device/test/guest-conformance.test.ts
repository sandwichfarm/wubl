import { expect, it, vi } from 'vitest';
import { B, SR, checkDevice, harness, runChecks } from '../src/conformance.ts';
import { PROTOCOL_VERSION, SamplePlayer, type DeviceDefinition, type DeviceEvent } from '../src/index.ts';
import { DeviceSession, timeToSilence } from '../src/verify.ts';

const id = 'sha256:' + 'd'.repeat(64);
const zone = (t: number): DeviceEvent => ({ kind:'zone', t, note:60, sample:id, start:0, frames:2, semis:0, gain:1 });
const on = (t: number): DeviceEvent => ({ kind:'on', t, note:60, vel:1 });

// Plain notes use the instrument's factory hit. A zone always selects the
// requested sample, including an explicit silent or still-unavailable one.
const sampler: DeviceDefinition = {
  name:'Pads', role:'instrument', samples:true, sidechain:true, params:[], pages:[],
  create() {
    const player = new SamplePlayer();
    const factoryHit = Float32Array.of(0.25, 0.125);
    let pending: Float32Array | null | undefined;
    return {
      zone(_note, _zone, pcm) { pending = pcm; },
      noteOn() {
        const sample = pending === undefined ? factoryHit : pending;
        pending = undefined;
        if (sample) player.play(sample);
        else player.stop();
      },
      panic() { player.stop(); },
      render(out, offset, frames, context) {
        for (let i = offset; i < offset + frames && player.playing; i++) {
          const [l, r] = player.next();
          const gain = 1 - Math.abs(context.sidechain?.[i * 2] ?? 0);
          out[i * 2] = l * gain;
          out[i * 2 + 1] = r * gain;
        }
      },
    };
  },
};

const duck: DeviceDefinition = {
  name:'Duck', role:'effect', sidechain:true, params:[], pages:[],
  create: () => ({
    render(out, offset, frames, { input, sidechain }) {
      for (let i = offset * 2; i < (offset + frames) * 2; i++) {
        out[i] = (input?.[i] ?? 0) * (1 - Math.abs(sidechain?.[i] ?? 0));
      }
    },
  }),
};

it('verifies exact sampler onset, missing and silent zones and all instrument sidechain checks', () => {
  const { checks } = checkDevice(sampler);
  const selected = checks.filter(c => c.name.startsWith('a zone ') || c.name.startsWith('sidechain:'));
  expect(selected).toHaveLength(8);
  expect(selected.filter(c => !c.ok)).toEqual([]);
});

it('checks stereo impulse response and valid, missing and malformed effect sidechains', () => {
  const { checks } = checkDevice(duck);
  expect(checks.find(c => c.name.startsWith('passes signal'))).toMatchObject({ ok:true });
  const selected = checks.filter(c => c.name.startsWith('sidechain:'));
  expect(selected).toHaveLength(3);
  expect(selected.filter(c => !c.ok)).toEqual([]);
  const h = harness(duck);
  const input = new Float32Array(B * 2).fill(0.5);
  const key = new Float32Array(B * 2);
  key.set([1, -0.5, 0.25, 0], 10);
  expect(h.render([on(6)], input, true, key).slice(10, 14)).toEqual(Float32Array.of(0,0.25,0.375,0.5));
  expect(h.render([], input)).toEqual(input);
});

it('keeps samples across reconfiguration, rejects malformed or duplicate loads, and permits reload after drop', () => {
  const session = new DeviceSession(sampler, { start:1024 });
  const play = () => {
    const t = session.frame + 1;
    return session.block(4, [zone(t), on(t)]);
  };
  const pcm = Float32Array.of(0.5, -0.25, 1, -1);
  const load = { type:'sample.load', id, frames:2, pcm };
  session.send({ ...load, pcm:new Uint8Array(4) });
  session.send({ ...load, frames:3 });
  expect(play()).toEqual(new Float32Array(8));
  session.send(load);
  session.send({ ...load, pcm:new Float32Array(4) });
  session.send({ type:'configure', protocol:PROTOCOL_VERSION, sampleRate:SR, blockFrames:4, channels:2, encoding:'f32' });
  expect(play()).toEqual(Float32Array.of(0,0,0.5,-0.25,1,-1,0,0));
  session.send({ type:'sample.drop', id });
  session.send({ type:'sample.drop', id });
  expect(play()).toEqual(new Float32Array(8));
  session.send({ ...load, pcm:Float32Array.of(-1,1,0.25,-0.5) });
  expect(play()).toEqual(Float32Array.of(0,0,-1,1,0.25,-0.5,0,0));
  expect(session.faults).toEqual([]);
});

it('preserves reverse playback metadata and drops a non-finite zone before processor dispatch', () => {
  const receive = vi.fn();
  const session = new DeviceSession({ ...sampler, create: env => ({ ...sampler.create(env), zone:receive }) });
  const pcm = Float32Array.of(1, -1, 0.5, -0.5);
  session.send({ type:'sample.load', id, frames:2, pcm });
  const event = { kind:'zone', note:60, t:2, sample:id, start:0, frames:2, semis:-12, gain:0.75, reverse:true };
  session.send({ type:'render', t0:0, frames:4, bpm:120, playing:true, events:[{ ...event, semis:NaN }, event] });
  expect(receive).toHaveBeenCalledExactlyOnceWith(60, {
    sample:id, start:0, frames:2, semis:-12, gain:0.75, reverse:true,
  }, pcm);
  expect(receive.mock.calls[0]![2]).toBe(pcm);
  expect(session.faults).toEqual([]);
});

it('spots an instrument that advertises sampler support but ignores the loaded silent sample', () => {
  const ignoresZones: DeviceDefinition = {
    ...sampler,
    create: env => ({ ...sampler.create(env), zone:undefined }),
  };
  const result = checkDevice(ignoresZones);
  expect(result.ok).toBe(false);
  expect(result.checks.find(c => c.name === 'a zone of a silent sample is silent')).toMatchObject({
    ok:false, detail:expect.stringContaining('did not play the sample'),
  });
});

it('reports a render exception, substitutes silence for that block and preserves the session timeline', () => {
  const render = vi.fn()
    .mockImplementationOnce(() => { throw Error('voice unavailable'); })
    .mockImplementation((out: Float32Array) => out.fill(0.25));
  const session = new DeviceSession({ ...sampler, create: () => ({ render }) }, { start:300 });
  expect(session.block(4)).toEqual(new Float32Array(8));
  expect(session.faults).toEqual(['voice unavailable']);
  expect(session.frame).toBe(4);
  expect(session.block(2)).toEqual(Float32Array.of(0.25,0.25,0.25,0.25));
  expect(session.replies.at(-1)).toMatchObject({ type:'block', t0:304, frames:2 });
});

it('returns zero decay for a muted instrument and one sample for the factory hit', () => {
  const muted = { ...sampler, create: () => ({ render: vi.fn() }) };
  expect(timeToSilence(muted, { max:0.01 })).toBe(0);
  expect(timeToSilence(sampler, { max:0.01 })).toBe(1 / SR);
});

it('records processor faults per check without losing a successful handshake', () => {
  const result = checkDevice({
    ...duck,
    create: () => ({ render() { throw Error('input detached'); } }),
  });
  expect(result.ok).toBe(false);
  expect(result.checks.slice(0, 2).map(c => c.ok)).toEqual([true, true]);
  expect(result.checks.find(c => c.name === 'one block per render, right shape')).toMatchObject({
    ok:false, detail:'expected exactly one block reply, got fault',
  });
  expect(result.checks.at(-1)).toMatchObject({ ok:false, detail:expect.stringContaining('got fault') });
});


it('runs the same suite across asynchronous sessions and disposes each instance', async () => {
  const close = vi.fn();
  const factory = vi.fn(async () => {
    const { out, send } = harness(sampler);
    return { out, send: async (message: unknown) => send(message), dispose: close };
  });
  const result = await runChecks(sampler, factory);
  expect(result.checks.map(check => check.name)).toEqual(checkDevice(sampler).checks.map(check => check.name));
  expect(result.checks.filter(check => !check.ok)).toEqual([]);
  expect(close).toHaveBeenCalledTimes(factory.mock.calls.length);
});

it('reports rejected work and continues independent scenarios on fresh sessions', async () => {
  const close = vi.fn();
  const factory = vi.fn(async () => {
    const { out } = harness(duck);
    return { out, send: async () => { throw new Error('Processor retired'); }, dispose: close };
  });
  const result = await runChecks(duck, factory);
  expect(result.ok).toBe(false);
  expect(result.checks.filter(check => check.detail === 'Processor retired').length).toBeGreaterThan(1);
  expect(result.checks[0]).toMatchObject({ ok: true });
  expect(close).toHaveBeenCalledTimes(factory.mock.calls.length);
});
