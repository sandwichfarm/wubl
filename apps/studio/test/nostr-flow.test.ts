import './nostr/no-network.ts';
import { expect, it } from 'vitest';
import { emptyProject, type DevicePin, type Project } from '@wubl/engine';
import { verifyDevice } from '@wubl/host';
import { hash, kinds, parseEvent, type NostrEvent } from '@wubl/nostr';
import { parseLocalKind } from '../src/module-kind.ts';
import { projectAssets, type Asset, type BundleFile } from '../src/nostr/assets.ts';
import { libraryInput, projectInput, type LocalModuleLike, type ProjectSources } from '../src/nostr/project-assets.ts';
import { moduleKeys, moduleRoot, moduleState, planOf } from '../src/nostr/derive.ts';
import { loadTarget, memberAction, presetModules } from '../src/nostr/discover.ts';
import { typeOf } from '../src/nostr/feed-items.ts';
import { checkModuleTarget, placePublication } from '../src/nostr/publication-target.ts';
import { bytes, fakeBlossom, fakeSigner, harness, RELAY_A, SERVER_S, SERVER_T } from './nostr/fakes.ts';

const html = '<!doctype html><title>Tone</title>';
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
const before = 'sha256:' + hash(html), web = 'flow:' + hash(html), binary = 'wasm:' + hash(wasm);
const drafts: Record<string, LocalModuleLike> = {
  [before]: { title: 'Tone', html },
  [web]: { title: 'Tone', html, source: html, sourceFormat: 'html', protocol: 'flow', parent: before },
  [binary]: { title: 'Tone', wasm, projection: 'wasm', protocol: 'flow', parent: web },
};
const src: ProjectSources = {
  loadModule: async kind => drafts[kind] ?? null, getSample: async () => null, sampleInfo: async () => null,
  userPresets(kind): Record<string, Record<string, number>> { return drafts[kind] ? { CLEAN: { tone: 0.3 } } : {}; },
};
const modules = [before, web, binary];
const lists = { modules, samples: [], presetKinds: modules };
const local = (assets: Asset[], kind: string) => assets.find(a => a.moduleKind === kind)!;
const song = (...devices: { kind: string; pin?: DevicePin }[]): Project => {
  const p = emptyProject('Devices');
  return { ...p, tracks: p.tracks.map((t, i) => i ? t : {
    ...t, effects: devices.map((device, j) => ({ id: 'fx' + j, params: {}, ...device })),
  }) };
};
const contents = (files: BundleFile[], path: string) => {
  const file = files.find(f => f.path === path)!;
  if (!('bytes' in file)) throw new Error('expected a local file');
  return file.bytes;
};
const json = (files: BundleFile[], path: string) => JSON.parse(new TextDecoder().decode(contents(files, path)));

it('retains the original and forks each binding onto its own address, ledger and preset lineage', async () => {
  const assets = await projectAssets(await libraryInput(src, lists));
  const owner = fakeSigner();
  const original = local(assets, before), flow = local(assets, web), compiled = local(assets, binary);
  expect(moduleRoot(web, [before])).toBe(hash(html));
  expect(moduleKeys(web, [before])).toEqual([flow.key]);
  expect(moduleKeys(binary, [web, before])).toEqual([compiled.key]);
  expect(moduleState(web, {}, undefined, [before])).toBe('draft');
  expect(planOf([original, flow, compiled], {}).totals).toMatchObject({ events: 4, files: 2 });
  const historical = original.build(owner.pubkey);
  expect(historical.map(e => e.kind)).toEqual([kinds.manifest, kinds.module]);
  expect(historical[0]!.tags.some(t => t[0] === 'T')).toBe(false);
  const event = flow.build(owner.pubkey)[0]!;
  const license = ['license', 'LicenseRef-All-Rights-Reserved'];
  const topics = [['t', 'wubl'], ['t', 'wubl-effect']];
  expect(placePublication(event, [SERVER_S], false).tags).toEqual([
    ['d', 'flow-tone-' + hash(html).slice(0, 16)], ['x', hash(html)], ['title', 'Tone'],
    ['T', 'flow'], license, ...topics, ['server', SERVER_S],
  ]);
  const file = compiled.build(owner.pubkey)[0]!;
  expect(placePublication(file, [SERVER_S], false).tags).toEqual([
    ['x', hash(wasm)], ['title', 'Tone'], ['m', 'application/wasm'], ['flow', 'wasm/1'],
    ...topics, license, ['url', SERVER_S + '/' + hash(wasm)],
  ]);
  expect(() => checkModuleTarget(flow.key, { ...event, tags: [...event.tags, ['flow', 'wasm/1']] })).toThrow(/ambiguous/);
  expect(() => checkModuleTarget(compiled.key, { ...file, tags: [...file.tags, ['T', 'flow']] })).toThrow(/descriptor/);
  expect(historical[0]!.tags).not.toContainEqual(event.tags.find(t => t[0] === 'd'));
  for (const kind of modules) {
    const preset = assets.find(a => a.key === 'preset:' + kind + ':CLEAN')!;
    expect(preset.dependsOn).toEqual(['module:' + kind]);
    const signed = await owner.account.signEvent(preset.build(owner.pubkey)[0]!);
    expect(presetModules(parseEvent(signed)).local).toEqual([kind]);
  }
});

it('bundles an exact source document once per digest while keeping both bindings and binary bytes', async () => {
  const p = song(...modules.map(kind => ({ kind, pin: parseLocalKind(kind) })));
  const input = await projectInput(p, 'devices', src);
  expect(input.missing).toEqual([]);
  const files = input.song;
  const path = 'modules/' + hash(html) + '.html';
  expect(files.filter(f => f.path === path)).toHaveLength(1);
  expect(contents(files, path)).toEqual(bytes(html));
  expect(contents(files, 'modules/' + hash(wasm) + '.wasm')).toEqual(wasm);
  expect(json(files, 'modules.json')).toEqual({
    [before]: { title: 'Tone' },
    [web]: { title: 'Tone', source: html, sourceFormat: 'html', protocol: 'flow', parent: before },
    [binary]: { title: 'Tone', projection: 'wasm', protocol: 'flow', parent: web },
  });
  const songEvent = (await projectAssets(input)).find(a => a.kind === 'song')!.build(fakeSigner().pubkey)[0]!;
  expect(songEvent.tags).toContainEqual(expect.arrayContaining(['i', 'wubl:' + binary]));
});

async function publish(kind: string) {
  const h = await harness();
  const asset = local(await projectAssets(await libraryInput(src, lists)), kind);
  const job = await h.queue.enqueue({ title: 'Tone', projectKey: 'tone', assets: [asset], start: false });
  await h.queue.start(job.id);
  expect(job.stage, job.error).toBe('published');
  expect(job.entries).toHaveLength(1);
  expect(h.prompts[0]!.entries[0]!.template).toEqual(job.entries[0]!.template);
  return job.entries[0]!.signed!;
}

function addressFor(event: NostrEvent) {
  expect(typeOf(event.kind)).toBe('modules');
  expect(memberAction({ event })).toBe('module');
  const target = loadTarget({ entry: parseEvent(event), source: RELAY_A });
  if (!target.ok) throw new Error(target.reason);
  expect(target.address.startsWith('nevent1')).toBe(true);
  return target.address;
}

it.each([web, binary])('signs, discovers, verifies and restores the exact event for %s offline', async kind => {
  const event = await publish(kind);
  const address = addressFor(event);
  const pin = { ...parseLocalKind(kind)!, eventId: event.id };
  const expected = kind === web ? bytes(html) : wasm;
  const copy = { title: 'Tone', event: { ...event }, blobs: new Map([[pin.hash, expected]]) };
  const result = await verifyDevice(address, copy, pin);
  expect(result).toMatchObject(pin);
  if (result.projection === 'iframe') expect(result.html).toBe(html);
  else {
    expect(result.wasm).toEqual(wasm);
    expect(event.tags).toContainEqual(['url', SERVER_S + '/' + hash(wasm)]);
    expect(event.tags.some(t => t[0] === 'T')).toBe(false);
  }
  const sources: ProjectSources = { ...src, addressCopy: async () => copy };
  const project = (pin: DevicePin) => projectInput(song({ kind: address, pin }), 'tone', sources);
  const input = await project(pin);
  const key = address + '#' + event.id;
  expect(json(input.song, 'addresses.json')).toEqual({ [key]: { title: 'Tone', event: structuredClone(event), blobs: [pin.hash] } });
  expect(contents(input.song, 'blobs/' + pin.hash)).toEqual(expected);
  await expect(project({ ...pin, hash: '0'.repeat(64) })).rejects.toThrow(/saved pin/);
  await expect(project(parseLocalKind(kind)!)).rejects.toThrow(/pin needs an event ID/);
  await expect(projectInput(song({ kind: address }), 'tone', sources)).rejects.toThrow(/missing signed event pin/);
  copy.blobs.set(pin.hash, Uint8Array.of(0));
  await expect(project(pin)).rejects.toThrow(/hash/);
});

it('fails before signing if a stored event no longer identifies its binding or bytes', async () => {
  const h = await harness();
  const asset = local(await projectAssets(await libraryInput(src, lists)), web);
  for (const tag of ['T', 'x']) {
    const job = await h.queue.enqueue({ title: 'Tone', projectKey: 'tone', assets: [asset], start: false });
    job.entries[0]!.template.tags.find(t => t[0] === tag)![1] = tag === 'T' ? 'napplet' : hash('other');
    await h.queue.start(job.id);
    expect(job.stage).toBe('failed');
    expect(job.error).toMatch(/binding|upload/);
  }
  expect(h.prompts).toEqual([]);
  expect(h.signer.signed).toEqual([]);
  expect(h.relays.sends).toEqual([]);
});

it('blocks delivery until the exact signed Wasm URL has the file, including on retry', async () => {
  let refuse = true;
  const blossom = fakeBlossom({ refuse: server => refuse && server === SERVER_S ? { status: 403, reason: 'denied' } : undefined });
  const h = await harness({ blossom });
  const asset = local(await projectAssets(await libraryInput(src, lists)), binary);
  const job = await h.queue.enqueue({ title: 'Tone', projectKey: 'tone', assets: [asset], start: false });
  await h.queue.start(job.id);
  expect(job.stage).toBe('failed');
  expect(h.relays.sends).toEqual([]);
  expect(blossom.blobs.get(SERVER_T)?.has(hash(wasm))).toBe(true);
  expect(job.error).toMatch(/server named in the signed module/);
  const approved = job.entries[0]!.signed;
  refuse = false;
  h.queue.retry(job.id);
  await h.queue.settled(job.id);
  expect(job.stage).toBe('published');
  expect(h.relays.sends[0]!.event).toEqual(approved);
});

it('rejects mismatched drafts and never falls back to another projection', async () => {
  const invalid = { ...src, loadModule: async () => drafts[before]! };
  await expect(libraryInput(invalid, lists)).rejects.toThrow(/bytes or binding/);
  const owner = fakeSigner().pubkey;
  const library = await libraryInput(src, lists);
  const compiled = local(await projectAssets(library), binary).build(owner)[0]!;
  expect(() => placePublication(compiled, [], false)).toThrow(/server/);
  expect(() => checkModuleTarget('module:' + web, compiled)).toThrow(/binding/);
  for (const kind of [web, binary]) {
    const draft = library.modules!.find(m => m.source === 'local' && m.protocol === 'flow' && m.sha === parseLocalKind(kind)!.hash);
    if (!draft || draft.source !== 'local') throw new Error('missing draft');
    const changed = await projectAssets({ ...library, modules: [{ ...draft, protocol: 'napplet' }] });
    expect(() => changed[0]!.build(owner)).toThrow(/protocol|inconsistent/);
  }
});

it('rechecks the signed file and its approved template before retrying a stored publication', async () => {
  const h = await harness({ behaviour: () => 'fail' });
  const asset = local(await projectAssets(await libraryInput(src, lists)), binary);
  const job = await h.queue.enqueue({ title: 'Tone', projectKey: 'tone', assets: [asset], start: false });
  await h.queue.start(job.id);
  const entry = job.entries[0]!, count = h.relays.sends.length;
  expect(entry.signed).toBeDefined();
  entry.template.content = 'A different review';
  h.queue.retry(job.id);
  await h.queue.settled(job.id);
  expect(job.error).toMatch(/reviewed template/);
  entry.signed = { ...entry.signed!, content: entry.template.content };
  h.queue.retry(job.id);
  await h.queue.settled(job.id);
  expect(job.error).toMatch(/signature/i);
  expect(h.relays.sends).toHaveLength(count);
});

it('protects the fresh Web fork coordinate even after title truncation and queue restoration', async () => {
  const sources = { ...src, loadModule: async () => ({ ...drafts[web]!, title: 'Tone'.repeat(60) }) };
  const assets = await projectAssets(await libraryInput(sources, { ...lists, modules: [web] }));
  const h = await harness();
  const job = await h.queue.enqueue({ title: 'Tone', projectKey: 'tone', assets: [local(assets, web)], start: false });
  const d = job.entries[0]!.template.tags.find(t => t[0] === 'd')!;
  expect(d[1]).toHaveLength(64);
  expect(d[1]!.endsWith(hash(html).slice(0, 16))).toBe(true);
  d[1] = 'tone-' + hash(html).slice(0, 8);
  await h.queue.start(job.id);
  expect(job.error).toMatch(/fork address/);
  expect(h.signer.signed).toEqual([]);
  expect(h.relays.sends).toEqual([]);
});

it.each([5129, 15129])('addresses Web publication %s from a pack by its authenticated event', async kind => {
  const author = fakeSigner();
  const event = await author.account.signEvent({
    kind, created_at: Math.floor(Date.now() / 1000), content: 'Tone',
    tags: [['x', hash(html)], ['t', 'wubl'], ['T', 'flow']],
  });
  const result = await verifyDevice(addressFor(event), { event, blobs: new Map([[hash(html), bytes(html)]]) });
  expect(result).toMatchObject({ eventId: event.id, protocol: 'flow', projection: 'iframe', html });
});
