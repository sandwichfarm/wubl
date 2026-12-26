import { expect, it } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { connect } from '@sandwichfarm/flow/session';
import type { FlowSession } from '@sandwichfarm/flow/types';
import {
  AUDIO_PROFILE, decodeAudioReport, decodeNativeAudioResult, decodeNativeAudioWork,
  encodeDeviceSignal, encodeNativeAudioWork, type Hello,
} from '../src/index.ts';

const description = {
  profile: AUDIO_PROFILE, type: 'hello', protocol: '0.6.0', transport: 'flow',
  name: 'Channel', role: 'effect', params: [], pages: [], encodings: ['f32'], sidechain: true, reports: true,
} as const satisfies Hello & { profile: string };
const live = { type: 'render', t0: 512, frames: 512, bpm: 123.0625, playing: true, events: [] };
type Native = ReturnType<typeof encodeNativeAudioWork>;
type Render = ReturnType<typeof decodeNativeAudioWork>;

// Exercise the real session, including ordinal matching, checked handoff,
// transmission of a report with a result and synchronous output detachment.
async function exchange(works: Native[], render: (block: Render, index: number) => void) {
  const { port1, port2 } = new MessageChannel();
  const api = installGuest(port1);
  const borrowed: Float32Array[] = [];
  api.define(description, {
    process(block) {
      const job = decodeNativeAudioWork(block);
      render(job, borrowed.length);
      borrowed.push(job.destination);
      const { meta, data } = encodeDeviceSignal({
        type: 'report', t0: job.t0, frames: job.frames, dropped: 0, entries: [],
        summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 0 },
      });
      if (!api.signal(meta, data)) throw new Error('report staging failed');
    },
  });
  const published: string[] = [];
  const tokens = works.map(work => ({ bypass: work.bypass, secret: Symbol(), pcm: new Float32Array(0) }));
  try {
    const reason = await new Promise<string>(resolve => {
      const host: FlowSession = connect(port2, {
        generation: 4, timeoutMs: 1500,
        offer: { carrier: 'native', profile: AUDIO_PROFILE, rate: 48000, capacity: 4, minor: 0, maxBytes: 65536 },
        onReady(ready) {
          if (ready.carrier !== 'native') throw new Error('native transport not negotiated');
          works.forEach((work, i) => {
            work.context = tokens[i];
            if (host.work(work) !== i + 1) throw new Error('missing ordinal');
          });
        },
        onSignal() { published.push('early signal'); },
        validateResult(result) {
          const token = tokens[result.id - 1]!;
          if (result.context !== token) return false;
          const accepted = decodeNativeAudioResult(result, token.bypass);
          if (accepted.pcm.buffer !== result.data.buffer || accepted.ms === undefined) return false;
          token.pcm = accepted.pcm;
          return result.signals?.length === 1 && decodeAudioReport(result.signals[0]!.meta, result.signals[0]!.data, description, result).type === 'report';
        },
        onResult(result) {
          published.push('report ' + result.id, 'result ' + result.id);
          if (result.id === works.length) host.close('done');
        },
        onClosed: resolve,
      });
    });
    return { reason, published, tokens, borrowed };
  } finally {
    port1.close();
    port2.close();
  }
}

it('keeps main, sidechain and event aliases alive locally while disclosing only independent exact spans', async () => {
  const input = new Float32Array(1024).fill(0.625);
  const alias = new Uint8Array(input.buffer, 5, 3);
  const events = [{ t: 512, kind: 'data', data: { nested: [alias] } }];
  const first = encodeNativeAudioWork({ ...live, input, sidechain: input }, description, true, true);
  const second = encodeNativeAudioWork({ ...live, input, events }, description, true, true);
  const observed: number[] = [];
  const result = await exchange([first, second], (block, i) => {
    const main = block.input!;
    if (i === 0) {
      const side = block.sidechain!;
      observed.push(side[0]!);
      side[0] = 3;
      observed.push(main[0]!);
    } else {
      const data = (block.events[0] as { data: { nested: Uint8Array[] } }).data.nested[0]!;
      observed.push(data.buffer.byteLength, data[0]!);
      data[0] = 255;
    }
    block.destination.set(main);
  });
  expect(result.reason).toBe('done');
  expect(result.published).toEqual(['report 1', 'result 1', 'report 2', 'result 2']);
  expect(observed).toEqual([0.625, 0.625, 3, alias[0]]);
  expect(input.byteLength).toBe(4096);
  expect(result.tokens.map(t => t.pcm[0])).toEqual([0.625, 0.625]);
  expect(result.borrowed.map(b => b.byteLength)).toEqual([0, 0]);
});

it('refuses stale dry samples at the same offset of a later work ordinal and suppresses its report', async () => {
  const hot = new Float32Array(1024);
  hot[1023] = -9;
  const cold = new Float32Array(1024);
  const first = encodeNativeAudioWork({ ...live, input: hot }, description, true, true);
  const second = encodeNativeAudioWork({ ...live, t0: 1024, input: cold }, description, true, true);
  expect(first.meta).toBe(live.bpm);
  expect(second.meta).toBe(live.bpm);
  let held = 0;
  const result = await exchange([first, second], (block, i) => {
    if (!i) held = block.input![1023]!;
    block.destination[1023] = held;
  });
  expect([hot.byteLength, cold.byteLength]).toEqual([0, 0]);
  expect(result.reason).toBe('invalid-result');
  expect(result.published).toEqual(['report 1', 'result 1']);
  expect(result.tokens[0]!.pcm[1023]).toBe(-9);
  expect(result.tokens[1]!.pcm.byteLength).toBe(0);
  expect(result.borrowed.map(b => b.byteLength)).toEqual([0, 0]);
});

it('accepts only a declared, structurally valid report matching the returned interval', () => {
  const result = { start: 5, count: 8 };
  const report = { type: 'report', t0: 5, frames: 8, entries: [] };
  const silent = { ...description, reports: undefined };
  for (const hello of [undefined, silent]) {
    expect(() => decodeAudioReport(report, undefined, hello, result)).toThrow('invalid processor effect');
  }
  for (const value of [null, { type: 'ready' }, { ...report, t0: 9 }, { ...report, frames: 1 }]) {
    expect(() => decodeAudioReport(value, undefined, description, result)).toThrow('invalid processor effect');
  }
  expect(() => decodeAudioReport(report, new Uint8Array(2), description, result)).toThrow('report format');
});

it('delivers tied scalar events in original order on a complete map and preserves negative PCM zero', async () => {
  const input = new Float32Array(1024);
  input[1] = -0;
  const events = [
    { kind: 'param', t: 512, id: 'gain', value: 0.25 },
    { kind: 'param', t: 512, id: 'gain', value: 0.75 },
    { kind: 'off', t: 1023, note: 60 },
    { kind: 'on', t: 1023, note: 60, vel: 0.5 },
  ];
  const work = encodeNativeAudioWork({ ...live, events, input }, description, true, true);
  expect(work.meta).toStrictEqual({ bpm: live.bpm, events, playing: true, hasInput: true });
  const seen: unknown[] = [];
  const result = await exchange([work], block => {
    seen.push(...block.events);
    block.destination.set(block.input!);
  });
  expect(result.reason).toBe('done');
  expect(seen).toEqual(events);
  expect(input.byteLength).toBe(0);
  expect(result.tokens[0]!.pcm[1]).toBe(-0);
  expect(result.published).toEqual(['report 1', 'result 1']);
});
