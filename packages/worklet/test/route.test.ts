import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine/mix';
import { definition as poly } from '../../../devices/poly/src/device.ts';
import { WASM_PARAM_IDS } from '../../../experiments/dsp-wasm/host/kernel.ts';

const BLOCK = 512;
const Q = 128;

class Port {
  onmessage?: (message: { data: unknown }) => void;
  posted: { t: string; starved?: number[] }[] = [];
  postMessage(message: { t: string; starved?: number[] }) { this.posted.push(message); }
  receive(data: unknown) { this.onmessage?.({ data }); }
}

interface Mixer {
  port: Port;
  process(input: Float32Array[][], output: Float32Array[][]): boolean;
}

let Mixer: new () => Mixer;

async function setup() {
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = new Port(); });
  vi.stubGlobal('registerProcessor', (_: string, process: new () => Mixer) => { Mixer = process; });
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('currentFrame', 0);
  await import('../src/mixer.ts');

  const mixer = new Mixer();
  const worker = new Port();
  const send = (command: unknown) => mixer.port.receive(command);
  send({ t: 'gains', gains: new Float32Array(RINGS * 2).fill(1), master: 1 });
  send({ t: 'expectTracks', mask: [1] });
  send({ t: 'mixerPort', port: worker });

  const block = (t0: number) => {
    const stereo = new Float32Array(BLOCK * 2);
    const channels = [new Float32Array(Q), new Float32Array(Q)];
    for (let frame = t0; frame < t0 + BLOCK; frame += Q) {
      vi.stubGlobal('currentFrame', frame);
      mixer.process([], [channels]);
      channels.forEach((channel, i) => stereo.set(channel, (frame - t0) * 2 + Q * i));
    }
    return stereo;
  };

  return {
    send,
    block,
    replies: mixer.port.posted,
    workerBlock(token: number, t0: number, value: number) {
      worker.receive({ t: 'blk', track: 0, token, t0, data: new Float32Array(BLOCK * 2).fill(value) });
    },
    pcm(t0: number, value: number) {
      send({ t: 'blk', track: 0, t0, data: new Float32Array(BLOCK * 2).fill(value) });
    },
    expectBlock(t0: number, value: number) {
      expect(block(t0).every(sample => sample === value)).toBe(true);
    },
    starvation() {
      return mixer.port.posted.findLast(message => message.t === 'meters')?.starved?.[0];
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

it('changes bus summing and expectations at the planned block, preserving a newer fader move', async () => {
  const mixer = await setup();
  const gains = new Float32Array(RINGS * 2).fill(1);
  // One track is audible while queued, then metered only while a bus owns it,
  // then summed directly again. A repeated edit replaces the same cutover.
  mixer.send({ t:'gains', gains, master:1, direct:[1], at:3 * BLOCK });
  mixer.send({ t:'gains', gains, master:1, direct:[1], at:BLOCK });
  mixer.send({ t:'gains', gains, master:1, direct:[0], at:BLOCK });
  mixer.send({ t:'expectTracks', mask:[0], at:2 * BLOCK });
  mixer.send({ t:'expectTracks', mask:[1], at:3 * BLOCK });
  mixer.pcm(0, 0.25);
  mixer.pcm(BLOCK, 0.25);
  mixer.pcm(3 * BLOCK, 0.25);
  mixer.send({ t:'gains', gains, master:0.5, preserveRouting:true });
  mixer.expectBlock(0, 0.125);
  mixer.expectBlock(BLOCK, 0);
  mixer.expectBlock(2 * BLOCK, 0);
  mixer.expectBlock(3 * BLOCK, 0.125);
  expect(mixer.starvation()).toBe(0);
});

it('flush cancels a pending mask and ignores invalid or out-of-window cutovers', async () => {
  const mixer = await setup();
  const hide = { t:'gains', gains:new Float32Array(RINGS * 2), master:0, direct:[0] };
  mixer.send({ ...hide, at:BLOCK });
  mixer.send({ t:'flush' });
  mixer.send({ ...hide, at:1 });
  mixer.send({ ...hide, at:2 ** 16 });
  mixer.pcm(BLOCK, 0.25);
  mixer.expectBlock(BLOCK, 0.25);
});

it('acknowledges only open leases and counts the first missing block before a later write', async () => {
  const mixer = await setup();
  mixer.send({ t:'pcmOpen', track:0, token:0 });
  mixer.send({ t:'pcmOpen', track:0, token:3, t0:BLOCK });
  expect(mixer.replies.filter(event => event.t === 'pcmReady')).toEqual([{ t:'pcmReady', track:0, token:3 }]);
  mixer.workerBlock(3, 2 * BLOCK, 0.125);
  mixer.workerBlock(3, 3 * BLOCK, 0.125);
  mixer.expectBlock(0, 0);
  mixer.expectBlock(BLOCK, 0);
  mixer.expectBlock(2 * BLOCK, 0.125);
  mixer.expectBlock(3 * BLOCK, 0.125);
  expect(mixer.starvation()).toBe(4);
});

it('does not count the first missing block in a quiet window', async () => {
  const mixer = await setup();
  mixer.send({ t:'pcmOpen', track:0, token:3, t0:0 });
  mixer.send({ t:'quiet', until:BLOCK });
  for (let i=1; i<=3; i++) mixer.workerBlock(3, i * BLOCK, 0.125);
  for (let i=0; i<=3; i++) mixer.expectBlock(i * BLOCK, i === 0 ? 0 : 0.125);
  expect(mixer.starvation()).toBe(0);
});

it('preserves queued and reordered worker PCM until each exclusive cutover', async () => {
  const mixer = await setup();
  mixer.send({ t: 'pcmOpen', track: 0, token: 1 });
  mixer.workerBlock(1, 0, 0.125);
  mixer.workerBlock(1, 2 * BLOCK, 0.125);

  mixer.send({ t: 'pcmClose', track: 0, token: 1, until: 2 * BLOCK });
  mixer.send({ t: 'pcmOpen', track: 0, token: 2, t0: 2 * BLOCK });
  mixer.send({ t: 'pcmClose', track: 0, token: 2, until: 3 * BLOCK });
  mixer.send({ t: 'pcmOpen', track: 0, token: 3, t0: 3 * BLOCK });
  mixer.workerBlock(1, 2 * BLOCK, 0.75);
  mixer.workerBlock(2, 3 * BLOCK, 0.75);
  mixer.workerBlock(3, BLOCK, 0.75);
  mixer.workerBlock(3, 3 * BLOCK, 0.625);
  mixer.workerBlock(2, 2 * BLOCK, 0.375);
  mixer.workerBlock(1, BLOCK, 0.25);

  [0.125, 0.25, 0.375, 0.625].forEach((value, i) => mixer.expectBlock(i * BLOCK, value));
  expect(mixer.starvation()).toBe(0);
});

it('hard revocation can cancel a draining generation without clearing ordinary PCM', async () => {
  const mixer = await setup();
  mixer.send({ t: 'pcmOpen', track: 0, token: 1 });
  mixer.workerBlock(1, 0, 0.125);
  mixer.workerBlock(1, BLOCK, 0.25);
  mixer.workerBlock(1, 2 * BLOCK, 0.375);
  mixer.send({ t: 'pcmClose', track: 0, token: 1, until: 3 * BLOCK });
  mixer.send({ t: 'pcmOpen', track: 0, token: 2, t0: 3 * BLOCK });
  mixer.expectBlock(0, 0.125);

  mixer.pcm(2 * BLOCK, 0.5);
  mixer.send({ t: 'pcmClose', track: 0, token: 1 });
  mixer.workerBlock(1, BLOCK, 0.625);
  mixer.workerBlock(2, 3 * BLOCK, 0.75);
  mixer.expectBlock(BLOCK, 0);
  mixer.expectBlock(2 * BLOCK, 0.5);
  mixer.expectBlock(3 * BLOCK, 0.75);
  expect(mixer.starvation()).toBe(4);
});

it('keeps scheduled synchronous audio through the exclusive boundary and plays ordinary fallback there', async () => {
  const mixer = await setup();
  const moduleFor = (kind: string) => new WebAssembly.Module(new Uint8Array(readFileSync(
    new URL(`../../../experiments/dsp-wasm/wasm/${kind}.wasm`, import.meta.url),
  )));
  const modules = { poly: moduleFor('poly'), 'fx-saturate': moduleFor('fx-saturate') };
  const defaults = Object.fromEntries(poly.params.map(param => [param.id, param.default]));
  const stages = [{ kind: 'poly', params: WASM_PARAM_IDS.poly.map(id => defaults[id]) }];
  const open = (token: number) => mixer.send({ t: 'dspOpen', track: 0, token, modules, stages });
  const plan = (token: number, t0: number, note?: number) => mixer.send({
    t: 'dspBlock', track: 0, token, t0, events: [note === undefined ? [] : [{ kind: 'on', note, t: t0, vel: 1 }]],
  });

  open(1);
  plan(1, 0, 60);
  plan(1, BLOCK);
  plan(1, 2 * BLOCK, 65);
  mixer.send({ t: 'dspClose', track: 0, token: 1, until: 2 * BLOCK });
  open(2);
  plan(2, 2 * BLOCK, 70);
  mixer.pcm(2 * BLOCK, 0.375);

  expect(mixer.block(0).some(sample => Math.abs(sample) > 0.01)).toBe(true);
  expect(mixer.block(BLOCK).some(sample => Math.abs(sample) > 0.01)).toBe(true);
  mixer.expectBlock(2 * BLOCK, 0.375);
  expect(mixer.replies.filter(reply => reply.t === 'dspDone')).toEqual([
    expect.objectContaining({ token: 1, t0: 0 }),
    expect.objectContaining({ token: 1, t0: BLOCK }),
    expect.objectContaining({ token: 2, t0: 2 * BLOCK }),
  ]);
});
