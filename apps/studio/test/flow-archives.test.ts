import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { checkProject, emptyProject, type DevicePin, type DeviceRef, type Project } from '@wubl/engine';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { localKind, modulePath, parseLocalKind, type LocalModule } from '../src/module-kind.ts';
import { matchesLocalKind, prepareLocal, readModule } from '../src/module-bytes.ts';
import { loadAddressCopy, loadLocalModule, saveAddressCopy, saveLocalModule } from '../src/modules.ts';
import { addressRefs, packSong, unpackSong } from '../src/song-file.ts';
import { kindState, rootKind } from '../src/ui/nostr-state.ts';

vi.mock('../src/nostr/publishing.svelte.ts', () => ({ publishing: { status: 'ready' } }));

const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const html = '\uFEFF<!doctype html>\r\n<title>Hall · 2</title>';
const hash = digest(html);
const legacy = localKind(hash);
const flow = localKind(hash, { protocol: 'flow' });
const wasm = Uint8Array.of(7, 0, 97, 115, 109, 1, 0, 0, 0, 255, 8).subarray(1, 10);
const compiled = localKind(digest(wasm), { protocol: 'flow', projection: 'wasm' });
const address = 'nevent1example';
const record: LocalModule = { html, title: 'Hall', protocol: 'flow', projection: 'iframe', source: html, sourceFormat: 'html' };
const binary: LocalModule = { wasm, title: 'Meter', protocol: 'flow', projection: 'wasm' };
const ref = (kind: string, pin = parseLocalKind(kind)): DeviceRef => ({ kind, pin, id: kind, params: { volume: 0.125 } });
const project = (...devices: DeviceRef[]): Project => ({ ...emptyProject(), masterEffects: devices });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('round trips the very same HTML under two bindings and a binary subarray with no decoding or extra bytes', () => {
  const modules = new Map<string, LocalModule>([
    [legacy, { html, title: 'Original' }], [flow, record], [compiled, binary],
  ]);
  const song = project(ref(legacy), ref(flow), ref(compiled));
  const archive = packSong(song, { modules }, 'Session');
  const files = unzipSync(archive.bytes);
  expect(files[modulePath(legacy)]).toEqual(strToU8(html));
  expect(files[modulePath(compiled)]).toEqual(wasm);
  expect(modulePath(flow)).toBe(modulePath(legacy));
  expect(archive.modules).toBe(3);
  const opened = unpackSong(archive.bytes);
  expect(opened.modules).toEqual(modules);
  expect(opened.project.masterEffects).toEqual(song.masterEffects);
  expect(opened.skipped.modules).toEqual([]);
});

it('rejects duplicate formats, selector or source tampering, malformed text and missing selectors for new bytes', () => {
  const zip = packSong(project(ref(flow)), { modules: new Map([[flow, record]]) }, 'Song');
  const files = unzipSync(zip.bytes);
  const altered = { ...files, [`modules/${hash}.wasm`]: strToU8(html) };
  expect(() => unpackSong(zipSync(altered))).toThrow(/damaged/);
  for (const meta of [{}, { ...record, protocol: null }, { ...record, projection: 'wasm' }, { ...record, source: 'other' }]) {
    const bytes = zipSync({ ...files, 'modules.json': strToU8(JSON.stringify({ [flow]: meta })) });
    expect(() => unpackSong(bytes)).toThrow(/module (binding|source)/);
  }
  const invalid = Uint8Array.of(255);
  expect(() => readModule(localKind(digest(invalid)), invalid, {})).toThrow();
  expect(() => modulePath('custom')).toThrow('invalid local module identifier');
  expect(() => unpackSong(packSong(project(ref(flow, parseLocalKind(legacy))), {}, 'x').bytes)).toThrow(/pin/);
  const missing = project({ ...ref(flow), pin: undefined });
  expect(() => packSong(missing, {}, 'x')).toThrow(/pin/);
  expect(() => unpackSong(strToU8(JSON.stringify(missing)))).toThrow(/pin/);
  expect(() => packSong(project(ref(flow)), { modules: new Map([[flow, { ...record, source: 'other' }]]) }, 'x')).toThrow(/source/);
  expect(() => addressRefs(project(ref(address, parseLocalKind(flow))))).toThrow(/event ID/);
});

it('keeps the original binding in preset ancestry and stops at a cross-protocol fork', async () => {
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const source = '<title>Forked</title>';
  const child = localKind(digest(source), record);
  await saveLocalModule(flow, { ...record, parent: legacy });
  await saveLocalModule(child, { ...record, html: source, source, parent: flow });
  expect(rootKind(child)).toBe(child);
  await vi.waitFor(() => expect(rootKind(child)).toBe(flow));
  expect(rootKind('acid')).toBe('acid');
  expect(kindState(address)).toBe('from-others');
});

function addressStorage() {
  const rows = new Map<string, unknown>();
  function read(result: unknown) {
    const request = { result, onsuccess: () => undefined };
    queueMicrotask(() => request.onsuccess());
    return request;
  }
  const objectStore = () => ({
    put: (value: unknown, key: string) => rows.set(key, value),
    getKey: (key: string) => read(rows.has(key) ? key : undefined),
    get: (key: string) => read(rows.get(key)),
  });
  const transaction = vi.fn(() => {
    const tx = { objectStore, oncomplete: () => undefined };
    queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
    return tx;
  });
  vi.stubGlobal('indexedDB', { open: () => {
    const req = { result: { transaction }, onsuccess: () => undefined };
    queueMicrotask(() => req.onsuccess());
    return req;
  } });
  return { rows, transaction };
}

it('writes the original address and immutable key in one transaction, leaving the legacy key intact on migration', async () => {
  const { rows, transaction } = addressStorage();
  const old = { title: 'Hall', event: { id: '1'.repeat(64) }, blobs: new Map([[hash, strToU8(html)]]) };
  const newer = { ...old, event: { id: '2'.repeat(64) } };
  await saveAddressCopy(address, old);
  await saveAddressCopy(address, newer, 'flow');
  expect(transaction).toHaveBeenCalledTimes(2);
  const key = 'address:' + address;
  expect(rows.get(key)).toEqual(old);
  expect(rows.get(key + '#' + old.event.id)).toEqual(old);
  expect(rows.get(key + '#' + newer.event.id)).toEqual(newer);
  await expect(saveAddressCopy(address, { ...old, event: {} }, 'flow')).rejects.toThrow(/event ID/);
});

it('validates a pin in every kind of slot including return, master and frozen track', () => {
  const pin = parseLocalKind(compiled)!;
  const p = emptyProject();
  for (const bad of [null, {}, { ...pin, hash: 'FF' }, { ...pin, protocol: 'napplet' }, { ...pin, eventId: 'old' }, { ...pin, projection: 'worker' }]) {
    const fx = { ...ref(compiled), pin: bad };
    expect(checkProject({ ...p, masterEffects: [fx] })).toBe('bad module pin');
    expect(checkProject({ ...p, returns: [{ ...p.returns![0]!, effects: [fx] }] })).toBe('bad module pin');
    const frozen = { ...p.tracks[0]!, frozen: { sample: legacy, frames: 480 }, instrument: fx };
    expect(checkProject({ ...p, tracks: [frozen] })).toBe('bad module pin');
  }
});

it('keeps different events for the same address apart and refuses event ID replacement', () => {
  const first: DevicePin = { ...parseLocalKind(flow)!, eventId: 'a'.repeat(64) };
  const second = { ...first, eventId: 'b'.repeat(64) };
  const projectA = project(ref(address, first));
  const variant = { id: 'alternate', name: 'Alternate', at: 1, by: 'you' as const, project: project(ref(address, second)) };
  const song = { ...projectA, context: { variants: [variant] } };
  const refs = addressRefs(song);
  expect(refs).toEqual([first, second].map(pin => ({ key: address + '#' + pin.eventId, address, pin })));
  const blobs = new Map([[hash, strToU8(html)]]);
  const addresses = new Map(refs.map(({ key, pin }) => [key, { title: 'Hall', event: { id: pin!.eventId }, blobs }]));
  const archive = () => packSong(song, { addresses }, 'versions').bytes;
  expect(unpackSong(archive()).addresses).toEqual(addresses);
  addresses.set(refs[0]!.key, addresses.get(refs[1]!.key)!);
  expect(() => unpackSong(archive())).toThrow(/event/);
  const conflict = project(ref(address, first), ref(address, { ...first, hash: second.eventId }));
  expect(() => addressRefs(conflict)).toThrow(/conflicting/);
});

it('binds local bytes explicitly, checks the byte limit before mounting and preserves exact source', () => {
  expect(prepareLocal(html, JSON.parse('{"protocol":"FLOW"}'), 4096)).toMatch(/unknown/);
  expect(prepareLocal('\ud800', {}, 4096)).toMatch(/Unicode/);
  expect(prepareLocal(html, { sourceFormat: 'html', source: 'other' }, 4096)).toMatch(/source/);
  expect(prepareLocal(new Uint8Array(new SharedArrayBuffer(16)), { protocol: 'flow' }, 4096)).toMatch(/private/);
  expect(prepareLocal(wasm, {}, 40)).toMatch(/explicit/);
  expect(prepareLocal(wasm, { protocol: 'flow' }, 1)).toMatch(/larger/);
  expect(prepareLocal(wasm, { protocol: 'flow' }, 40)).toMatchObject({ address: compiled, wasm, projection: 'wasm' });
  expect(prepareLocal('   ', {}, 40)).toMatch(/no module/);
  expect(prepareLocal('µ', {}, 1)).toMatch(/larger/);
  expect(prepareLocal(html, { protocol: 'flow', title: ' Hall ' }, 4096)).toMatchObject({ address: flow, title: 'Hall', html });
  expect(prepareLocal(html, {}, 4096)).toMatchObject({ address: legacy, protocol: 'napplet' });
  expect(matchesLocalKind('sha256:' + hash, record)).toBe(false);
  for (const patch of [{ projection: 'worker' }, { protocol: 'unknown' }, { wasm }, { html: null }]) {
    expect(matchesLocalKind(flow, Object.assign({}, record, patch))).toBe(false);
  }
  expect(matchesLocalKind(compiled, Object.assign({}, binary, { html }))).toBe(false);
  expect(matchesLocalKind(flow, { ...record, html: '\ud800' })).toBe(false);
});

it('protects stored binary bytes and lineage even when browser persistence is unavailable', async () => {
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const module = { ...binary, wasm: wasm.slice(), parent: flow };
  await saveLocalModule(compiled, module);
  module.wasm.fill(0);
  await saveLocalModule(compiled, { ...binary, title: 'Changed' });
  const loaded = await loadLocalModule(compiled);
  loaded?.wasm?.fill(1);
  expect(await loadLocalModule(compiled)).toEqual({ ...binary, parent: flow });
  await expect(saveLocalModule(legacy, binary)).rejects.toThrow(/binding/);
  const event = { id: 'a'.repeat(64) };
  const copy = { title: 'Meter', event, blobs: new Map([[digest(wasm), wasm]]) };
  await saveAddressCopy(address, copy);
  await saveAddressCopy(address, { ...copy, event: { id: 'b'.repeat(64) } });
  expect(await loadAddressCopy(address, event.id)).toEqual(copy);
  expect((await loadAddressCopy(address))?.event).not.toEqual(event);
});


it('seeds only missing address aliases and retains concurrent discovery during a song import or stale read', async () => {
  const { rows } = addressStorage();
  const copy = { title: 'Archived', event: { id: '1'.repeat(64) }, blobs: new Map([[hash, strToU8(html)]]) };
  const online = { ...copy, title: 'Live', event: { id: '2'.repeat(64) } };
  const present = 'naddr1present';
  const empty = 'naddr1empty';
  const busy = 'naddr1busy';
  rows.set('address:' + present, online);
  await saveAddressCopy(present, copy, 'napplet', 'song');
  await saveAddressCopy(empty, copy, 'napplet', 'song');
  expect(rows.get('address:' + present)).toEqual(online);
  expect(await loadAddressCopy(present)).toEqual(online);
  expect(rows.get('address:' + empty)).toEqual({ ...copy, fromSong: true });
  const reading = loadAddressCopy(busy);
  const importing = saveAddressCopy(busy, copy, 'napplet', 'song');
  await saveAddressCopy(busy, online);
  await importing;
  expect(await reading).toEqual(online);
  expect(await loadAddressCopy(busy)).toEqual(online);
  expect(rows.get('address:' + busy)).toEqual(online);
  for (const address of [present, empty, busy]) {
    expect(rows.get('address:' + address + '#' + copy.event.id)).toEqual({ ...copy, fromSong: true });
  }
});
