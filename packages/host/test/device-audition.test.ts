import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as protocol from '@wubl/protocol';
import { openDeviceAudition } from '../src/device-audition.ts';
import type { DeviceHandle } from '../src/device-handle.ts';

const settings = { sampleRate: 48000, frames: 1, bpm: 120 };
const hello: protocol.Hello = {
  type: 'hello', protocol: protocol.PROTOCOL_VERSION, name: 'Test', role: 'effect',
  params: [], pages: [], encodings: ['i16b64', 'f32'],
};
const ready = { type: 'ready' };
const block = (t0: number) => ({ type: 'block', frames: 1, t0, pcm: Float32Array.of(0.5, -0.5) });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function fixture() {
  let receive: (message: unknown) => void;
  let closed: (reason: string) => void;
  const send = vi.fn<DeviceHandle['send']>();
  const close = vi.fn();
  const handle: DeviceHandle = {
    instanceId: 'probe', hash: 'private', send, close,
    onMessage(cb) { receive = cb; }, onClosed(cb) { closed = cb; },
  };
  const admission = openDeviceAudition(handle, 8000);
  return { admission, send, close, reply: (message: unknown) => receive(message), closed: (why: string) => closed(why) };
}

async function start(description = hello) {
  const port = fixture();
  port.reply(description);
  const audition = await port.admission;
  if (!audition.ok) throw new Error(audition.reason);
  return { ...port, audition, driver: audition.workbench(settings) };
}

it('shares the absolute hello deadline with mount and ignores unrelated callbacks', async () => {
  await vi.advanceTimersByTimeAsync(7999);
  const port = fixture();
  port.reply(null);
  port.reply('hello');
  port.reply({ type: 'other' });
  await vi.advanceTimersByTimeAsync(1);
  expect(await port.admission).toEqual({ ok: false, reason: 'no handshake in 8 s' });
  expect(port.send).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
});

it('preserves a validated hello if negotiation fails and closes every refused channel', async () => {
  const invalid = fixture();
  invalid.reply({ ...hello, role: 'bad' });
  expect(await invalid.admission).toEqual({ ok: false, reason: 'bad role' });
  expect(invalid.close).toHaveBeenCalledOnce();
  vi.spyOn(protocol, 'negotiateEncoding').mockReturnValueOnce(null);
  const mismatch = fixture();
  mismatch.reply(hello);
  expect(await mismatch.admission).toEqual({ ok: false, reason: 'no common encoding', hello });
  expect(mismatch.close).toHaveBeenCalledOnce();
});

it('prioritizes the device fault over transport loss and wakes all outstanding waits', async () => {
  const before = fixture();
  before.reply({ type: 'fault' });
  before.closed('lost');
  expect(await before.admission).toEqual({ ok: false, reason: 'fault: device fault' });
  const { driver, closed, reply } = await start();
  const batch = Promise.allSettled([driver.render(0, 1, []), driver.render(1, 1, [])]);
  closed('lost');
  expect(await batch).toEqual(Array(2).fill({ status: 'rejected', reason: new Error('closed: lost') }));
  reply({ type: 'fault', message: 'invalid reply' });
  await expect(driver.render(2, 1, [])).rejects.toThrow('fault: invalid reply');
  expect(vi.getTimerCount()).toBe(0);
});

it('reuses the qualification path with one deadline for ready and silent audio', async () => {
  const { audition, send, reply } = await start();
  const result = audition.check({ ...settings, timeoutMs: 1500 });
  await vi.advanceTimersByTimeAsync(1499);
  reply(ready);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toEqual({ ok: false, reason: 'bad test render' });
  expect(send.mock.calls[1]).toEqual([expect.objectContaining({ type: 'render', playing: false }), true]);
});

it('preserves five seconds for reset and ten seconds for each render', async () => {
  const { driver } = await start();
  const reset = expect(driver.reset()).rejects.toThrow('no ready after configure');
  await vi.advanceTimersByTimeAsync(4999);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await reset;
  const result = expect(driver.render(17, 1, [])).rejects.toThrow('frame 17 within 10 s');
  await vi.advanceTimersByTimeAsync(9999);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await result;
});

it('keeps reports separate while discarding racing blocks and cancelling prior waiters', async () => {
  const { driver, send, reply, audition, close } = await start({ ...hello, reports: true });
  const earlier = expect(driver.render(0, 1, [])).rejects.toThrow('interrupted');
  send.mockImplementationOnce(() => {
    reply({ type: 'report', t0: 0, frames: 1, entries: [{ kind: 'adjusted', detail: 'Reduced overlap' }] });
    reply({ type: 'report', t0: 0, frames: 0 });
    reply({ type: 'other' });
    reply(block(0));
    reply(ready);
  });
  await driver.reset();
  await earlier;
  expect(send.mock.calls[1]).toEqual([{
    type: 'configure', protocol: protocol.PROTOCOL_VERSION, sampleRate: 48000, blockFrames: 1, channels: 2, encoding: 'f32',
  }]);
  const first = driver.render(0, 1, []);
  const second = driver.render(1, 1, []);
  reply({ ...block(1), ms: 1.5 });
  expect((await second).ms).toBe(1.5);
  reply({ ...block(0), ms: NaN, pcm: Float32Array.of(1, -1) });
  expect(await first).toEqual({ ms: null, pcm: Float32Array.of(1, -1) });
  expect(driver.reports()).toMatchObject([{ t0: 0, entries: [{ detail: 'Reduced overlap' }] }]);
  expect(driver.reports()).toEqual([]);
  const pending = driver.render(2, 1, []);
  audition.close();
  await expect(pending).rejects.toThrow('interrupted');
  expect(close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('caps buffered reports, permits a new batch after drain and checks the declaration', async () => {
  const { driver, reply } = await start({ ...hello, reports: true });
  const report = { type: 'report', t0: 0, frames: 1, entries: [] };
  for (let i = 0; i < 4096; i++) reply({ type: 'report' });
  reply(report);
  expect(driver.reports()).toEqual([]);
  reply(report);
  expect(driver.reports()).toMatchObject([report]);
  const silent = await start();
  silent.reply(report);
  expect(silent.driver.reports()).toEqual([]);
});

it.each(['f32', 'i16b64'] as const)('protects the reusable %s input and rejects wrong-length replies', async encoding => {
  const { driver, send, reply } = await start({ ...hello, encodings: [encoding] });
  const pcm = Float32Array.of(0.5, -0.5);
  const output = driver.render(0, 1, [], pcm);
  const [message, grant] = send.mock.calls[0]!;
  expect(grant).toBe(encoding === 'f32' ? true : undefined);
  expect(message).toEqual({
    type: 'render', t0: 0, frames: 1, events: [], bpm: 120, playing: true, input: protocol.encodePcm(pcm, encoding),
  });
  if (grant) {
    const { input } = message as { input: Float32Array };
    expect(input.buffer).not.toBe(pcm.buffer);
    structuredClone(message, { transfer: [input.buffer] });
    expect(pcm.byteLength).toBe(8);
  }
  reply({ ...block(0), frames: 2 });
  await expect(output).rejects.toThrow('malformed block at frame 0');
});
