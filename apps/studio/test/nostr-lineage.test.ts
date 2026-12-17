import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, type DeviceRef, type Project } from '@wubl/engine';
import { projectAssets, type Asset } from '../src/nostr/assets.ts';
import { projectInput, type LocalModuleLike, type ProjectSources } from '../src/nostr/project-assets.ts';
import { assetKey, Ledger, type LedgerRecord, type LedgerState } from '../src/nostr/ledger.ts';
import { assetState, moduleKeys, moduleState, presetState, signedOutState, wouldSend } from '../src/nostr/derive.ts';
import { memoryKV } from '../src/nostr/store.ts';
import { fakeSigner } from './nostr/fakes.ts';

const kindOf = (html: string) => `sha256:${createHash('sha256').update(html, 'utf8').digest('hex')}`;
const V1 = '<!doctype html><title>tape v1</title>', V2 = '<!doctype html><title>tape v2</title>', V3 = '<!doctype html><title>tape v3</title>';
const K1 = kindOf(V1), K2 = kindOf(V2), K3 = kindOf(V3);
const MODS: Record<string, LocalModuleLike> = {
  [K1]: { html: V1, title: 'Tape' },
  [K2]: { html: V2, title: 'Tape II', parent: K1 },
  [K3]: { html: V3, title: 'Tape III', parent: K2 },
};
const PK = fakeSigner().pubkey;
const dev = (id: string, kind: string): DeviceRef => ({ id, kind, params: {} });
const songWith = (...kinds: string[]): Project => {
  const p = emptyProject('late tram');
  return { ...p, tracks: p.tracks.map((t, i) => i === 0 ? { ...t, instrument: dev('a', 'keys'), effects: kinds.map((k, j) => dev('e' + j, k)) } : t) };
};
const sources = (): ProjectSources => ({
  loadModule: async k => MODS[k] ?? null, getSample: async () => null, sampleInfo: async () => null,
  userPresets: k => k.startsWith('sha256:') ? { WARM: { drive: 0.4 } } : {},
});
const assetsOf = async (...kinds: string[]) => projectAssets(await projectInput(songWith(...kinds), 'tram', sources()));
const moduleOf = (assets: Asset[]) => assets.find(a => a.kind === 'module' && !a.builtIn && !a.fromOthers)!;
const presetOf = (assets: Asset[]) => assets.find(a => a.kind === 'preset')!;
const dTag = (a: Asset, owner: string) => a.build(owner, 1_800_000_000).map(e => e.tags.find(t => t[0] === 'd')![1]);
const published = (a: Asset, owner: string): LedgerRecord => {
  const ev = a.build(owner, 1_800_000_000).at(-1)!;
  return { coordinate: ev.kind + ':' + owner + ':' + ev.tags.find(t => t[0] === 'd')![1], eventId: 'e', contentHash: a.contentHash,
    publishedAt: 1, relays: { 'wss://r/': { status: 'accepted' } }, servers: {}, ignored: [] };
};

describe('module lineage keys', () => {
  it('a published module that is then patched shows MODIFIED, under the same key and coordinate', async () => {
    const { pubkey } = fakeSigner();
    const v1 = moduleOf(await assetsOf(K1));
    const ledger: LedgerState = { [v1.key]: published(v1, pubkey) };
    expect(assetState(v1, ledger)).toBe('published');
    expect(moduleState(K1, ledger)).toBe('published');

    const v2 = moduleOf(await assetsOf(K2));
    expect(v2.key).toBe(v1.key);
    expect(dTag(v2, pubkey)).toEqual(dTag(v1, pubkey));
    expect(v2.contentHash).not.toBe(v1.contentHash);
    expect(assetState(v2, ledger)).toBe('modified');
    expect(wouldSend(v2, ledger)).toBe(true);
    expect(moduleState(K2, ledger, undefined, [K1])).toBe('modified');
    // Two patches on: still the same lineage.
    expect(moduleState(K3, ledger, undefined, [K2, K1])).toBe('modified');
    expect(moduleOf(await assetsOf(K3)).key).toBe(v1.key);

    // Publishing v2 replaces the record: PUBLISHED again.
    const after = { [v2.key]: published(v2, pubkey) };
    expect(assetState(v2, after)).toBe('published');
    expect(moduleState(K2, after, undefined, [K1])).toBe('published');
  });

  it('presets of a patched module keep their key', async () => {
    const p1 = presetOf(await assetsOf(K1)), p2 = presetOf(await assetsOf(K2));
    expect(p2.key).toBe(p1.key);
    const { pubkey } = fakeSigner();
    expect(dTag(p2, pubkey)).toEqual(dTag(p1, pubkey));
    const ledger = { [p1.key]: published(p1, pubkey) };
    expect(presetState(K1, 'WARM', ledger, undefined, p1.contentHash)).toBe('published');
    // It now names the new version of its module, so it has a change to publish.
    expect(presetState(K1, 'WARM', ledger, undefined, p2.contentHash)).toBe('modified');
  });

  it('reads ledgers written under a version’s own hash (before lineage keys)', async () => {
    const v2 = moduleOf(await assetsOf(K3));
    const legacy: LedgerState = { [assetKey.module(K2.slice(7))]: { ...published(v2, PK), contentHash: K2.slice(7) } };
    expect(assetState(v2, legacy)).toBe('modified');
    expect(moduleState(K3, legacy, undefined, [K2, K1])).toBe('modified');
    expect(moduleState(K2, legacy, undefined, [K1])).toBe('published');
  });

  it('two versions of one lineage in one song stay separate items', async () => {
    const mods = (await assetsOf(K1, K2)).filter(a => a.kind === 'module' && !a.builtIn);
    expect(new Set(mods.map(m => m.key)).size).toBe(2);
  });
});

describe('signed-out glyphs', () => {
  it('built-in and from-others always; own items DRAFT unless an account on this device published them', () => {
    const known = new Set([assetKey.sample('s1'), assetKey.module(K1.slice(7))]);
    expect(signedOutState('built-in', [], known)).toBe('built-in');
    expect(signedOutState('from-others', [], known)).toBe('from-others');
    expect(signedOutState('draft', [assetKey.sample('s2')], known)).toBe('draft');
    expect(signedOutState('draft', [assetKey.sample('s1')], known)).toBeNull();
    expect(signedOutState('draft', moduleKeys(K2, [K1]), known)).toBeNull();
    expect(signedOutState('draft', moduleKeys(K3), known)).toBe('draft');
  });

  it('the ledger keeps a device index of published keys across accounts', async () => {
    const kv = memoryKV();
    expect(await Ledger.deviceKeys(kv)).toEqual(new Set());
    const a = await new Ledger('a', kv).load();
    await a.put(assetKey.sample('s1'), { ...published(moduleOf(await assetsOf(K1)), PK) });
    const b = await new Ledger('b', kv).load();
    await b.put(assetKey.preset('keys', 'WARM'), { ...published(moduleOf(await assetsOf(K1)), PK) });
    expect(await Ledger.deviceKeys(kv)).toEqual(new Set([assetKey.sample('s1'), assetKey.preset('keys', 'WARM')]));
    // An account's older ledger (written before the index) is indexed when it loads.
    const old = memoryKV({ 'nostr-ledger:c': { [assetKey.sample('s9')]: published(moduleOf(await assetsOf(K1)), PK) } });
    await new Ledger('c', old).load();
    expect(await Ledger.deviceKeys(old)).toEqual(new Set([assetKey.sample('s9')]));
  });
});

describe('a preset published with its module', () => {
  it('links the module listing and manifest, keeps its local id, and is found by the module coordinate', async () => {
    const { parseEvent } = await import('@wubl/nostr');
    const signer = fakeSigner();
    const { presetModules } = await import('../src/nostr/discover.ts');
    const { orderAssets } = await import('../src/nostr/assets.ts');
    const assets = await assetsOf(K1);
    const mod = moduleOf(assets), preset = presetOf(assets);
    const PK = signer.pubkey, now = Math.floor(Date.now() / 1000);
    const [manifest, listing] = mod.build(PK, now);
    const coord = (e: typeof manifest) => e.kind + ':' + PK + ':' + e.tags.find(t => t[0] === 'd')![1];
    const ev = preset.build(PK, now)[0];
    const links = ev.tags.filter(t => t[0] === 'a' && t[3] === 'module').map(t => t[1]);
    expect(links).toEqual([coord(listing), coord(manifest)]);
    expect(ev.tags).toContainEqual(['i', 'wubl:' + K1]);
    const before = preset.contentHash;
    expect(presetOf(await assetsOf(K1)).contentHash).toBe(before);
    const { pubkey: _pk, ...unsigned } = ev;
    const found = presetModules(parseEvent(await signer.account.signEvent(unsigned)));
    expect(found.coordinates).toEqual(expect.arrayContaining([coord(listing), coord(manifest)]));
    expect(found.local).toEqual([K1]);
    const order = orderAssets(assets).map(a => a.key);
    expect(order.indexOf(preset.key)).toBeGreaterThan(order.indexOf(mod.key));
  });
});
