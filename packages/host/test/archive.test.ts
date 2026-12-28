import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { archiveFrameOptions, archivePermit, bindArchive, readArchivedBuiltin } from '../src/archive.ts';
import type { DeviceHandle } from '../src/device-handle.ts';
import { assertBinding } from '../src/device-registration.ts';
import { compiledTempo, framePolicy, workerEligible } from '../src/flow-placement.ts';
import { releases } from '../src/history-releases.ts';

const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const acid = { protocol: 'flow', projection: 'iframe', hash: '5532740875f4ba3c9b694765f89410d5e38380d4bda02eeeae084fb14a555238' } as const;
const file = `../history/history-${acid.hash}.json`;
const inventories = {
  '7287ff31': 'aa2dc66f6d79b98287cccd904126cf720a40be0cfa0d884cfaf41f3033937851',
  '1468bd3f': 'fd801c675383c87493ce72b0f71e6095241abd71758b0753af49c844361885dd',
  '73fd8bb5': 'f6bdadb5039ad4ad5fa79cce98cc474d2708fc549c6f17104d461f182484f6ab',
  '982f47e6': '17cb913530a83f3da4eeed9e1dc8e1dcf73976b471ffecf178d042a845ad0371',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock(file);
  vi.unstubAllGlobals();
});

it('coalesces simultaneous opens of the same immutable HTML and releases the pending read', async () => {
  const hash = vi.spyOn(crypto.subtle, 'digest');
  const sources = await Promise.all(Array.from({ length: 64 }, () => readArchivedBuiltin('acid', acid)));
  expect(hash).toHaveBeenCalledTimes(1);
  expect(new Set(sources).size).toBe(64);
  expect(sources.every(src => archivePermit(src)?.hash === acid.hash)).toBe(true);
  await readArchivedBuiltin('acid', acid);
  expect(hash).toHaveBeenCalledTimes(2);
});

it('matches the independent pin inventories, presentation grants and measured uncompressed lengths', () => {
  expect(releases).toHaveLength(256);
  expect(new Set(releases.map(build => build.hash)).size).toBe(256);
  expect(releases.reduce((size, build) => size + build.bytes, 0)).toBe(45049774);
  const approvals = releases.map(r => [r.address, r.title, r.projection, r.hash, r.bytes, r.interactive, r.inventories]);
  expect(digest(JSON.stringify(approvals.slice(0, 155)))).toBe('c22ca2119e0cc9e4d576c9b22ff0839b47233270215a43aa6295f3fd2d539c94');
  expect(digest(JSON.stringify(approvals.slice(155, 205)))).toBe('acca3607d24b9de604295f17e5b0e4889642ffcb6bea87851036910c66f65d85');
  expect(digest(JSON.stringify(approvals.slice(205, 255)))).toBe('00cae99879033a5d903ffad6f2afca545e85add9a6962c166d740591e271e570');
  expect(approvals.slice(255)).toEqual([
    ['torus', 'torus', 'iframe', 'eeb0a111ae49f8f29b7a7d3f111d0abae00f91879540fe5b2362e234092f01a1', 5622408, true, ['5c79ae02']],
  ]);
  for (const [head, expected] of Object.entries(inventories)) {
    const records = releases.filter(r => r.inventories.includes(head));
    const pins = (projection: string) => Object.fromEntries(records.filter(r => r.projection === projection)
      .map(r => [r.address, r.hash]).sort());
    expect(records).toHaveLength(52);
    expect(records.filter(r => r.interactive).map(r => r.address)).toEqual(['torus']);
    expect(digest(JSON.stringify({ iframe: pins('iframe'), wasm: pins('wasm') }))).toBe(expected);
  }
});

it('matches the 74a7b53c HTML registry without granting worker or Wasm privileges', () => {
  const prior = releases.filter(r => r.inventories.includes('74a7b53c'));
  expect(prior).toHaveLength(50);
  expect(prior.every(r => r.projection === 'iframe')).toBe(true);
  expect(prior.filter(r => r.interactive).map(r => r.address)).toEqual(['torus']);
  const pins = Object.fromEntries(prior.map(r => [r.address, r.hash]).sort());
  // Recorded independently before integration in docs/performance/flow/compatibility.json.
  expect(digest(JSON.stringify(pins))).toBe('c192f1a4501cb34d4a0b8b15f12f9ac486b194e1776ced004e1bf7bf358ff86a');
});

const native = { ...acid, hash: '49db30dbf54f7095e58275ff0123f0dd93cb29f3e911075be0b3558b78ed3d67' };

it('matches the 284ed64b native-only catalog sealed before the application trial', () => {
  const prior = releases.filter(r => r.inventories.includes('284ed64b'));
  expect(prior).toHaveLength(50);
  expect(prior.every(r => r.projection === 'iframe' && r.native && !r.mediatedControls)).toBe(true);
  expect(prior.filter(r => r.interactive).map(r => r.address)).toEqual(['torus']);
  const entries = prior.map(r => [r.address, r.hash]).sort();
  expect(digest(JSON.stringify(entries))).toBe('972693b0a8c3f6c6d36d2dfd8adad56dad8206433dbc84c6648ef5fe3baacfcb');
});

it('binds native playback only to the exact historical source and original privileges', async () => {
  const source = await readArchivedBuiltin('acid', native);
  const old = await readArchivedBuiltin('acid', acid);
  const handleWithPermit = handle({ hash: native.hash });
  bindArchive(source, handleWithPermit);
  const options = { ...native, title: 'acid', applicationPin: native.hash, interactive: false, archiveSource: source };
  expect(framePolicy(native.hash, options)).toEqual({ dispatch: 'guarded', native: true });
  for (const change of [
    { archiveSource: old }, { archiveSource: { ...source } }, { archiveSource: handleWithPermit },
    { applicationPin: undefined }, { applicationPin: acid.hash }, { interactive: true }, { title: 'torus' },
    { hash: acid.hash }, { dTag: 'signed' }, { eventId: '4'.repeat(64) }, { legacyProof: {} },
    { legacyInteractivePin: native.hash }, { protocol: 'napplet' },
  ] as const) {
    expect(() => framePolicy(native.hash, { ...options, ...change })).toThrow(/archive/);
  }
  expect(() => framePolicy(acid.hash, options)).toThrow(/archive/);
  expect(() => framePolicy(native.hash, { ...options, placement: 'worker' })).toThrow(/ineligible/);
  expect(() => assertBinding(new Uint8Array(), options)).toThrow(/archive/);
});

it('confines the original native Torus interaction to live tracks', async () => {
  const pin = { ...native, hash: '0f1868e12fa0e8798d10032a534bcc19d4b0ce794c6719771b61b2b9fa37a334' };
  const torus = await readArchivedBuiltin('torus', pin);
  const audition = { ...pin, title: 'torus', ...archiveFrameOptions(torus, true), callerTimed: true };
  expect(audition.interactive).toBe(false);
  expect(framePolicy(pin.hash, audition)).toEqual({ dispatch: 'guarded', native: true });
  expect(() => framePolicy(pin.hash, { ...audition, interactive: true })).toThrow(/archive/);
  expect(archiveFrameOptions(torus, false).interactive).toBe(true);
});

it('keeps bare historical pins outside the current dispatch, worker and compiled tempo registries', () => {
  for (const { hash, projection, title, interactive } of releases) {
    expect(workerEligible(hash)).toBe(false);
    if (projection === 'wasm') {
      expect(compiledTempo(hash, hash)).toBe(false);
      continue;
    }
    const options = { title, hash, applicationPin: hash, interactive };
    expect(framePolicy(hash, options)).toEqual({ dispatch: undefined, native: false });
    expect(() => framePolicy(hash, { ...options, placement: 'worker' })).toThrow(/ineligible/);
  }
});

it('restores every exact archived HTML and Wasm artifact without a network fetch', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const { address, projection, hash, bytes, interactive, title, inventories } of releases) {
    const pin = { protocol: 'flow', projection, hash } as const;
    const source = await readArchivedBuiltin(address, pin);
    const blob = source.projection === 'iframe' ? new TextEncoder().encode(source.html) : source.wasm;
    expect(blob.byteLength).toBe(bytes);
    expect(digest(blob)).toBe(hash);
    expect(source).toMatchObject({ address, title, ...pin });
    const permit = archivePermit(source)!;
    expect(permit).toMatchObject({ address, projection, hash, interactive });
    if (source.projection === 'iframe') {
      const trial = inventories.includes('284ed64b');
      const expected = trial || inventories.includes('5c79ae02');
      const options = { ...pin, title, interactive, applicationPin: hash, archiveSource: source };
      expect(framePolicy(hash, options)).toEqual({ dispatch: expected ? 'guarded' : undefined, native: expected });
      expect(() => framePolicy(hash, { ...options, placement: 'worker' })).toThrow(/ineligible/);
      expect(permit.mediatedControls).toBe(interactive && !trial);
      if (interactive) expect(archiveFrameOptions(source, true).interactive).toBe(!trial);
    }
    expect(archivePermit({ ...source })).toBeUndefined();
    expect(Object.isFrozen(source)).toBe(true);
    expect(Object.isFrozen(archivePermit(source))).toBe(true);
  }
  expect(fetch).not.toHaveBeenCalled();
}, 30000);

it('rejects a different authority, projection, address or unlisted identity', async () => {
  for (const candidate of [
    { ...acid, protocol: 'napplet' }, { ...acid, projection: 'wasm' }, { ...acid, eventId: '4'.repeat(64) },
    { ...acid, hash: '0'.repeat(64) }, { ...acid, hash: '__proto__' }, { ...acid, hash: '../history/foo' },
  ] as const) {
    await expect(readArchivedBuiltin('acid', candidate)).rejects.toThrow(/no longer approved/);
  }
  await expect(readArchivedBuiltin('torus', acid)).rejects.toThrow(/no longer approved/);
});

it('withdraws a previously approved build independently of the retained bytes and a prior grant', async () => {
  const cached = await readArchivedBuiltin('acid', acid);
  vi.resetModules();
  vi.doMock('../src/history-releases.ts', () => ({ releases: releases.filter(item => item.hash !== acid.hash) }));
  try {
    const updated = await import('../src/archive.ts');
    expect(updated.archivePermit(cached)).toBeUndefined();
    await expect(updated.readArchivedBuiltin('acid', acid)).rejects.toThrow(/no longer approved/);
  } finally {
    vi.doUnmock('../src/history-releases.ts');
    vi.resetModules();
  }
});

it('captures the request before loading its registry and returns private Wasm bytes on every open', async () => {
  const hash = '8a2b231c58701b1ef81cb995e887b541878365754e0dbaf99e7121401d4e5bbe';
  const pin = { protocol: 'flow' as const, projection: 'wasm' as const, hash };
  const first = readArchivedBuiltin('acid', pin);
  pin.hash = 'f'.repeat(64);
  const source = await first;
  if (source.projection !== 'wasm') throw new Error('expected Wasm');
  structuredClone(source.wasm, { transfer: [source.wasm.buffer] });
  expect(source.wasm.byteLength).toBe(0);
  const second = await readArchivedBuiltin('acid', { ...pin, hash });
  if (second.projection !== 'wasm') throw new Error('expected Wasm');
  expect(digest(second.wasm)).toBe(hash);
});

function handle(patch: Partial<DeviceHandle> = {}): DeviceHandle {
  return { instanceId: 'one', ...acid, send: vi.fn(), onMessage: vi.fn(), onClosed: vi.fn(), close: vi.fn(), ...patch };
}

it('binds only the exact admitted handle, never a copy or mismatched host identity', async () => {
  const source = await readArchivedBuiltin('acid', acid);
  const good = handle();
  bindArchive(source, good);
  expect(archivePermit(good)).toEqual(archivePermit(source));
  expect(archivePermit({ ...good })).toBeUndefined();
  for (const h of [
    handle({ protocol: 'napplet' }), handle({ projection: 'wasm' }), handle({ hash: 'wrong' }),
    handle({ dTag: 'publication' }), handle({ processingWorkerHash: acid.hash }),
  ]) {
    bindArchive(source, h);
    expect(archivePermit(h)).toBeUndefined();
  }
  const copy = handle();
  bindArchive({ ...source }, copy);
  expect(archivePermit(copy)).toBeUndefined();
});

it('reads canonical data in environments without the native base64 helper', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  Reflect.deleteProperty(Uint8Array, 'fromBase64');
  try {
    const source = await readArchivedBuiltin('acid', acid);
    expect(source.hash).toBe(acid.hash);
  } finally {
    if (descriptor) Object.defineProperty(Uint8Array, 'fromBase64', descriptor);
  }
});

const packed = (bytes: number) => gzipSync(new Uint8Array(bytes)).toString('base64');
it.each([
  ['non-string', {}, /invalid historical/],
  ['overlong envelope', 'A'.repeat(50000), /invalid historical/],
  ['short decompression', packed(31892), /integrity/],
  ['oversized decompression', packed(31894), /oversized/],
  ['changed bytes', packed(31893), /integrity/],
] as const)('fails closed on %s', async (_label, payload, failure) => {
  vi.doMock(file, () => ({ default: payload }));
  await expect(readArchivedBuiltin('acid', acid)).rejects.toThrow(failure);
});
