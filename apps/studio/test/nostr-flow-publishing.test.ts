import './nostr/no-network.ts';
import { expect, it, vi } from 'vitest';
import { hash, kinds } from '@wubl/nostr';
import { neventEncode } from 'nostr-tools/nip19';
import { fileRows, matrixOf } from '../src/nostr/derive.ts';
import { type LocalModule, parseLocalKind } from '../src/module-kind.ts';
import { host, installPublishing, pending, publishing, ready } from './nostr/publishing.ts';
import { SERVER_S } from './nostr/fakes.ts';
import fixtures from '../../../rust/verification/tests/flow-publications.json';

const html = '<!doctype html><title>Web</title>';
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
const web = 'flow:' + hash(html), binary = 'wasm:' + hash(wasm);
const drafts: Record<string, LocalModule> = {
  [web]: { title: 'Web', html, protocol: 'flow' },
  [binary]: { title: 'Binary', wasm, protocol: 'flow', projection: 'wasm' },
};
const { event, bytes } = fixtures.find(f => f.name === 'binary')!;
const address = neventEncode({ id: event.id });
const pin = { ...parseLocalKind(binary)!, eventId: event.id };
const loadAddressCopy = vi.fn(async () => ({
  event, title: 'Signed', blobs: new Map([[pin.hash, new Uint8Array(bytes!)]]),
}));

vi.mock('../src/modules.ts', () => ({
  loadLocalModule: async (kind: string) => drafts[kind] ?? null, loadAddressCopy,
}));
vi.mock('../src/samples.ts', () => ({ getSample: async () => null, sampleInfo: async () => null }));
vi.mock('../src/presets.ts', () => ({ userPresets: () => ({}) }));
vi.mock('../src/generated/devices.ts', () => ({ BUNDLED_DEVICES: [{ id: 'keys', role: 'instrument' }] }));
installPublishing({ studioSources: true });

it('shows the signed binding and Wasm URL before asking for signatures and carries the saved event alongside', async () => {
  const effects = [
    { id: 'one', kind: web, pin: parseLocalKind(web), params: {} },
    { id: 'two', kind: binary, pin: parseLocalKind(binary), params: {} },
    { id: 'three', kind: address, pin, params: {} },
  ];
  host.project = { ...host.project, tracks: host.project.tracks.map((t, i) => i ? t : { ...t, effects }) };
  await ready();
  expect(loadAddressCopy).toHaveBeenCalledWith(address, event.id);
  const keys = new Set(['module:' + web, 'module:' + binary]);
  const dry = await publishing.dryRun(keys);
  expect(dry?.events).toHaveLength(2);
  const preview = (kind: number) => dry!.events.find(e => e.template.kind === kind)!.template.tags;
  expect(preview(kinds.manifest)).toContainEqual(['T', 'flow']);
  expect(preview(kinds.manifest)).toContainEqual(['t', 'wubl']);
  expect(preview(kinds.wasm)).toContainEqual(['url', SERVER_S + '/' + hash(wasm)]);
  expect(host.signer.signed).toEqual([]);
  expect(host.blossom.requests).toEqual([]);
  const job = await pending(keys);
  expect(host.signer.signed).toEqual([]);
  expect(matrixOf(job).rows.map(r => r.cells[0]!.tone)).toEqual(['wait', 'wait']);
  expect(fileRows(job).rows.map(r => r.state)).toEqual(['waiting', 'waiting']);
  const run = publishing.sign(job.id);
  await publishing.decide('sign');
  await run;
  expect(job.stage).toBe('published');
  expect(fileRows(job).rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'index.html', state: 'out' }),
    expect.objectContaining({ path: 'module.wasm', state: 'out' }),
  ]));
  for (const { signed } of job.entries) expect(signed!.tags).toEqual(preview(signed!.kind));
});
