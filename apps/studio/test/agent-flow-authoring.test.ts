import { beforeEach, expect, it, vi } from 'vitest';
import type { DevicePin, DeviceRef } from '@wubl/engine';
import type { Hello } from '@wubl/protocol';
import { sha256Hex } from '@wubl/host';
import { parseStrictDocument } from '@sandwichfarm/flow/strict';
import { FLOW_INSTRUMENT } from '../src/agent/flow-instrument.ts';
import { EXAMPLE_MODULE, MODULE_GUIDE } from '../src/agent/prompt.ts';
import { authorModule, draftSource, editableSource, instancePin } from '../src/agent/module-authoring.ts';
import { pinOf, type ModuleSource } from '../src/audio/module-source.ts';
import * as render from '../src/audio/render-worker.ts';
import { auditionModule } from '../src/bench/audition.ts';
import { SR, type Driver } from '../src/bench/driver.ts';
import { moduleSource } from '../src/module-source.ts';
import { lineage, loadLocalModule, moduleHtml, saveLocalModule } from '../src/modules.ts';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import { codeOpener } from './bench-driver.ts';

const signed = '33570:' + 'b'.repeat(64) + ':lead';
const html = FLOW_INSTRUMENT.replaceAll('\n', '\r\n').replace('SINE', 'Lead 🎹');
const selection = { track: 1, chain: 0 };
const greeting: Hello = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'SINE', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }], encodings: ['f32'],
};

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(console, 'warn').mockImplementation((label, ...causes) => {
    if (label !== '[wubl] could not keep module bytes') throw causes.at(-1);
  });
});

function studio() {
  const song = editingSong();
  const confirm = vi.fn(() => false);
  window.confirm = confirm;
  const probe = vi.fn(async (src: ModuleSource) => ({
    ok: true, hash: src.hash, title: src.title, pin: pinOf(src), hello: greeting, peak: 0.2,
  } as const));
  Object.assign(song.studio, { probeSource: probe, helloOfKind: () => greeting, resolveAddress: vi.fn() });
  return { song, confirm, probe };
}

function signedSource(value: string) {
  return {
    address: signed, title: 'Signed', hash: 'ab'.repeat(32), html: value, eventId: 'aa'.repeat(32),
    protocol: 'napplet' as const, projection: 'iframe' as const,
  };
}

it('shares a complete restricted document with the agent and retains its exact UTF-8 bytes and binding', async () => {
  expect(MODULE_GUIDE).toContain(FLOW_INSTRUMENT);
  expect(parseStrictDocument(html)).toMatchObject({ title: 'Lead 🎹', source: expect.stringContaining('window.flow.define') });
  const doc = authorModule('lead', html, 'flow');
  const hash = await sha256Hex(html);
  expect(doc.options).toEqual({ title: 'Lead 🎹', source: html, sourceFormat: 'html', protocol: 'flow' });
  expect(await draftSource(doc)).toEqual({ address: 'flow:' + hash, title: 'Lead 🎹', html, hash, protocol: 'flow', projection: 'iframe' });
  expect(moduleSource({ html, ...doc.options })).toBe(html);
  expect(moduleSource({ html, protocol: 'flow' })).toBe(html);
  expect(moduleSource({ html, protocol: 'flow', source: 'mismatch' })).toBeNull();
  expect(moduleSource({ html, sourceFormat: 'html' })).toBeNull();
  expect(moduleSource({ html: '', projection: 'wasm', source: 'pretend' })).toBeNull();
  expect(moduleSource({ html })).toBeNull();
});

it('rejects invalid formats, ambiguous input and active markup before calling the installer', async () => {
  const { song, probe } = studio();
  for (const [format, code, error] of [
    ['FLOW', html, 'format must be one of'],
    ['javascript', html, 'complete HTML document'],
    [undefined, html, 'complete HTML document'],
    ['flow', '<title>Bad</title><script>window.alert()</script>', 'Invalid FLOW document'],
    ['flow', 'x'.repeat(1024 * 1024 + 1), 'too long'],
  ]) {
    expect(await runTool(song, 'create_module', { format, code, name: 'TEST' })).toMatchObject({ ok: false, error: expect.stringContaining(error!) });
  }
  expect(await runTool(song, 'load_module', { html, address: signed })).toMatchObject({ ok: false, error: expect.stringContaining('just one') });
  expect(probe).not.toHaveBeenCalled();
});

it('installs, edits, reopens and undoes a standalone document, preserving source and the slot id', async () => {
  const { song, probe } = studio();
  const first = 'flow:' + await sha256Hex(html);
  const created = await dispatch(song, 'create_module', { ...selection, name: 'Lead', code: html, format: 'flow' });
  expect(created.result).toMatchObject({ ok: true, module: first, track: 1 });
  const original = song.project.tracks[0]!.instrument!;
  expect(original).toMatchObject({ kind: first, pin: { protocol: 'flow', projection: 'iframe' } });
  expect(probe).toHaveBeenCalledWith(expect.objectContaining({ html, protocol: 'flow', address: first }), { exercise: true });
  const read = await dispatch(song, 'get_module_source', selection);
  expect(read.result).toMatchObject({ code: html, format: 'flow', version: 1, fork_only: false });
  const next = html.replace('level = 0.3', 'level = 0.25');
  const second = 'flow:' + await sha256Hex(next);
  const changed = await dispatch(song, 'patch_module', {
    ...selection, only_here: true, edits: [{ old_text: 'level = 0.3', new_text: 'level = 0.25' }], test: false,
  });
  expect(changed.result).toMatchObject({ module: second, version: 2, swapped: 1 });
  expect(song.project.tracks[0]!.instrument).toMatchObject({ kind: second, id: original.id, pin: { hash: second.slice(5) } });
  expect(await loadLocalModule(second)).toMatchObject({ source: next, html: next, protocol: 'flow', sourceFormat: 'html', parent: first });
  const previous = await dispatch(song, 'get_module_source', { ...selection, version: 1, from_line: 2, to_line: 2 });
  expect(previous.result).toMatchObject({ code: '<title>Lead 🎹</title>\r', version: 1 });
  song.undo();
  expect(song.project.tracks[0]!.instrument).toEqual(original);
  song.redo();
  expect(song.project.tracks[0]!.instrument?.kind).toBe(second);
});

it('loads a complete document directly and keeps historical JS separately from the wrapper', async () => {
  const { song } = studio();
  const direct = await dispatch(song, 'load_module', { html, title: 'TEST', track: 2 });
  expect(direct.result).toMatchObject({ module: 'flow:' + await sha256Hex(html), track: 2 });
  const code = EXAMPLE_MODULE + '\n// </ScRiPt> <\\/script>';
  const bytes = moduleHtml('TEST', code);
  const legacy = await dispatch(song, 'create_module', { name: 'TEST', code, track: 1 });
  const kind = 'sha256:' + await sha256Hex(bytes);
  expect(legacy.result).toMatchObject({ module: kind });
  expect(await loadLocalModule(kind)).toMatchObject({ html: bytes, source: code, sourceFormat: 'javascript', protocol: 'napplet' });
  expect((await dispatch(song, 'get_module_source', selection)).result).toMatchObject({ code, format: 'javascript' });
});

it('prevents a draft copied from taking application grants, even when it fails in quarantine', async () => {
  const { song } = studio();
  const bench = vi.fn().mockRejectedValue(new Error('interpreter fault'));
  Object.assign(song.studio, { benchDriver: bench });
  const result = await runTool(song, 'test_module', { code: html, format: 'flow', module: 'acid' });
  expect(result).toMatchObject({ ok: false, error: expect.stringContaining('interpreter fault') });
  expect(bench).toHaveBeenCalledWith(await draftSource(authorModule('Lead', html, 'flow')));
  expect(song.project.tracks[0]!.instrument).toBeNull();
  expect(song.bench).toMatchObject({ kind: 'draft', error: 'interpreter fault' });
});

it('uses the pinned role for direct historical guests and ignores stale pins and spoofed greetings', async () => {
  const { song } = studio();
  const src = signedSource('unavailable');
  const pin = pinOf(src);
  const ref = { id: 'lead', kind: signed, params: {}, pin };
  song.editTrack(0, track => ({ ...track, instrument: ref }));
  const info = { instanceId: ref.id, kind: signed, track: 0, slot: 0, hello: greeting, status: 'streaming' } as const;
  const live = vi.mocked(song.studio.deviceInfo).mockReturnValue({ ...info, pin });
  expect((await dispatch(song, 'describe_module', selection)).result).toMatchObject({
    transport: 'flow', binding: 'napplet', hash: pin.hash, event_id: pin.eventId, upgrade: expect.stringContaining('Historical direct'),
  });
  expect(instancePin(song, ref)).toBe(pin);
  live.mockReturnValue({ ...info, pin: { ...pin, hash: 'cb'.repeat(32) } });
  expect((await dispatch(song, 'describe_module', selection)).result).not.toHaveProperty('upgrade');
  expect(() => instancePin(song, ref)).toThrow('Module changed');
  live.mockReturnValue({ ...info, pin: { ...pin, protocol: 'flow' }, hello: { ...greeting, transport: 'legacy' } });
  expect((await dispatch(song, 'describe_module', selection)).result).not.toHaveProperty('upgrade');
  live.mockReturnValue(undefined);
  expect(instancePin(song, ref)).toBe(pin);
  expect(instancePin(song, { ...ref, pin: undefined })).toBeNull();
  await expect(editableSource({ kind: signed, src })).rejects.toThrow('No editable source');
});

async function legacySlot(extra: Partial<DeviceRef> = {}) {
  const context = studio();
  const { song } = context;
  const src = signedSource(moduleHtml('OLD', EXAMPLE_MODULE));
  const pin = pinOf(src);
  const ref = { id: 'legacy', kind: signed, params: { level: 0.7 }, pin, ...extra };
  song.editTrack(0, track => ({ ...track, instrument: ref }));
  song.editTrack(1, track => ({ ...track, instrument: { ...ref, id: 'other' } }));
  song.clearHistory();
  vi.mocked(song.studio.deviceInfo).mockReturnValue({
    instanceId: ref.id, kind: signed, track: 0, slot: 0, hello: greeting, status: 'streaming', pin,
  });
  const localBytes = song.moduleBytes.bind(song);
  vi.spyOn(song, 'moduleBytes').mockImplementation(async (kind: string, requested?: DevicePin | null) =>
    kind === signed ? src : localBytes(kind, requested));
  const bench = vi.fn(codeOpener(EXAMPLE_MODULE));
  Object.assign(song.studio, { benchDriver: bench });
  return { ...context, src, ref, bench };
}

it('blocks refused slot reads before a stale live pin, cached greeting or publication can be used', async () => {
  const refusedCopy = { address: signed, reason: 'signature failed' };
  const { song, bench, probe } = await legacySlot({ pin: undefined, refusedCopy });
  const live = vi.mocked(song.studio.deviceInfo).mockClear();
  const cached = vi.spyOn(song.studio, 'helloOfKind');
  const error = 'The copy saved with the song was refused. signature failed';
  const calls = [
    ['get_module_source', selection], ['test_module', selection], ['profile_module', selection],
    ['analyse_module', selection], ['compare_modules', { ...selection, module_b: 'acid' }],
    ['patch_module', { ...selection, fork: true, format: 'flow', code: FLOW_INSTRUMENT }],
    ['check_performance', { track: 1 }], ['describe_module', selection],
    ['set_param', { ...selection, param: 'level', value: 0.4 }],
    ['set_params', { ...selection, values: { level: 0.4 } }],
  ] as const;
  for (const [name, input] of calls) {
    expect(await runTool(song, name, input), name).toEqual({ ok: false, error });
  }
  expect((await dispatch(song, 'get_session', {})).result).toMatchObject({
    tracks: expect.arrayContaining([expect.objectContaining({
      track: 1, instrument: { chain: 0, module: signed, title: signed, status: 'stopped', error },
    })]),
  });
  expect(live).not.toHaveBeenCalled();
  expect(cached).not.toHaveBeenCalled();
  expect(song.moduleBytes).not.toHaveBeenCalled();
  expect(bench).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

it('scopes refusal to the unpinned reference, including when its reason is empty', async () => {
  const refusedCopy = { address: signed, reason: '' };
  const { song, ref, src } = await legacySlot({ pin: undefined, refusedCopy });
  vi.mocked(song.studio.deviceInfo).mockReturnValue(undefined);
  expect(await runTool(song, 'get_module_source', selection)).toEqual({
    ok: false, error: 'The copy saved with the song was refused.',
  });
  expect(song.moduleBytes).not.toHaveBeenCalled();
  const pin = pinOf(src);
  song.editTrack(0, track => ({ ...track, instrument: { ...ref, pin } }));
  expect((await dispatch(song, 'get_module_source', selection)).result).toMatchObject({ code: EXAMPLE_MODULE });
  expect(song.moduleBytes).toHaveBeenLastCalledWith(signed, pin);
  const other = await legacySlot({ pin: undefined });
  vi.mocked(other.song.studio.deviceInfo).mockReturnValue(undefined);
  expect((await dispatch(other.song, 'get_module_source', selection)).result).toMatchObject({ code: EXAMPLE_MODULE });
  expect(other.song.moduleBytes).toHaveBeenCalledWith(signed, null);
  expect(instancePin(song, { ...ref, kind: signed + '-other' })).toBeNull();
});

it('auditions a complete draft against the pinned original with one matched audio attachment', async () => {
  const { song, src, bench } = await legacySlot();
  const encode = vi.spyOn(render, 'renderAttachment').mockResolvedValue('YXVkaW8=');
  const before = song.project;
  await dispatch(song, 'compare_modules', { ...selection, format: 'flow', code: html, attach: ['audio'] });
  expect(bench).toHaveBeenNthCalledWith(1, src);
  expect(bench).toHaveBeenNthCalledWith(2, await draftSource(authorModule('Lead', html, 'flow')));
  expect(encode).toHaveBeenCalledOnce();
  const audio = encode.mock.calls[0]![0];
  expect(audio.kind).toBe('stereo');
  expect(audio.pcm.length).toBeGreaterThan(2 * SR);
  expect(song.project).toBe(before);
});

it('previews instruments, effects and a matched A/B with a bounded peak and a silent gap', async () => {
  const open = codeOpener(EXAMPLE_MODULE);
  const instrument = await auditionModule(open);
  expect(instrument).toHaveLength(2 * SR);
  const pair = await auditionModule(open, open);
  const gap = Math.round(0.4 * SR);
  const middle = pair.length / 2;
  expect(pair.subarray(middle - gap, middle + gap).every(x => x === 0)).toBe(true);
  expect(pair.some(x => Math.abs(x) > 0.01)).toBe(true);
  const effect: Driver = {
    hello: { ...greeting, role: 'effect' }, reset: vi.fn(), close: vi.fn(),
    async render(_at, _frames, _events, input) { return { pcm: input!.map(x => x * 10), ms: null }; },
  };
  const pcm = await auditionModule(async () => effect);
  expect(pcm.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0)).toBeCloseTo(0.35);
  expect(pcm.at(-1)).toBe(0);
  expect(effect.close).toHaveBeenCalledOnce();
});

it.each([[0, 'Silent preview'], [NaN, 'Invalid preview audio']] as const)('closes a rejected preview at %s', async (value, message) => {
  const close = vi.fn();
  await expect(auditionModule(async () => ({
    hello: greeting, reset: vi.fn(), close,
    async render(_at, frames) { return { pcm: new Float32Array(frames * 2).fill(value), ms: null }; },
  }))).rejects.toThrow(message);
  expect(close).toHaveBeenCalledOnce();
});

it('requires a new document and a host decision before forking verified signed source', async () => {
  const { song, src, confirm, probe } = await legacySlot();
  const original = { ...src };
  const args = { ...selection, code: FLOW_INSTRUMENT, format: 'flow', test: false };
  expect((await dispatch(song, 'get_module_source', selection)).result).toMatchObject({ code: EXAMPLE_MODULE, fork_only: true });
  expect(await runTool(song, 'patch_module', args)).toMatchObject({ ok: false, error: expect.stringContaining('fork true') });
  expect(await runTool(song, 'patch_module', { ...args, fork: true, code: undefined })).toMatchObject({ ok: false, error: expect.stringContaining('complete rewritten') });
  expect(await runTool(song, 'patch_module', { ...args, fork: true, consent: true })).toMatchObject({ ok: false, error: expect.stringContaining('Cancelled') });
  expect(confirm).toHaveBeenCalledOnce();
  expect(probe).not.toHaveBeenCalled();
  expect(src).toEqual(original);
  confirm.mockReturnValue(true);
  const fork = await dispatch(song, 'patch_module', { ...args, fork: true });
  const kind = 'flow:' + await sha256Hex(FLOW_INSTRUMENT);
  expect(fork.result).toMatchObject({ ok: true, forked_from: signed, module: kind, swapped: 0, version: 1 });
  expect(confirm.mock.calls).toHaveLength(2);
  expect(await lineage(kind)).toHaveLength(1);
  expect(song.project.tracks[0]!.instrument?.kind).toBe(signed);
  expect(song.history).toHaveLength(0);
  expect(src).toEqual(original);
  expect(await runTool(song, 'patch_module', { ...args, fork: true })).toMatchObject({ ok: false, error: expect.stringContaining('already exists') });
});

async function switchable(extra?: Partial<DeviceRef>) {
  const context = await legacySlot(extra);
  const draft = authorModule('PORT', FLOW_INSTRUMENT.replaceAll('SINE', 'PORT'), 'flow');
  const candidate = await draftSource(draft);
  await saveLocalModule(candidate.address, { ...draft.options, html: draft.html });
  return { ...context, input: { ...selection, adopt_fork: candidate.address }, candidate };
}

it('switches just one approved instance, keeps the old reference for undo and leaves the other untouched', async () => {
  const { song, input, ref, confirm, probe, candidate, bench } = await switchable();
  const before = song.project;
  expect(await runTool(song, 'patch_module', input)).toMatchObject({ ok: false, error: expect.stringContaining('Cancelled') });
  expect(song.project).toBe(before);
  expect(probe).toHaveBeenCalledWith(expect.objectContaining({ address: candidate.address }), { exercise: true, restore: ref });
  expect(bench).toHaveBeenCalledTimes(2);
  confirm.mockReturnValue(true);
  const output = await dispatch(song, 'patch_module', input);
  expect(output.result).toMatchObject({ ok: true, module: input.adopt_fork, swapped: 1 });
  expect(song.project.tracks[0]!.instrument).toEqual({ ...ref, kind: input.adopt_fork, pin: pinOf(candidate) });
  expect(song.project.tracks[1]!.instrument).toBe(before.tracks[1]!.instrument);
  song.undo();
  expect(song.project).toEqual(before);
});

it('rejects incomplete or incompatible adoption before showing a switch prompt', async () => {
  const { song, input, confirm } = await switchable();
  const invalid = (args: object) => runTool(song, 'patch_module', args);
  expect(await invalid({ ...input, code: html })).toMatchObject({ ok: false, error: expect.stringContaining('only track') });
  expect(await invalid({ ...selection, adopt_fork: 'acid' })).toMatchObject({ ok: false, error: expect.stringContaining('different local') });
  expect(await invalid({ ...selection, adopt_fork: 'flow:' + '4'.repeat(64) })).toMatchObject({ ok: false, error: expect.stringContaining('missing') });
  Object.assign(song.studio, { probeSource: async () => ({ ok: false, reason: 'Rejected' }) });
  expect(await invalid(input)).toMatchObject({ ok: false, error: 'Rejected' });
  expect(confirm).not.toHaveBeenCalled();
  const saved = await switchable({ state: { data: 1 } });
  expect(await runTool(saved.song, 'patch_module', input)).toMatchObject({ ok: false, error: expect.stringContaining('saved processor state') });
});

it('checks control ranges and catches concurrent edits before switching', async () => {
  const { song, input, confirm, probe, ref } = await switchable();
  const control = greeting.params[0]!;
  const original = probe.getMockImplementation()!;
  Object.assign(song.studio, { probeSource: async (src: ModuleSource) => ({
    ...await original(src), hello: { ...greeting, params: [{ ...control, max: 0.2 }] },
  }) });
  expect(await runTool(song, 'patch_module', input)).toMatchObject({ ok: false, error: expect.stringContaining('parameter ranges') });
  Object.assign(song.studio, {
    probeSource: async (src: ModuleSource) => {
      song.editTrack(0, t => ({ ...t, instrument: { ...ref, bypass: true } }));
      return original(src);
    },
  });
  expect(await runTool(song, 'patch_module', input)).toMatchObject({ ok: false, error: expect.stringContaining('Slot changed') });
  expect(confirm).not.toHaveBeenCalled();
});

it('withholds approval when the verified original changes while the fork is being compared', async () => {
  const { song, input, confirm, bench } = await switchable();
  const before = song.project;
  const device = vi.mocked(song.studio.deviceInfo);
  const current = device('legacy')!;
  const open = codeOpener(EXAMPLE_MODULE);
  bench.mockImplementation(async () => {
    device.mockReturnValue({ ...current, pin: { ...current.pin!, eventId: '23'.repeat(32) } });
    return open();
  });
  expect(await runTool(song, 'patch_module', input)).toMatchObject({
    ok: false, error: expect.stringContaining('verified original'),
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(song.project).toBe(before);
});

it('honours one host decision in collaborate mode and prevents agents from supplying their own approval', async () => {
  const { song, input, confirm, ref, candidate } = await switchable();
  song.agentMode = 'collaborate';
  const before = song.project;
  expect(await runTool(song, 'patch_module', { ...input, confirmed: true })).toMatchObject({ ok: false });
  expect(confirm).not.toHaveBeenCalled();
  expect(await runTool(song, 'patch_module', input)).toMatchObject({ ok: false, error: expect.stringContaining('Cancelled') });
  expect(song.project).toBe(before);
  confirm.mockReturnValue(true);
  const changed = await dispatch(song, 'patch_module', input);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(ref.pin!.hash));
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(candidate.hash));
  expect(changed.result).not.toHaveProperty('proposal');
  expect(song.proposals).toHaveLength(0);
  expect(song.project.tracks[0]!.instrument?.kind).toBe(candidate.address);
  const edit = await dispatch(song, 'patch_module', {
    ...selection, confirmed: true, code: FLOW_INSTRUMENT.replaceAll('SINE', 'UPDATED'), test: false,
  });
  expect(edit.result).toMatchObject({ proposal: { status: 'pending' } });
  expect(song.proposals).toHaveLength(1);
});

it('stops a cancelled comparison before requesting approval or switching tracks', async () => {
  const { song, input, confirm, bench } = await switchable();
  const before = song.project;
  const controller = new AbortController();
  const open = codeOpener(EXAMPLE_MODULE);
  bench.mockImplementation(async () => { controller.abort(); return open(); });
  expect(await runTool(song, 'patch_module', input, controller.signal)).toEqual({ ok: false, error: 'patch_module cancelled' });
  expect(confirm).not.toHaveBeenCalled();
  expect(song.project).toBe(before);
});

it('keeps the active processor when a live render starts during comparison', async () => {
  const { song, input, confirm, bench } = await switchable();
  const before = song.project;
  const open = codeOpener(EXAMPLE_MODULE);
  bench.mockImplementation(async () => { song.liveRender = true; return open(); });
  expect(await runTool(song, 'patch_module', input)).toMatchObject({
    ok: false, error: expect.stringContaining('unavailable'),
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(song.project).toBe(before);
});
