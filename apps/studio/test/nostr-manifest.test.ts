import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { verifyDevice } from '@wubl/host';
import { projectAssets } from '../src/nostr/assets.ts';
import { libraryInput, type ProjectSources } from '../src/nostr/project-assets.ts';
import { withServers } from '../src/nostr/queue.ts';
import { harness, SERVER_S } from './nostr/fakes.ts';

const HTML = '<!doctype html><title>wobble</title>';
const SHA = createHash('sha256').update(HTML, 'utf8').digest('hex');
const KIND = 'sha256:' + SHA;
const src = (note?: string): ProjectSources => ({
  loadModule: async k => k === KIND ? { html: HTML, title: 'Wobble', ...(note ? { note } : {}) } : null,
  getSample: async () => null, sampleInfo: async () => null, userPresets: () => ({}), role: () => 'effect',
});
const moduleAsset = async (note?: string) => (await projectAssets(await libraryInput(src(note), { modules: [KIND], samples: [], presetKinds: [] }))).find(a => a.kind === 'module')!;

describe('agent-written module manifests (NIP-5D, kind 35129)', () => {
  it('carry d, one x (index.html), title, the wubl topics and a non-empty description', async () => {
    const [manifest] = (await moduleAsset()).build('ab'.repeat(32));
    expect(manifest!.kind).toBe(35129);
    expect(manifest!.content).toBe('Wobble: a wubl effect module.');
    expect(manifest!.tags).toEqual([['d', expect.any(String)], ['x', SHA], ['title', 'Wobble'], ['license', 'LicenseRef-All-Rights-Reserved'], ['t', 'wubl'], ['t', 'wubl-effect']]);
    const [patched] = (await moduleAsset('louder drift')).build('ab'.repeat(32));
    expect(patched!.content).toBe('Wobble: a wubl effect module.'); // a patch note is not a description
  });

  it('load back through kehto once signed with the job servers', async () => {
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const [template] = (await moduleAsset()).build(pk);
    const signed = finalizeEvent(withServers(template!, ['https://blossom.example', 'https://blossom.example']), sk);
    expect(signed.tags.filter(t => t[0] === 'server')).toEqual([['server', 'https://blossom.example']]);
    const d = signed.tags.find(t => t[0] === 'd')![1]!;
    const address = nip19.naddrEncode({ kind: 35129, pubkey: pk, identifier: d });
    const device = await verifyDevice(address, { event: signed, blobs: new Map([[SHA, new TextEncoder().encode(HTML)]]) });
    expect(device.html).toBe(HTML);
    expect(device.hash).toBe(SHA);
    expect(device.title).toBe('Wobble');
  });

  it('get the job servers as server tags at send time, without changing the content hash', async () => {
    const h = await harness({ deps: { targets: () => ({ relays: [], servers: [SERVER_S] }) } });
    const asset = await moduleAsset();
    const job = await h.queue.enqueue({ title: 't', projectKey: 'library', assets: [asset], start: false });
    const before = h.queue.job(job.id)!.entries.map(e => e.contentHash);
    expect(h.queue.job(job.id)!.entries[0]!.template.tags.some(t => t[0] === 'server')).toBe(false);
    await h.queue.start(job.id);
    const j = h.queue.job(job.id)!;
    expect(j.entries.map(e => e.contentHash)).toEqual(before);
    const manifest = j.entries.find(e => e.template.kind === 35129)!;
    expect(manifest.signed!.tags.filter(t => t[0] === 'server')).toEqual([['server', SERVER_S]]);
    expect(j.entries.find(e => e.template.kind !== 35129)!.template.tags.some(t => t[0] === 'server')).toBe(false);
  });
});
