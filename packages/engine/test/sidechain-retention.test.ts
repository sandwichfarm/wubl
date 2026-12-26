import { expect, it, vi } from 'vitest';
import { SidechainRouter } from '../src/sidechain.ts';

it('restores the parent snapshot after synchronous nested fan-out and releases both after delivery', () => {
  const router = new SidechainRouter();
  const a = Float32Array.of(0.25);
  const b = Float32Array.of(0.5);
  const left = vi.spyOn(a, 'slice');
  const right = vi.spyOn(b, 'slice');
  const blocks: Float32Array[] = [];
  const hold = (pcm: Float32Array | null) => { blocks.push(router.retain(pcm!)); };
  router.wait(0, 0, pcm => { hold(pcm); router.deliver(1, 0, b); });
  router.wait(0, 0, hold);
  router.wait(1, 0, hold);
  router.wait(1, 0, hold);
  router.deliver(0, 0, a);
  expect(blocks[0]).toBe(blocks[3]);
  expect(blocks[1]).toBe(blocks[2]);
  expect(left).toHaveBeenCalledOnce();
  expect(right).toHaveBeenCalledOnce();
  a.fill(0);
  b.fill(0);
  expect(blocks.map(q => q[0])).toEqual([0.25, 0.5, 0.5, 0.25]);
  expect(router.retain(a)).not.toBe(blocks[0]);
  expect(router.retain(b)).not.toBe(blocks[1]);
  expect(router.pending).toBe(0);
});

it('does not snapshot ordered subscribers', () => {
  const router = new SidechainRouter();
  const input = Float32Array.of(0.75);
  const copy = vi.spyOn(input, 'slice');
  const read = vi.fn();
  router.wait(0, 0, read);
  router.wait(0, 0, read);
  router.deliver(0, 0, input);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls.every(([pcm]) => pcm === input)).toBe(true);
  expect(copy).not.toHaveBeenCalled();
});
