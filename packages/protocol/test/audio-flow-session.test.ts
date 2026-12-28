import { expect, it } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { connect } from '@sandwichfarm/flow/session';
import type { FlowAPI, FlowSession } from '@sandwichfarm/flow/types';
import {
  AUDIO_PROFILE, decodeAudioResult, decodeAudioWork, decodeDeviceSignal, encodeAudioWork, encodeDeviceSignal,
  encodeShellSignal, SampleSender, ShellSignalReceiver, writeAudioResult,
  type Hello, type ReportMessage, type SampleLoad,
} from '../src/index.ts';

const description = {
  profile: AUDIO_PROFILE, type: 'hello', name: 'Sampler', role: 'instrument', protocol: '0.6.0', transport: 'flow',
  params: [], pages: [], encodings: ['f32'], samples: true, reports: true,
} as const satisfies Hello & { profile: string };

const report: ReportMessage = {
  type: 'report', t0: 48000, frames: 2, dropped: 0,
  summary: { inferred: 256, adjusted: 0, infeasible: 0, limited: 0 },
  entries: Array.from({ length: 256 }, () => ({ kind: 'inferred', detail: '弦'.repeat(240), suggestion: '音'.repeat(240) })),
};

function register(flow: FlowAPI) {
  const commands = new ShellSignalReceiver(flow.signal);
  let sample: SampleLoad | undefined;
  flow.define(description, {
    signal(meta, data) {
      const command = commands.receive(meta, data);
      if (command?.type === 'sample.load') sample = command;
      if (command?.type === 'configure') flow.signal({ type: 'ready' });
    },
    process(block) {
      const request = decodeAudioWork(block);
      const zone = request.events[0];
      if (!sample || zone?.kind !== 'zone' || zone.sample !== sample.id) throw new Error('Sample was not committed');
      const start = zone.start * 2;
      const pcm = sample.pcm.slice(start, start + request.frames * 2).map(x => x * zone.gain);
      const { meta, data } = encodeDeviceSignal(report);
      if (!flow.signal(meta, data)) throw new Error('Report was refused');
      const { t0, frames } = request;
      return writeAudioResult(block, { type: 'block', pcm, t0, frames });
    },
  });
}

function play(port: MessagePort, trace: string[]): Promise<Float32Array> {
  const maxBytes = 256 * 1024;
  const frames = maxBytes / 8 + 1;
  const pcm = new Float32Array(frames * 2);
  pcm.set([1, -1, 0.25, -0.5], pcm.length - 4);
  return new Promise((resolve, reject) => {
    let chunks: SampleSender;
    const host: FlowSession = connect(port, {
      generation: 1, timeoutMs: 1500, offer: { profile: AUDIO_PROFILE, rate: 48000, capacity: 2, minor: 0, maxBytes },
      onReady(ready) {
        trace.push(decodeDeviceSignal(ready.description).type);
        chunks = new SampleSender(host.signal, ready.maxBytes);
        host.signal(encodeShellSignal({
          type: 'configure', protocol: '0.6.0', sampleRate: 48000, channels: 2, blockFrames: 2, encoding: 'f32',
        }));
      },
      onSignal(meta, data) {
        if (chunks.accept(meta, data)) {
          trace.push('ack');
          if (chunks.pending) return;
          const zone = { kind: 'zone', t: 48000, note: 60, sample: 'clip', start: frames - 2, frames: 2, semis: 0, gain: 0.5 };
          const work = { type: 'render', t0: 48000, frames: 2, events: [zone], bpm: 120, playing: true };
          host.work(encodeAudioWork(work, description));
          return;
        }
        const value = decodeDeviceSignal(meta, data);
        trace.push(value.type);
        if (value.type === 'ready') chunks.begin({ type: 'sample.load', id: 'clip', frames, pcm });
        if (value.type === 'report') expect(value).toEqual(report);
      },
      onResult(result) {
        trace.push('result');
        resolve(decodeAudioResult(result).pcm);
        host.close('done');
      },
      onClosed(reason) {
        if (reason !== 'done') reject(new Error(reason));
      },
    });
  });
}

it('delivers both sample credits and a full Unicode report before completing real channel work', async () => {
  const { port1, port2 } = new MessageChannel();
  const trace: string[] = [];
  try {
    register(installGuest(port1));
    expect(await play(port2, trace)).toEqual(Float32Array.of(0.5, -0.5, 0.125, -0.25));
    expect(trace).toEqual(['hello', 'ready', 'ack', 'ack', 'report', 'result']);
  } finally {
    port1.close();
    port2.close();
  }
});
