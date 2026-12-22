import { createHash } from 'node:crypto';
import type { setup } from './processor.ts';

type Driver = Pick<Awaited<ReturnType<typeof setup>>, 'send' | 'workerBlock' | 'render' | 'replies'>;
const B = 512;

function route(send: Driver['send'], at: number, level: number, direct?: number[]) {
  const gains = new Float32Array(73 * 2);
  gains.set([level, -level, 0.41, 0.83, 0, 0]);
  gains.set([0.3, 0.59], 64 * 2);
  gains.set([1, 1], 72 * 2);
  send({ t: 'gains', at, gains, master: 0.79887969, direct, preserveRouting: !direct });
}

function edits(send: Driver['send']) {
  const opening = new Array<number>(73).fill(1);
  const summed = [...opening];
  summed[0] = 0;
  route(send, 0, 0.9, opening);
  route(send, 20 * B, 0.73, opening);
  route(send, 7 * B, 0.59, opening);
  route(send, 7 * B, 0.94, summed);
  send({ t: 'expectTracks', mask: [1, 1, 0] });
  send({ t: 'pcmOpen', track: 0, token: 9, t0: 0 });
  send({ t: 'pcmClose', track: 0, token: 9, until: 11 * B });
  send({ t: 'pcmOpen', track: 0, token: 12, t0: 11 * B });
  send({ t: 'click', at: 7 * B - 8, accent: true });
  send({ t: 'click', at: 7 * B, accent: false });
  send({ t: 'listen', id: 8, frame: 2 * B, blocks: 12, track: 0, tailFrames: 29 });
}

/** Two producers, delayed and stale generations, a return and the master ring.
 * Hash sample bytes separately from the ordered clock, meter and capture trace. */
export function replay({ send, workerBlock, render, replies }: Driver) {
  const pcm = createHash('sha256');
  let seed = 0x1851;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 1.6;
  };
  edits(send);
  for (let i = 0; i < 140; i++) {
    const t0 = i * B;
    if (i === 6) route(send, 0, 0.333333);
    if (i === 9) send({ t: 'quiet', until: 10 * B });
    if (i === 15) send({ t: 'listen', id: 10, frame: t0, blocks: 6, track: null });
    if (i === 133) send({ t: 'flush' });
    if (i % 6 === 1) workerBlock(i >= 10 ? 12 : 9, t0 + B, noise());
    if (i % 5 !== 0 && i % 6 !== 2) workerBlock(i >= 11 ? 12 : 9, t0, noise());
    if (i % 8 === 3) workerBlock(9, t0 + B, 0.9);
    for (const track of [72, 1, 64]) {
      if (track === 1 && i % 11 === 7) continue;
      send({ t: 'blk', track, t0, data: Float32Array.from({ length: B * 2 }, noise) });
    }
    for (let offset = 0; offset < B; offset += 128) {
      for (const channel of render(t0 + offset)) pcm.update(channel);
    }
  }
  const events = JSON.stringify(replies.filter(message => message.t !== 'ready'));
  return [pcm.digest('hex'), createHash('sha256').update(events).digest('hex')];
}
