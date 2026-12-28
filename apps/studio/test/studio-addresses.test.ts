import { createHash } from 'node:crypto';
import { finalizeEvent, generateSecretKey, nip19 } from 'nostr-tools';
import { expect, it, vi } from 'vitest';
import { BLOCK } from '../src/audio/backend.ts';
import { FROM_COPY_NOTE } from '../src/audio/studio.ts';
import * as modules from '../src/modules.ts';
import * as relays from '../src/nostr/address-relays.ts';
import { attach, channel, instrument, playable, rig } from './simulated-studio.ts';

const html = '<!doctype html><html><head><title>Keys</title></head><body></body></html>';
const raw = new TextEncoder().encode(html);
const hash = createHash('sha256').update(raw).digest('hex');
const source = { address: 'sha256:' + hash, title: 'Keys', hash, html };

/** An ephemeral named publication. Only the socket and the persisted bytes are simulated. */
function offlinePublication() {
  const title = source.title;
  const event = finalizeEvent({
    kind: 35129, created_at: 1765000000, content: 'Keys',
    tags: [['d', 'keys'], ['title', title], ['x', hash], ['server', 'https://blobs.invalid']],
  }, generateSecretKey());
  const address = nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier: 'keys' });
  const copy = { title, event: structuredClone({ ...event }), blobs: new Map([[hash, raw]]) };
  const read = vi.spyOn(modules, 'loadAddressCopy').mockResolvedValue(copy);
  vi.spyOn(relays, 'addressRelays').mockReturnValue(['wss://offline.invalid']);
  const relay = vi.fn(function () { throw new Error('offline'); });
  const fetch = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('WebSocket', relay);
  vi.stubGlobal('fetch', fetch);
  return { address, relay, fetch, copy, read };
}

it('mounts a verified song copy twice with one lookup and one warning across normalized addresses', async () => {
  const { address, relay, fetch, copy, read } = offlinePublication();
  const a = { id: 'a', kind: address, params: {} };
  const b = { id: 'b', kind: 'nostr:' + address, params: {} };
  const song = playable(a);
  const { studio } = rig({ ...song, tracks: song.tracks.with(1, { ...song.tracks[1]!, instrument: b }) });
  studio.onFromCopy = vi.fn();
  await attach(studio, a);
  await attach(studio, b);
  expect(studio.deviceInfo(a.id)?.note).toBe(FROM_COPY_NOTE);
  expect(studio.deviceInfo(b.id)?.note).toBe(FROM_COPY_NOTE);
  expect(studio.onFromCopy).toHaveBeenCalledExactlyOnceWith(source.title);
  const kept = await studio.addressCopy(b.kind);
  expect(kept).toEqual(copy);
  expect(kept!.event).not.toBe(copy.event);
  expect(read).toHaveBeenCalledExactlyOnceWith(address);
  expect(relay).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it('refuses missing or damaged offline copies, then retries once the saved bytes are repaired', async () => {
  const { address, read, copy, fetch } = offlinePublication();
  const { studio } = rig();
  const mount = vi.spyOn(studio.host, 'mount');
  read.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...copy, blobs: new Map([[hash, raw.slice(1)]]) });
  await expect(studio.probe(address)).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/relay/) });
  await expect(studio.probe(address)).resolves.toMatchObject({
    ok: false, reason: expect.stringMatching(/relay.*copy.*refused/),
  });
  await expect(studio.resolveAddress(address)).resolves.toMatchObject({ hash, html, fromCopy: true });
  expect(mount).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('verifies a copy before bundling it into another song without consulting a relay', async () => {
  const { address, read, copy, relay, fetch } = offlinePublication();
  const { studio } = rig();
  read.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...copy, event: { ...copy.event, content: 'changed' } });
  await expect(studio.addressCopy(address)).resolves.toBeNull();
  await expect(studio.addressCopy(address)).resolves.toBeNull();
  await expect(studio.addressCopy(address)).resolves.toEqual(copy);
  expect(relay).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('probes a note only after silence, measures its peak and keeps the quarantine out of the mix', async () => {
  const { studio, bridge } = rig();
  const test = channel('probe', hash);
  vi.spyOn(studio.host, 'mount').mockResolvedValue(test.handle);
  const listen = test.handle.onMessage;
  test.handle.onMessage = cb => { listen(cb); test.reply(instrument); };
  const notes: number[] = [];
  test.respond(({ t0, events, frames }) => {
    for (const e of events) if (e.kind === 'on' && e.note === 60) notes.push(e.t);
    return new Float32Array(frames * 2).fill(t0 === BLOCK && notes.length ? 0.125 : 0);
  });
  const check = studio.probeSource(source, { exercise: true });
  await vi.advanceTimersByTimeAsync(60);
  await expect(check).resolves.toMatchObject({ ok: true, hash, peak: 0.125 });
  expect(notes).toEqual([BLOCK]);
  expect(test.close).toHaveBeenCalledOnce();
  expect(studio.devices.size).toBe(0);
  expect(bridge.send).not.toHaveBeenCalled();
});

it('cleans up a failed quarantine mount without changing the live module list', async () => {
  const { studio, findFrame } = rig();
  const frame = { style: { cssText: '' }, remove: vi.fn() };
  findFrame.mockReturnValue(frame);
  vi.spyOn(studio.host, 'mount').mockRejectedValueOnce(new Error('frame refused'));
  await expect(studio.probeSource(source)).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/handshake/) });
  expect(frame.remove).toHaveBeenCalledOnce();
  expect(studio.helloOfKind(source.address)).toBeUndefined();
  expect(studio.devices.size).toBe(0);
});

it.each([true, false])('validates and drains workbench reports once (capability declared: %s)', async declared => {
  const { studio, bridge } = rig();
  const port = channel('workbench', hash);
  vi.spyOn(studio.host, 'mount').mockResolvedValue(port.handle);
  const listen = port.handle.onMessage;
  port.handle.onMessage = cb => { listen(cb); port.reply(declared ? { ...instrument, reports: true } : instrument); };
  const entry = { kind: 'adjusted', detail: 'Reduced overlap' };
  port.respond(({ t0, frames }) => {
    port.reply({ type: 'report', t0, frames: 0, entries: [entry] });
    port.reply({ type: 'report', t0, frames, entries: [entry, { kind: 'invalid' }] });
    return new Float32Array(frames * 2);
  });
  const driver = await studio.benchDriver(source);
  try {
    await driver.reset();
    await driver.render(0, BLOCK, []);
    expect(driver.reports!()).toMatchObject(declared ? [{ t0: 0, frames: BLOCK, entries: [entry], dropped: 1 }] : []);
    expect(driver.reports!()).toEqual([]);
    expect(bridge.send.mock.calls.some(([m]) => m.t === 'blk')).toBe(false);
  } finally { driver.close(); }
  expect(port.close).toHaveBeenCalledOnce();
});

async function startWorkbench(hello = instrument) {
  const { studio } = rig();
  const port = channel('workbench', hash);
  vi.spyOn(studio.host, 'mount').mockResolvedValue(port.handle);
  const listen = port.handle.onMessage;
  port.handle.onMessage = cb => { listen(cb); port.reply(hello); };
  port.respond(() => undefined);
  const driver = await studio.benchDriver(source);
  await driver.reset();
  const answer = (sample: number) => port.reply({
    type: 'block', t0: 0, frames: 1, pcm: Float32Array.of(sample, -sample),
  });
  return { driver, port, answer };
}

it.each(['f32', 'i16b64'] as const)('protects the reusable workbench stimulus with a single %s conversion or snapshot', async enc => {
  const { driver, port, answer } = await startWorkbench({ ...instrument, role: 'effect', encodings: [enc] });
  try {
    const input = Float32Array.of(0.25, -0.25);
    const copy = vi.spyOn(input, 'slice');
    const output = driver.render(0, 1, [], input);
    const [message, grant] = port.send.mock.lastCall!;
    const stimulus = (message as { input: unknown }).input;
    if (enc === 'f32') {
      expect(grant).toBe(true);
      expect(copy).toHaveBeenCalledOnce();
      if (!(stimulus instanceof Float32Array)) throw Error('missing stimulus');
      structuredClone(stimulus, { transfer: [stimulus.buffer] });
      expect(stimulus.byteLength).toBe(0);
    } else {
      expect(grant).toBeUndefined();
      expect(copy).not.toHaveBeenCalled();
      expect(typeof stimulus).toBe('string');
    }
    expect([...input]).toEqual([0.25, -0.25]);
    answer(0.25);
    await output;
  } finally { driver.close(); }
});

it('discards a timed-out block already on its way from the worker during reset', async () => {
  const { driver, port, answer } = await startWorkbench();
  try {
    const timeout = expect(driver.render(0, 1, [])).rejects.toThrow('within 10 s');
    await vi.advanceTimersByTimeAsync(10_000);
    await timeout;
    port.send.mockImplementationOnce(() => {
      answer(-1);
      port.reply({ type: 'ready' });
    });
    await driver.reset();
    const next = driver.render(0, 1, []);
    answer(1);
    expect((await next).pcm).toEqual(Float32Array.of(1, -1));
  } finally { driver.close(); }
});

it('prevents a waiter from a failed batch taking the next run’s reply at the same clock', async () => {
  const { driver, port, answer } = await startWorkbench();
  try {
    const earlier = driver.render(0, 1, []);
    const failed = Promise.all([earlier, driver.render(1, 1, [])]);
    port.reply({ type: 'block', t0: 1, frames: 1, pcm: new Float32Array(1) });
    await expect(failed).rejects.toThrow('malformed block');
    await driver.reset();
    const next = driver.render(0, 1, []);
    answer(1);
    await expect(earlier).rejects.toThrow('interrupted');
    expect((await next).pcm).toEqual(Float32Array.of(1, -1));
  } finally { driver.close(); }
});

it('matches a live batch out of order and retires its outstanding waits on close', async () => {
  const { driver, port, answer } = await startWorkbench();
  const before = vi.getTimerCount();
  const first = driver.render(0, 1, []);
  const second = driver.render(1, 1, []);
  port.reply({ type: 'block', t0: 1, frames: 1, pcm: Float32Array.of(0, 1) });
  expect((await second).pcm).toEqual(Float32Array.of(0, 1));
  answer(1);
  expect((await first).pcm).toEqual(Float32Array.of(1, -1));
  expect(vi.getTimerCount()).toBe(before);
  const last = driver.render(2, 1, []);
  driver.close();
  await expect(last).rejects.toThrow('interrupted');
  expect(vi.getTimerCount()).toBe(before);
  expect(port.close).toHaveBeenCalledOnce();
});
