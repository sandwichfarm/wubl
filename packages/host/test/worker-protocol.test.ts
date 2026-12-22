import { expect, it } from 'vitest';
import { readWorkerMessage } from '../src/worker-protocol.ts';

it.each([
  null, 'pong', { t:'watch', id:42 },
  { t:'pong', id:'42' }, { t:'pong', id:Number.MAX_SAFE_INTEGER + 1 },
  { t:'sink', sink:1.5 }, { t:'sinkError', sink:NaN, reason:'stale' },
  { t:'slow', id:42, stage:0.5 }, { t:'stalled', id:'42', stage:0 },
  { t:'done', id:42, ms:[null, Infinity] },
  { t:'done', id:42, ms:[1], stage:'1' },
  { t:'done', id:42, ms:[1], pcm:new Uint8Array(4) },
])('rejects invalid sink replies before they can release jobs or reset the heartbeat (%#)', message => {
  expect(readWorkerMessage(message)).toBeNull();
});

it('preserves Float32Array identity and nullable stage timing without forwarding unrelated fields', () => {
  const pcm = Float32Array.of(0.25, -0.5);
  const reply = readWorkerMessage({ t:'done', id:42, ms:[1.25, null], pcm, extra:'ignored' });
  expect(reply).toEqual({ t:'done', id:42, ms:[1.25, null], pcm });
  expect(reply?.t === 'done' && reply.pcm).toBe(pcm);
});
