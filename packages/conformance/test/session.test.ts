import { describe, expect, it } from 'vitest';
import type { OpenGuest } from '../src/guest.ts';
import { openFlow } from '../src/session.ts';

type Post = Parameters<OpenGuest>[1];
type Pull = Extract<Parameters<ReturnType<OpenGuest>>[0], { type: 'flow.pull' }>;

const render = { type: 'render', t0: 8192, frames: 2, bpm: 120, playing: true, events: [] };

function withGuest(onPull: (pull: Pull, post: Post) => void, encoding = 'f32') {
  const session = openFlow((opened, post) => {
    const { flowId } = opened;
    expect(opened).toEqual({ type: 'flow.opened', flowId, format: 'wubl.device', ticksPerSecond: 48000, capacity: 256 });
    post({ type: 'flow.signal', flowId, payload: {
      type: 'hello', protocol: '0.6.0', role: 'effect', name: 'echo', params: [], pages: [], encodings: [encoding],
    } });
    return message => {
      if (message.type === 'flow.pull') onPull(message, post);
      else {
        expect(message.payload).toMatchObject({ type: 'configure', encoding });
        post({ type: 'flow.signal', flowId, payload: { type: 'ready' } });
      }
    };
  }, structuredClone);
  session.deliver({ type: 'configure', encoding: 'f32', blockFrames: render.frames, channels: 2, sampleRate: 48000 });
  return session;
}

function answer({ start, length, flowId, id }: Pull, pcm = new Float32Array(length * 2)) {
  return { type: 'flow.pull.result', flowId, id, payload: { type: 'block', t0: start, frames: length, pcm } } as const;
}

function ownsSamples(value: unknown): value is Float32Array<ArrayBuffer> {
  return value instanceof Float32Array && value.buffer instanceof ArrayBuffer;
}

describe('synchronous FLOW endpoint', () => {
  it('correlates repeated intervals by unique IDs and preserves aliased views and exact bits', () => {
    const ids = new Set<string>();
    const words = new Uint32Array([0, 0x80000000, 0x7fc00123, 0x3f800000, 0x12345678, 0]);
    const input = new Float32Array(words.buffer, 4, 4);
    const session = withGuest((pull, post) => {
      ids.add(pull.id);
      expect(pull).toMatchObject({ start: render.t0, length: render.frames });
      const { payload } = pull;
      if (!payload || typeof payload !== 'object' || !('input' in payload)) throw new Error('missing input');
      const { input: x, sidechain } = payload;
      if (!ownsSamples(x) || !ownsSamples(sidechain)) throw new Error('lost typed input');
      expect(x.buffer).toBe(sidechain.buffer);
      expect(x.buffer).not.toBe(input.buffer);
      expect(x.byteOffset).toBe(4);
      const response = answer(pull, x);
      expect(post(response, [x.buffer])).toBe(true);
      expect(sidechain.byteLength).toBe(0);
    });
    for (let i = 0; i < 2; i++) session.deliver({ ...render, input, sidechain: input.subarray() });
    expect(ids.size).toBe(2);
    expect(words.byteLength).toBe(24);
    for (const block of session.out.slice(2)) {
      if (block.type !== 'block' || !(block.pcm instanceof Float32Array)) throw new Error('lost typed output');
      expect(block.pcm.byteOffset).toBe(4);
      expect(new Uint32Array(block.pcm.buffer)).toEqual(words);
    }
  });

  it('refuses a replay even if it matches the next interval and leaves refused bytes attached', () => {
    let previous: string | undefined;
    const session = withGuest((pull, post) => {
      const block = answer(pull);
      if (previous) {
        expect(post({ ...block, id: previous }, [block.payload.pcm.buffer])).toBe(false);
        expect(block.payload.pcm.length).toBe(4);
      } else {
        previous = pull.id;
        post(block);
      }
    });
    session.deliver(render);
    expect(() => session.deliver(render)).toThrow('unknown or repeated pull result');
    expect(session.out.filter(m => m.type === 'block')).toHaveLength(1);
  });

  it('leaves unrelated memory untouched on invalid transfer and accepts a corrected reply', () => {
    const spare = new ArrayBuffer(16);
    const session = withGuest((pull, post) => {
      const block = answer(pull);
      expect(() => post(block, [spare])).toThrow('transfer not contained');
      expect(() => post(block, [block.payload.pcm.buffer, block.payload.pcm.buffer])).toThrow();
      expect(post(block)).toBe(true);
    });
    session.deliver(render);
    expect(spare.byteLength).toBe(16);
    expect(session.out.at(-1)).toMatchObject({ type: 'block', frames: 2 });
  });

  it.each([
    [-1, 2], [1.5, 2], [0, 0], [0, 1.5], [Number.MAX_SAFE_INTEGER, 2],
  ])('does not send an invalid interval (%s, %s)', (t0, frames) => {
    const session = withGuest(() => { throw new Error('unexpected pull'); });
    expect(() => session.deliver({ ...render, t0, frames })).toThrow('invalid render interval');
  });

  const invalid: [string, (pull: Pull) => Parameters<Post>[0]][] = [
    ['from a different flow', pull => ({ ...answer(pull), flowId: 'other' })],
    ['a block cannot be sent as a signal', pull => ({ ...answer(pull), type: 'flow.signal' })],
    ['block t0/frames', pull => answer({ ...pull, start: pull.start + 1 })],
    ['a pull must return a block', pull => ({ ...answer(pull), payload: { type: 'ready' } })],
    ['expected a device message', pull => ({ ...answer(pull), payload: null })],
    ['pull failed: missing sample', ({ id, flowId }) => ({ type: 'flow.pull.result', flowId, id, error: 'missing sample' })],
  ];
  it.each(invalid)('diagnoses %s', (detail, message) => {
    const session = withGuest((pull, post) => post(message(pull)));
    expect(() => session.deliver(render)).toThrow(detail);
    expect(session.out).toHaveLength(2);
  });

  it('rejects misencoded historical output instead of interpreting it as Float32', () => {
    const session = withGuest((pull, post) => post(answer(pull)), 'i16b64');
    expect(() => session.deliver(render)).toThrow('expected an i16b64 stereo block');
  });

  it('refuses to configure a fresh instance that lost encoding support', () => {
    expect(() => withGuest(() => undefined, 'unsupported')).toThrow('supported encoding');
  });

  it('refuses a block sent after the guest abandoned the flow', () => {
    const session = withGuest((pull, post) => {
      post({ type: 'flow.close', flowId: pull.flowId });
      expect(post(answer(pull))).toBe(false);
    });
    expect(() => session.deliver(render)).toThrow('message after flow close');
    expect(session.out.some(message => message.type === 'block')).toBe(false);
  });

  it('preserves both signed endpoints of the historical encoding on input and sidechain', () => {
    const input = Float32Array.of(-1, 0, 0.5, 1);
    const pcm = btoa(String.fromCharCode(...new Uint8Array(Int16Array.of(-32768, 0, 16384, 32767).buffer)));
    const session = withGuest((pull, post) => {
      expect(pull.payload).toMatchObject({ input: pcm, sidechain: pcm });
      const { id, flowId, start, length } = pull;
      post({ type: 'flow.pull.result', id, flowId, payload: { type: 'block', t0: start, frames: length, pcm } });
    }, 'i16b64');
    session.deliver({ ...render, input, sidechain: input });
    expect(session.out.at(-1)).toMatchObject({ pcm: Float32Array.of(-32768 / 32767, 0, 16384 / 32767, 1) });
  });

  it('transfers state on a signal, keeping its shared backing store and retiring on close', () => {
    const raw = new ArrayBuffer(16);
    const session = openFlow(({ flowId }, post) => message => {
      expect(message).toMatchObject({ type: 'flow.signal', payload: { type: 'state.get', id: 'save' } });
      const state = { raw, samples: new Float32Array(raw, 4, 2) };
      post({ type: 'flow.signal', flowId, payload: { type: 'state', id: 'save', state } }, [raw]);
      post({ type: 'flow.close', flowId });
    }, structuredClone);
    session.deliver({ type: 'state.get', id: 'save' });
    const reply = session.out[0];
    if (reply?.type !== 'state') throw new Error('missing state');
    const state = reply.state as { raw: ArrayBuffer; samples: Float32Array };
    expect(state.raw).toBe(state.samples.buffer);
    expect(raw.byteLength).toBe(0);
    expect(() => session.deliver(render)).toThrow('device closed the flow');
  });
});
