import { expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { BLOCK } from '../src/audio/backend.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { channel, instrument, rig } from './simulated-studio.ts';

async function loading(count: number, kind = 'fx-delay') {
  const project = emptyProject();
  const tracks = Array.from({ length: count }, (_, i) => ({
    ...project.tracks[0]!, id: 'track-' + i,
    instrument: { id: 'voice-' + i, kind: 'poly', pin: builtinPin('poly', 'iframe'), params: {} },
    effects: [{ id: 'insert-' + i, kind, pin: builtinPin(kind, 'iframe'), params: {} }],
  }));
  const { studio, bridge } = rig({ ...project, tracks });
  await studio.start();
  bridge.send.mockClear();
  const ports = new Map<string, ReturnType<typeof channel>>();
  const selected: string[] = [];
  vi.spyOn(studio.host, 'mount').mockImplementation(async (id, _source, options) => {
    if (options.placement === 'worker') selected.push(id);
    const port = channel(id);
    ports.set(id, port);
    return port.handle;
  });
  const pending = studio.syncDevices();
  await vi.advanceTimersByTimeAsync(0);
  expect(ports.size).toBe(count * 2);
  function activate(i: number) {
    const voice = ports.get('voice-' + i)!;
    const effect = ports.get('insert-' + i)!;
    voice.respond(() => new Float32Array(BLOCK * 2).fill(0.125));
    effect.respond(request => request.input instanceof Float32Array ? request.input : undefined);
    voice.reply(instrument);
    effect.reply({ ...instrument, role: 'effect', latency: i });
  }
  const masks = () => bridge.send.mock.calls.flatMap(([m]) => m.t === 'expectTracks' ? [m.mask.slice(0, count)] : []);
  return { studio, activate, pending, masks, bridge, ports, selected };
}

it.each([
  [31, 'fx-saturate', []],
  [32, 'fx-saturate', [0, 8, 16, 24]],
  [48, 'fx-saturate', [0, 12, 24, 36]],
  [48, 'fx-delay', []],
] as const)('uses the exact production pin and default policy for %i %s inserts', async (count, kind, positions) => {
  const { selected, pending } = await loading(count, kind);
  expect(selected).toEqual(positions.map(i => 'insert-' + i));
  await vi.advanceTimersByTimeAsync(600);
  await pending;
});

it('keeps a refused worker stopped until a fresh admission, then retries the same reviewed placement', async () => {
  const { studio, activate, pending } = await loading(32, 'fx-saturate');
  for (let i = 0; i < 32; i++) activate(i);
  await vi.advanceTimersByTimeAsync(600);
  await pending;
  const id = 'insert-0';
  const reason = 'Processor admission budget exceeded';
  // A cancelled supervisor still occupies a FLOW slot until its pending digest settles.
  const mount = vi.mocked(studio.host.mount).mockClear().mockRejectedValueOnce(new Error(reason));
  const refused = studio.reload(id);
  await vi.advanceTimersByTimeAsync(600);
  await refused;
  expect(mount).toHaveBeenCalledOnce();
  expect(studio.devices.has(id)).toBe(false);
  expect(studio.deviceInfo(id)).toMatchObject({ status: 'stopped', error: reason });
  const retry = studio.reload(id);
  await vi.advanceTimersByTimeAsync(0);
  activate(0);
  await vi.advanceTimersByTimeAsync(600);
  await retry;
  expect(mount.mock.calls.map(([key, , opts]) => [key, opts.placement])).toEqual([[id, 'worker'], [id, 'worker']]);
  expect(studio.deviceInfo(id)?.status).toBe('streaming');
});

it('admits 64 modules between clocks without repeating graph rebuilds and publishes the mask before the first block', async () => {
  const { studio, activate, pending, masks, bridge } = await loading(32);
  const rebuilt = vi.spyOn(studio, 'pushGains');
  for (let i = 31; i >= 0; i--) activate(i);
  expect(studio.devices.size).toBe(64);
  expect([...studio.devices.values()].every(s => s.ready && s.info.status === 'streaming')).toBe(true);
  expect(studio.mixLatency).toBe(31);
  expect(rebuilt).not.toHaveBeenCalled();
  studio['pump'](0, BLOCK);
  expect(rebuilt).toHaveBeenCalledOnce();
  expect(masks()).toEqual([Array(32).fill(1)]);
  const sent = bridge.send.mock.calls.map(([m]) => m.t);
  expect(sent.indexOf('expectTracks')).toBeLessThan(sent.indexOf('blk'));
  expect(sent.filter(t => t === 'blk')).toHaveLength(32);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  expect(studio.routingDiagnostics.lostBlocks).toBe(0);
  expect(studio.mixLatency).toBe(31);
  await vi.advanceTimersByTimeAsync(600);
  await pending;
});

it('publishes partial readiness on each clock and flushes the remaining changes at settlement', async () => {
  const { studio, activate, pending, masks } = await loading(3);
  activate(0);
  studio['pump'](0, BLOCK);
  activate(1);
  studio['pump'](BLOCK, 2 * BLOCK);
  activate(2);
  expect(masks()).toEqual([[1, 0, 0], [1, 1, 0]]);
  await vi.advanceTimersByTimeAsync(600);
  await pending;
  expect(masks().at(-1)).toEqual([1, 1, 1]);
  expect(studio.mixLatency).toBe(2);
});

it.each(['reply', 'edit'])('paces 64 modules across Play with 18 pending audition inserts until the final %s', async mode => {
  const { studio, activate, pending, ports } = await loading(32, 'fx-saturate');
  for (let i = 0; i < 32; i++) activate(i);
  await vi.advanceTimersByTimeAsync(600);
  await pending;
  const audition = 4 * BLOCK;
  const first = 5 * BLOCK;
  const held = Array.from({ length: 18 }, (_, i) => ports.get('insert-' + i)!);
  for (const effect of held) effect.respond(m => m.t0 < audition ? new Float32Array(2 * BLOCK) : undefined);
  studio['pump'](0, first);
  expect(studio['jobs'].size).toBe(18);
  expect(studio['governor'].inFlightSince(0)).toBe(1);
  studio.scheduler.play();
  studio['startup'].clock(BLOCK, 8 * BLOCK);
  expect(studio.scheduler.frontier).toBe(first + BLOCK);
  expect(studio['jobs'].size).toBe(36);
  const finish = (i: number, t0: number) => held[i]!.reply({ type: 'block', t0, frames: BLOCK, pcm: new Float32Array(BLOCK * 2) });
  for (let i = 0; i < 17; i++) finish(i, audition);
  await Promise.resolve();
  expect(studio.scheduler.frontier).toBe(first + BLOCK);
  if (mode === 'reply') finish(17, audition);
  else {
    const song = studio.project;
    studio.setProject({ ...song, tracks: song.tracks.with(17, { ...song.tracks[17]!, effects: [] }) });
    await studio.syncDevices();
    expect(studio.routingDiagnostics.cancelledChains).toBe(2);
  }
  await Promise.resolve();
  expect(studio.scheduler.frontier).toBe(first + 2 * BLOCK);
  for (let t0 = first; t0 < 8 * BLOCK; t0 += BLOCK) {
    for (let i = 0; i < held.length; i++) finish(i, t0);
    await Promise.resolve();
  }
  expect(studio.scheduler.frontier).toBe(8 * BLOCK);
  expect(studio['governor'].inFlightSince(0)).toBe(0);
  expect(studio['jobs'].size).toBe(0);
  expect(studio.routingDiagnostics.lostBlocks).toBe(0);
});
