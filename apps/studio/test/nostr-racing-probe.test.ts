import { describe, expect, it } from 'vitest';
import { racingProbe } from '../src/nostr/signin.ts';

const LIST = ['wss://slow', 'wss://fast', 'wss://dead'];
/** A fake probe: each relay opens after its delay, or fails. */
function fake(delays: Record<string, number | 'fail'>) {
  const asked: string[] = [];
  const probe = (url: string, timeoutMs: number) => {
    asked.push(url);
    const d = delays[url]!;
    return new Promise<number>((res, rej) => setTimeout(() => (d === 'fail' || d > timeoutMs ? rej(new Error('x')) : res(d)), d === 'fail' ? 5 : Math.min(d, timeoutMs)));
  };
  return { asked, probe };
}

describe('racingProbe', () => {
  it('fails a slow relay as soon as a faster one of the list opens, and the next answer is ready', async () => {
    const { asked, probe } = fake({ 'wss://slow': 3000, 'wss://fast': 20, 'wss://dead': 'fail' });
    const race = racingProbe(() => LIST, probe);
    const t0 = Date.now();
    await expect(race('wss://slow', 4000, new AbortController().signal)).rejects.toThrow();
    expect(await race('wss://fast', 4000, new AbortController().signal)).toBe(20);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(asked.sort()).toEqual([...LIST].sort()); // each relay probed once, all at the same time
  });

  it('answers for the first relay when it is the fastest', async () => {
    const { probe } = fake({ 'wss://slow': 10, 'wss://fast': 50, 'wss://dead': 'fail' });
    expect(await racingProbe(() => LIST, probe)('wss://slow', 4000, new AbortController().signal)).toBe(10);
  });

  it('fails every relay when none opens', async () => {
    const { probe } = fake({ 'wss://slow': 'fail', 'wss://fast': 'fail', 'wss://dead': 'fail' });
    const race = racingProbe(() => LIST, probe);
    for (const r of LIST) await expect(race(r, 4000, new AbortController().signal)).rejects.toThrow();
  });

  it('probes a relay outside the known list on its own', async () => {
    const { asked, probe } = fake({ 'wss://other': 15 });
    expect(await racingProbe(() => LIST, probe)('wss://other', 4000, new AbortController().signal)).toBe(15);
    expect(asked).toEqual(['wss://other']);
  });

  it('stops waiting when sigport aborts', async () => {
    const { probe } = fake({ 'wss://slow': 3000, 'wss://fast': 3000, 'wss://dead': 3000 });
    const c = new AbortController();
    const p = racingProbe(() => LIST, probe)('wss://slow', 4000, c.signal);
    c.abort();
    await expect(p).rejects.toThrow('aborted');
  });
});
