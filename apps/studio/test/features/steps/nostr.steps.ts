import { Given, Then, When } from 'quickpickle';
import { expect } from 'vitest';
import type { Asset } from '../../../src/nostr/assets.ts';
import type { LedgerRecord } from '../../../src/nostr/ledger.ts';
import type { Job } from '../../../src/nostr/queue.ts';
import { GLYPH, phaseOf, rollup, stateOf, type ItemState, type StateInput } from '../../../src/nostr/states.ts';
import { memoryKV } from '../../../src/nostr/store.ts';
import {
  fakeBlossom, fakeSigner, harness, testAsset, timeline, until, RELAY_A, RELAY_B, RELAY_C, SERVER_S, SERVER_T, type Harness,
  type RelayBehaviour,
} from '../../nostr/fakes.ts';

/** Scenario state. Everything is in memory: fake relays, fake Blossom servers, a real Signing over a local key. */
interface World {
  input?: StateInput;
  rolled?: { own: ItemState; parts: ItemState[] };
  relays?: string[];
  behaviour?: RelayBehaviour;
  blossom?: ReturnType<typeof fakeBlossom>;
  h?: Harness;
  assets: Asset[];
  job?: Job;
  jobs: Job[];
  down?: boolean;
  signatures?: number;
  signerCalls?: number;
  persisted?: ReturnType<typeof memoryKV>;
  signedJob?: Job;
  unsignedJob?: Job;
  loadFile?: (sha: string) => Promise<Uint8Array | undefined>;
  enqueuedBeforeSigner?: boolean;
  /** The module's older versions (newest first) after a patch. */
  parents?: string[];
  /** The module's address when it was published. */
  moduleAddress?: string;
}
const w = (state: unknown) => {
  const s = state as Partial<World> & Record<string, unknown>;
  s.assets ??= [];
  s.jobs ??= [];
  return s as World;
};
const label = (s: ItemState) => GLYPH[s].label;
const record = (over: Partial<LedgerRecord> = {}): LedgerRecord => ({
  coordinate: 'c', eventId: 'e', contentHash: 'h', publishedAt: 1, ignored: [],
  relays: { [RELAY_A]: { status: 'accepted' }, [RELAY_B]: { status: 'accepted' } },
  servers: { [SERVER_S]: { f: 'uploaded' }, [SERVER_T]: { f: 'uploaded' } }, ...over,
});

// ---- states ---------------------------------------------------------------------------------------

const items: Record<string, StateInput> = {
  'a bundled module': { builtIn: true },
  'a bundled module someone published a preset for': { builtIn: true, record: record() },
  'a module the agent wrote': { localHash: 'h' },
  'it, published, then patched': { localHash: 'patched', record: record() },
  'a sample on 1 of 2 servers': { localHash: 'h', record: record({ servers: { [SERVER_S]: { f: 'uploaded' }, [SERVER_T]: { f: 'failed' } } }) },
  'a sample on 1 of 2 servers whose failure I ignored': { localHash: 'h',
    record: record({ servers: { [SERVER_S]: { f: 'uploaded' }, [SERVER_T]: { f: 'failed' } }, ignored: [SERVER_T] }) },
  'a module loaded by address': { fromOthers: true },
  'a sample on every relay and server': { localHash: 'h', record: record() },
  'a preset no relay accepted': { localHash: 'h', record: record({ relays: { [RELAY_A]: { status: 'rejected' }, [RELAY_B]: { status: 'timeout' } }, servers: {} }) },
  'a sample that reached no server': { localHash: 'h', record: record({ servers: { [SERVER_S]: { f: 'failed' }, [SERVER_T]: { f: 'failed' } } }) },
  'a preset waiting in the queue': { localHash: 'h', job: 'queued' },
  'a preset waiting for my signer': { localHash: 'h', record: record(), job: 'needs-signature' },
  'a preset being sent': { localHash: 'h', job: 'sending' },
};
for (const [phrase, input] of Object.entries(items)) Given(phrase, state => { w(state).input = input; });

Then('its glyph is {}', (state, expected: string) => {
  expect(label(stateOf(w(state).input!))).toBe(expected.trim());
});

Given('a published song whose preset changed', state => {
  w(state).rolled = { own: stateOf({ localHash: 'h', record: record() }),
    parts: [stateOf({ localHash: 'changed', record: record() }), stateOf({ builtIn: true }), stateOf({ localHash: 'h', record: record() })] };
});
Given('a draft song with 2 draft parts and 1 built-in module', state => {
  w(state).rolled = { own: 'draft', parts: ['draft', 'draft', 'built-in'] };
});
Given('a failed song whose preset changed', state => {
  w(state).rolled = { own: stateOf({ localHash: 'h', record: record({ relays: { [RELAY_A]: { status: 'failed' } } }) }), parts: ['modified'] };
});
Then('the song shows {word} and {string}', (state, glyph: string, chip: string) => {
  const { own, parts } = w(state).rolled!;
  const r = rollup(own, parts.map((s, i) => ({ key: String(i), state: s })));
  expect(label(r.state)).toBe(glyph);
  expect(r.toPublish + ' TO PUBLISH').toBe(chip);
});

// ---- publishing -----------------------------------------------------------------------------------

async function world(state: unknown, extra: Parameters<typeof harness>[0] = {}) {
  const s = w(state);
  s.h ??= await harness({ relays: s.relays, behaviour: s.behaviour ?? (() => s.down ? 'fail' : { ok: true }), blossom: s.blossom,
    ...extra, deps: { ...(s.loadFile ? { loadFile: s.loadFile } : {}), ...extra.deps } });
  return s.h;
}
const sample = () => testAsset('sample', 'sample:dust', ['RIFF dust']);
const preset = () => testAsset('preset', 'preset:keys:WARM');

Given('a song using a new sample and a new preset', state => {
  const parts = [sample(), preset()];
  w(state).assets = [...parts, testAsset('song', 'song:tram', ['{"bpm":82}'], parts.map(p => p.key))];
});
Given('a song using {int} new samples', (state, n: number) => {
  const parts = Array.from({ length: n }, (_, i) => testAsset('sample', 'sample:s' + i, ['RIFF ' + i]));
  w(state).assets = [...parts, testAsset('song', 'song:tram', ['{}'], parts.map(p => p.key))];
});
Given('every relay is down', state => { w(state).down = true; });
Given('relay C answers {string}', (state, message: string) => {
  const s = w(state);
  s.relays = [RELAY_A, RELAY_B, RELAY_C];
  s.behaviour = (_, relay) => relay === RELAY_C ? { ok: false, message } : { ok: true };
});

async function publish(state: unknown, assets: Asset[]) {
  const s = w(state);
  const h = await world(state);
  const job = await h.queue.enqueue({ title: 'publish', projectKey: assets.at(-1)!.key, assets });
  await h.queue.settled(job.id);
  s.job = h.queue.job(job.id)!;
  s.jobs.push(s.job);
  s.signatures = h.signer.signed.length;
}
When('I publish the song', state => publish(state, w(state).assets));
When('I publish a preset', state => { w(state).assets = [preset()]; return publish(state, w(state).assets); });
When('I publish the sample', state => { w(state).assets = [sample()]; return publish(state, w(state).assets); });
When('I publish a song with {int} parts', (state, n: number) => {
  const parts = Array.from({ length: n }, (_, i) => testAsset('preset', 'preset:keys:P' + i));
  w(state).assets = [...parts, testAsset('song', 'song:tram', ['{}'], parts.map(p => p.key))];
  return publish(state, w(state).assets);
});

Then('the sample file is uploaded first', state => {
  const sha = w(state).assets[0]!.files[0]!.sha256;
  const first = timeline.findIndex(t => t.startsWith('send:'));
  expect(timeline.findIndex(t => t.startsWith('upload:' + sha))).toBeGreaterThanOrEqual(0);
  expect(timeline.findIndex(t => t.startsWith('upload:' + sha))).toBeLessThan(first);
});
Then('the song event is sent after both part events', state => {
  const at = (re: RegExp) => timeline.map((t, i) => re.test(t) ? i : -1).filter(i => i >= 0);
  const song = at(/^send:33572:/), parts = at(/^send:3357[15]:/);
  expect(parts).toHaveLength(2 * w(state).job!.relays.length);
  expect(Math.min(...song)).toBeGreaterThan(Math.max(...parts));
});
Then('the {word} is {word}', (state, what: string, glyph: string) => {
  const s = w(state);
  const asset = what === 'song' ? s.assets.at(-1)! : s.assets.find(a => a.kind === what)!;
  const st = stateOf({ localHash: asset.contentHash, record: s.h!.ledger.get(asset.key), job: phaseOf(s.h!.queue.getState(), asset.key) });
  expect(label(st)).toBe(glyph);
});
Then('the preset is PARTIAL, not FAILED', state => {
  const s = w(state);
  expect(s.job!.stage).toBe('partial');
  expect(label(stateOf({ localHash: s.assets[0]!.contentHash, record: s.h!.ledger.get(s.assets[0]!.key) }))).toBe('PARTIAL');
});
Then('IGNORE makes it PUBLISHED with C noted', async state => {
  const s = w(state);
  await s.h!.queue.ignore(s.job!.id);
  const rec = s.h!.ledger.get(s.assets[0]!.key)!;
  expect(label(stateOf({ localHash: s.assets[0]!.contentHash, record: rec }))).toBe('PUBLISHED');
  expect(rec.ignored).toEqual([RELAY_C]);
  expect(rec.relays[RELAY_C]!.message).toBe('blocked: pow of 20 required');
});
Then('I approved once for {int} events and {int} upload permit', (state, events: number, permits: number) => {
  const { prompts, signer } = w(state).h!;
  expect(prompts).toHaveLength(1);
  expect(prompts[0]!.entries).toHaveLength(events);
  expect(prompts[0]!.permit ? 1 : 0).toBe(permits);
  expect(signer.signed).toHaveLength(events + permits);
});
Then('no other signer prompt appeared', state => { expect(w(state).h!.reviews).toBe(0); });
Then('the song event is never sent', state => {
  expect(w(state).h!.relays.sends.some(x => x.event.kind === 33572)).toBe(false);
  expect(w(state).job!.stage).toBe('failed');
});
When('the relays come back and I press RETRY', async state => {
  const s = w(state);
  s.down = false;
  await s.h!.queue.retry(s.job!.id);
  s.job = s.h!.queue.job(s.job!.id);
});
Then('nothing was signed again', state => {
  const s = w(state);
  expect(s.h!.signer.signed).toHaveLength(s.signatures!);
  expect(s.h!.prompts).toHaveLength(1);
});
Then('the second publish has nothing to send', state => {
  const s = w(state);
  expect(s.jobs[1]!.entries).toHaveLength(0);
  expect(s.h!.prompts).toHaveLength(1);
});

// ---- pacing ---------------------------------------------------------------------------------------

Given('a relay that rate-limits after {int} events', async (state, n: number) => {
  const s = w(state);
  s.relays = [RELAY_A];
  // Each burst beyond the limit is refused once with a rate limit, then accepted on retry.
  s.behaviour = (_, __, nth) => nth > n && nth <= n + 3 ? { ok: false, message: 'rate-limited: slow down' } : { ok: true };
  (await world(state)).relays.setDelay(2);
});
Given('a relay that always rate-limits', state => {
  const s = w(state);
  s.relays = [RELAY_A];
  s.behaviour = () => ({ ok: false, message: 'rate-limited: try later' });
});
Then('at most {int} events are in flight to it', (state, n: number) => {
  expect(w(state).h!.relays.peak.get(RELAY_A)).toBeLessThanOrEqual(n);
});
Then('after "rate-limited:" it waits and retries', state => {
  const h = w(state).h!;
  expect(h.clock.sleeps.length).toBeGreaterThan(0);
  expect(h.clock.sleeps.every(ms => [2000, 4000, 8000].includes(ms))).toBe(true);
  expect(h.relays.sends.filter(x => x.message?.startsWith('rate-limited:')).length).toBeGreaterThan(0);
});
Then('every part ends OK on that relay', state => {
  const s = w(state);
  expect(s.job!.stage).toBe('published');
  for (const e of s.job!.entries) expect(e.relays[RELAY_A]!.status).toBe('accepted');
});
Then('it retried after {int}, {int} and {int} seconds', (state, a: number, b: number, c: number) => {
  expect(w(state).h!.clock.sleeps).toEqual([a * 1000, b * 1000, c * 1000]);
  expect(w(state).h!.relays.sends).toHaveLength(4);
});
Given('server S already has the sample', state => {
  const s = w(state);
  s.blossom = fakeBlossom();
  s.blossom.seed(SERVER_S, sample().files[0]!.sha256);
});
Then('no bytes are uploaded to S', state => {
  const b = w(state).blossom!;
  expect(b.puts.filter(p => p.server === SERVER_S)).toHaveLength(0);
  expect(b.heads.some(x => x.server === SERVER_S)).toBe(true);
});
Then('at most {int} uploads were in flight to each server', (state, n: number) => {
  const s = w(state);
  expect(s.job!.stage).toBe('published');
  expect(s.h!.blossom.puts.length).toBe(2 * 7);
  // The pacer is the only path to the network; its peak is what the servers saw.
  for (const server of [SERVER_S, SERVER_T]) expect((s.h!.queue as unknown as { pacer: { stats(t: string): { peak: number } } }).pacer.stats(server).peak).toBeLessThanOrEqual(n);
});

// ---- queue ----------------------------------------------------------------------------------------

Given('my signer is on my phone', async state => {
  const s = w(state);
  s.assets = [preset()];
  const h = await world(state);
  s.signerCalls = 0;
  const sign = h.signer.account.signEvent;
  // A remote signer: every request takes a while to come back.
  h.signer.account.signEvent = async t => { s.signerCalls!++; await new Promise(r => setTimeout(r, 5)); return sign(t); };
});
When('I publish and choose {word}', async (state, choice: string) => {
  const s = w(state);
  const h = s.h!;
  h.setDecision(choice.toLowerCase() as 'later' | 'cancel' | 'sign');
  const job = await h.queue.enqueue({ title: 'WARM', projectKey: s.assets[0]!.key, assets: s.assets });
  s.enqueuedBeforeSigner = s.signerCalls === 0;
  await h.queue.settled(job.id);
  s.job = h.queue.job(job.id);
});
When('I choose SIGN from the queue', async state => {
  const s = w(state);
  s.h!.setDecision('sign');
  await s.h!.queue.start(s.job!.id);
});
Then('the queue shows NEEDS SIGNATURE', state => {
  const s = w(state);
  expect(s.h!.queue.getState().jobs[0]!.stage).toBe('needs-signature');
  expect(label(stateOf({ localHash: s.assets[0]!.contentHash, job: phaseOf(s.h!.queue.getState(), s.assets[0]!.key) }))).toBe('NEEDS SIGNATURE');
});
Then('playback never pauses', state => {
  const s = w(state);
  // Publishing returned control at once and never waited on the signer.
  expect(s.enqueuedBeforeSigner).toBe(true);
  expect(s.signerCalls).toBe(0);
  expect(s.h!.relays.sends).toHaveLength(0);
});
Then('the job is CANCELLED and nothing was sent', state => {
  const s = w(state);
  expect(s.job!.stage).toBe('cancelled');
  expect(s.signerCalls).toBe(0);
  expect(s.h!.relays.sends).toHaveLength(0);
});

Given('{int} signed events are not yet sent', async (state, n: number) => {
  const s = w(state);
  const storage = memoryKV();
  const signer = fakeSigner();
  let pause = () => {};
  const h = await harness({ storage, signer, deps: { prompt: () => { pause(); return 'sign'; } } });
  pause = () => h.queue.pauseAll();
  const parts = Array.from({ length: n - 1 }, (_, i) => testAsset('preset', 'preset:keys:P' + i));
  const song = testAsset('song', 'song:tram', ['{}'], parts.map(p => p.key));
  s.assets = [...parts, song];
  const job = await h.queue.enqueue({ title: 'signed', projectKey: song.key, assets: s.assets });
  await until(() => h.queue.job(job.id)!.entries.every(e => e.signed), 'signatures');
  s.unsignedJob = await h.queue.enqueue({ title: 'unsigned', projectKey: 'preset:other', assets: [testAsset('preset', 'preset:other')], start: false });
  await h.queue.flush();
  s.signedJob = h.queue.job(job.id)!;
  expect(s.signedJob.entries.filter(e => e.signed)).toHaveLength(n);
  expect(h.relays.sends).toHaveLength(0);
  s.persisted = memoryKV(Object.fromEntries(storage.data));
  s.signatures = signer.signed.length;
  s.loadFile = async sha => s.assets.flatMap(a => a.files).find(f => f.sha256 === sha)?.load();
  s.h = undefined;
  (s as unknown as { signer: typeof signer }).signer = signer;
});
When('the studio reloads', async state => {
  const s = w(state);
  const signer = (s as unknown as { signer: ReturnType<typeof fakeSigner> }).signer;
  s.h = await harness({ storage: s.persisted, signer, deps: { loadFile: s.loadFile } });
  await s.h.queue.restore();
  await until(() => !!s.h!.queue.job(s.signedJob!.id) && ['published', 'partial', 'failed'].includes(s.h!.queue.job(s.signedJob!.id)!.stage), 'resume');
});
Then('they are sent without asking again', state => {
  const s = w(state);
  expect(s.h!.queue.job(s.signedJob!.id)!.stage).toBe('published');
  expect(s.h!.prompts).toHaveLength(0);
  expect(s.h!.signer.signed).toHaveLength(s.signatures!);
  const ids = new Set(s.signedJob!.entries.map(e => e.signed!.id));
  expect(new Set(s.h!.relays.sends.map(x => x.event.id))).toEqual(ids);
});
Then('unsigned ones wait for my approval', state => {
  const s = w(state);
  expect(s.h!.queue.job(s.unsignedJob!.id)!.stage).toBe('needs-signature');
  expect(s.h!.relays.sends.some(x => x.event.tags.some(t => t[1] === 'preset-other'))).toBe(false);
});

// A real studio project mapped by project-assets.ts: a module written here, a frozen track's sample, a user preset.
const STUDIO_HTML = '<!doctype html><title>tape</title>';
const STUDIO_PCM = new Float32Array(960).map((_, i) => Math.sin(i * 0.05) * 0.5);
async function studioProject() {
  const [{ emptyProject }, { hex }] = await Promise.all([import('@wubl/engine'), import('../../../src/nostr/assets.ts')]);
  const kind = 'sha256:' + hex(new TextEncoder().encode(STUDIO_HTML));
  const sampleId = 'sha256:' + hex(new Uint8Array(STUDIO_PCM.buffer));
  const p = emptyProject('late tram');
  const tracks = p.tracks.map((t, i) => i === 0 ? { ...t, instrument: { id: 'a', kind: 'keys', params: {} }, effects: [{ id: 'b', kind, params: {} }] }
    : i === 1 ? { ...t, frozen: { sample: sampleId, frames: 480 } } : t);
  return { project: { ...p, tracks }, kind, sampleId };
}
Given('a studio project with a module written here, a sample and a preset', async state => {
  const [{ projectInput }, { projectAssets }] = await Promise.all([import('../../../src/nostr/project-assets.ts'), import('../../../src/nostr/assets.ts')]);
  const { project, kind, sampleId } = await studioProject();
  const input = await projectInput(project as never, 'tram', {
    loadModule: async k => k === kind ? { html: STUDIO_HTML, title: 'Tape' } : null,
    getSample: async id => id === sampleId ? STUDIO_PCM : null,
    sampleInfo: async () => ({ name: 'dust' }),
    userPresets: k => k === 'keys' ? { WARM: { cutoff: 0.3 } } : {},
  });
  w(state).assets = await projectAssets(input);
});
When('I publish the project', state => publish(state, w(state).assets));
Then('the song event links the module, the sample and the preset', state => {
  const s = w(state);
  const song = s.h!.relays.sends.find(x => x.event.kind === 33572)!.event;
  const markers = song.tags.filter(t => t[0] === 'a').map(t => t[3]).sort();
  expect(markers).toEqual(['module', 'preset', 'sample']);
  for (const t of song.tags.filter(t => t[0] === 'a')) expect(s.h!.relays.sends.some(x => x.ok && t[1] === x.event.kind + ':' + x.event.pubkey + ':' + x.event.tags.find(d => d[0] === 'd')![1])).toBe(true);
  expect(song.tags).toContainEqual(['i', 'wubl:device:keys']);
});
Then('each file is uploaded once per server', state => {
  const puts = w(state).h!.blossom.puts.map(p => p.server + ' ' + p.sha);
  expect(puts.length).toBeGreaterThan(0);
  expect(new Set(puts).size).toBe(puts.length);
});
Then('the projects list shows it {word}', async (state, glyph: string) => {
  const { projectState } = await import('../../../src/nostr/derive.ts');
  const s = w(state);
  expect(label(projectState('tram', s.h?.ledger.getState() ?? {}, s.h?.queue.getState()))).toBe(glyph);
});
Then('the module shows {word} wherever it is used', async (state, glyph: string) => {
  const { moduleState } = await import('../../../src/nostr/derive.ts');
  const s = w(state);
  const m = s.assets.find(a => a.kind === 'module' && !a.builtIn)!;
  expect(label(moduleState('sha256:' + m.contentHash, s.h!.ledger.getState(), s.h!.queue.getState(), s.parents ?? []))).toBe(glyph);
});
// A patch is a new version whose parent is the published one (modules.ts lineage).
const PATCHED_HTML = '<!doctype html><title>tape, warmer</title>';
When('I patch the module', async state => {
  const [{ projectInput }, { projectAssets, hex }] = await Promise.all([import('../../../src/nostr/project-assets.ts'), import('../../../src/nostr/assets.ts')]);
  const s = w(state);
  const { project, kind, sampleId } = await studioProject();
  s.moduleAddress = s.h!.ledger.get(s.assets.find(a => a.kind === 'module' && !a.builtIn)!.key)!.coordinate;
  const patched = 'sha256:' + hex(new TextEncoder().encode(PATCHED_HTML));
  const p = { ...project, tracks: project.tracks.map(t => ({ ...t, effects: t.effects.map(e => e.kind === kind ? { ...e, kind: patched } : e) })) };
  const input = await projectInput(p as never, 'tram', {
    loadModule: async k => k === kind ? { html: STUDIO_HTML, title: 'Tape' } : k === patched ? { html: PATCHED_HTML, title: 'Tape', parent: kind } : null,
    getSample: async id => id === sampleId ? STUDIO_PCM : null,
    sampleInfo: async () => ({ name: 'dust' }),
    userPresets: k => k === 'keys' ? { WARM: { cutoff: 0.3 } } : {},
  });
  s.assets = await projectAssets(input);
  s.parents = [kind];
});
Then('publishing it again replaces the same address', async state => {
  const s = w(state);
  const m = s.assets.find(a => a.kind === 'module' && !a.builtIn)!;
  const listing = m.build(s.h!.signer.pubkey, 1_800_000_000).at(-1)!;
  expect(listing.kind + ':' + listing.pubkey + ':' + listing.tags.find(t => t[0] === 'd')![1]).toBe(s.moduleAddress);
});
