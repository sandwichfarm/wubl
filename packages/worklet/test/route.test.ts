import { afterEach, expect, it, vi } from 'vitest';
import { RINGS } from '@wubl/engine/mix';

const BLOCK = 512;
const Q = 128;

class Port {
  onmessage?: (message: { data: unknown }) => void;
  posted: { t: string; starved?: number[]; missingFrames?: number }[] = [];
  postMessage(message: { t: string; starved?: number[]; missingFrames?: number }) { this.posted.push(message); }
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

it('reports missing captured frames, but not intentional silence or delivered zero PCM', async () => {
  const mixer = await setup();
  mixer.send({ t:'pcmOpen', track:0, token:7, t0:0 });
  mixer.send({ t:'listen', id:41, track:0, frame:0, blocks:2, tailFrames:128 });
  mixer.block(0);
  expect(mixer.replies.findLast(event => event.t === 'listen')?.missingFrames).toBe(BLOCK);
  mixer.block(BLOCK);
  expect(mixer.replies.findLast(event => event.t === 'listen')?.missingFrames).toBe(128);

  const intentional = await setup();
  intentional.send({ t:'pcmOpen', track:0, token:7, t0:0 });
  intentional.send({ t:'quiet', until:BLOCK });
  intentional.send({ t:'listen', id:42, track:null, frame:0, blocks:1 });
  intentional.block(0);
  expect(intentional.replies.findLast(event => event.t === 'listen')?.missingFrames).toBe(0);

  const silent = await setup();
  silent.pcm(0, 0);
  silent.send({ t:'listen', id:43, track:0, frame:0, blocks:1 });
  silent.block(0);
  expect(silent.replies.findLast(event => event.t === 'listen')?.missingFrames).toBe(0);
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
