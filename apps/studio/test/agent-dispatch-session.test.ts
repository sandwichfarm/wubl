import { expect, it, vi } from 'vitest';
import { emptyClip, returnsOf, TICKS_PER_BAR } from '@wubl/engine';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import { codeOpener } from './bench-driver.ts';
import { EXAMPLE_MODULE } from '../src/agent/prompt.ts';
import { withMusicalMemory } from '../src/agent/musical-memory.ts';
import { modelContext, setWebMcp, webMcpOn } from '../src/agent/webmcp.ts';
import { musicalMemoryAction } from '../src/chat-actions/musical-memory.ts';

it('keeps the prompt usable with blocked storage and ignores a stale save after dismissal', async () => {
  const s = editingSong();
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', {
    getItem: () => { throw new DOMException('Storage blocked', 'SecurityError'); },
    setItem,
  });
  expect(withMusicalMemory('System')).toBe('System');
  const suggestion = await dispatch(s, 'suggest_musical_memory', { note: 'Keep the cymbals soft.' });
  const ref = suggestion.actions![0]!;
  await musicalMemoryAction.press(s, ref, 'dismiss');
  expect(musicalMemoryAction.view(s, ref)).toMatchObject({ state: 'settled', outcome: 'Dismissed', buttons: [] });
  await musicalMemoryAction.press(s, ref, 'save');
  expect(setItem).not.toHaveBeenCalled();
});

it('revokes previous WebMCP registrations on restart and withdraws active tools on shutdown', async () => {
  const s = editingSong();
  type RegisterTool = NonNullable<ReturnType<typeof modelContext>>['registerTool'];
  const registerTool = vi.fn<RegisterTool>();
  vi.stubGlobal('document', { modelContext: { registerTool } });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  expect(webMcpOn()).toBe(false);
  try {
    await setWebMcp(s, true);
    expect(webMcpOn()).toBe(true);
    const previous = registerTool.mock.calls[0]![1]!.signal!;
    expect(previous.aborted).toBe(false);
    registerTool.mockClear();
    await setWebMcp(s, true);
    expect(previous.aborted).toBe(true);
    expect(webMcpOn()).toBe(true);
    expect(registerTool.mock.calls[0]![1]!.signal?.aborted).toBe(false);
  } finally {
    await setWebMcp(s, false);
  }
  expect(webMcpOn()).toBe(false);
  expect(registerTool.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true);
});

it('reports pending effects in return and master chains using the saved title until the handshake', async () => {
  const s = editingSong();
  const address = '33570:' + 'b'.repeat(64) + ':echo';
  s.loaded = [{ address, title: 'Echo', role: 'effect' }];
  Object.assign(s.studio, { helloOfKind: () => undefined });
  const echo = { id: 'echo', kind: address, params: {}, mix: .75 };
  const limiter = { id: 'limiter', kind: 'fx-limit', params: {}, bypass: true };
  s.edit(p => ({
    ...p, masterEffects: [limiter], returns: returnsOf(p).map((b, i) => i ? b : { ...b, effects: [echo] }),
  }), { label: 'Load mix' });
  const session = await dispatch(s, 'get_session', {});
  expect(session.result).toMatchObject({
    returns: expect.arrayContaining([expect.objectContaining({
      track: 'A', effects: [expect.objectContaining({ chain: 1, title: 'Echo', module: address, mix: .75, status: 'loading' })],
    })]),
    master: { effects: [{ chain: 1, module: 'fx-limit', bypassed: true, status: 'loading' }] },
  });
});

it('edits an independent region by ID after a different clip was selected, preserving placement and meter', async () => {
  const s = editingSong();
  const groove = emptyClip('Drums');
  s.setClip(0, 0, groove);
  const meter = { beats: 3, unit: 4 };
  const write = (args: object) => dispatch(s, 'write_clip', { track: 2, bars: 1, ...args });
  await write({ at_bar: 3, meter, notes: [{ start: 0, length: 1, pitch: 60 }] });
  const original = s.selectedRegion!;
  const region = original.id;
  s.select({ track: 0, scene: 0 });
  expect(s.selectedRegion).toBeNull();
  const edited = await write({ region, notes: [{ start: 2.5, length: 1, pitch: 67 }] });
  expect(edited.result).toMatchObject({ region, track: 2, meter, notes: 1 });
  expect(s.selectedRegion).toMatchObject({ id: region, startTick: 2 * TICKS_PER_BAR, clip: { id: original.clip!.id } });
  const read = await dispatch(s, 'read_clip', { track: 2, region });
  expect(read.result).toMatchObject({ meter, notes: [{ start: 2.5, length: .5, pitch: 67 }] });
  expect(s.project.tracks[0]!.slots[0]).toBe(groove);
  s.undo();
  expect(s.arrangement.lanes[1]).toEqual([original]);
});

it('reports an invalid transport action without starting or changing the song', async () => {
  const s = editingSong();
  const before = s.project;
  expect(await runTool(s, 'transport', { action: 'pause' })).toMatchObject({
    ok: false, error: expect.stringMatching(/action must be .*play.*stop/),
  });
  expect(s.playing).toBe(false);
  expect(s.project).toBe(before);
  expect(s.history).toEqual([]);
});

it('distinguishes a refused module from an unexpected host failure and allows a clean retry', async () => {
  const s = editingSong();
  const before = s.project;
  const address = '33570:' + 'a'.repeat(64) + ':softsaw';
  const failure = new Error('module host closed');
  const driver = await codeOpener(EXAMPLE_MODULE)();
  const probe = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'no handshake' })
    .mockRejectedValueOnce(failure).mockResolvedValueOnce({ ok: true, hello: driver.hello, title: 'Softsaw' });
  Object.assign(s.studio, { probe });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const load = () => runTool(s, 'load_module', { track: 2, address: ' nostr:' + address + ' ' });
  expect(await load()).toMatchObject({ ok: true, result: { ok: false, reason: expect.stringMatching(/no handshake/i) } });
  expect(warn).not.toHaveBeenCalled();
  expect(await load()).toEqual({ ok: false, error: 'load_module failed: module host closed' });
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('agent tool failed'), 'load_module', failure);
  expect(s.project).toBe(before);
  expect(s.history).toEqual([]);
  expect(await load()).toMatchObject({ ok: true, result: { ok: true, message: expect.stringContaining(driver.hello.name) } });
  expect(probe).toHaveBeenLastCalledWith(address);
  expect(s.project.tracks[1]!.instrument?.kind).toBe(address);
  expect(s.project.tracks[0]!.instrument).toBeNull();
  expect(s.loaded).toMatchObject([{ address, title: driver.hello.name, role: 'instrument' }]);
  s.undo();
  expect(s.project).toBe(before);
  driver.close();
});
