import './nostr/no-network.ts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  blossomServers, file, hash, item, kinds, parseEvent, type ByteProvider, type FileRef, type NostrClient, type NostrEvent,
} from '@wubl/nostr';
import { emptyClip, emptyProject, encodeWav, type Clip, type Project } from '@wubl/engine';
import { torusBody, torusScene } from '@wubl/device-torus/performance';
import { strToU8, unzipSync } from 'fflate';
import { addClip, addPackSamples, addSample, clipFrom, openSong, packMembers, type ClipStore, type OpenDeps } from '../src/nostr/open.ts';
import { unpackSong } from '../src/song-file.ts';
import { placeAudioClip } from '../src/audio-clips.ts';
import { client, fakeRelays, HUB, now, person } from './nostr/discover-fakes.ts';
import { loadTarget, MAX_PACK_DEPTH, memberAction, nestPack } from '../src/nostr/discover.ts';

const SERVER = 'https://blossom.test';
const alice = person('alice');
const open: NostrClient[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });

const pcmOf = (frames: number) => { const p = new Float32Array(frames * 2); for (let i = 0; i < p.length; i++) p[i] = Math.sin(i / 7) * 0.5; return p; };
const bytesOf = (p: Float32Array) => new Uint8Array(p.buffer, p.byteOffset, p.byteLength);

/** Relays with the given items and alice's Blossom list; a Blossom provider serving `blobs` by hash (never a socket). */
function world(events: NostrEvent[], blobs: Uint8Array[]) {
  const relays = fakeRelays({ [HUB]: [alice.sign(blossomServers(alice.pk, [SERVER], now)), ...events] });
  const c = client(relays.io);
  open.push(c);
  const served = new Map(blobs.map((b) => [`${SERVER}/${hash(b)}`, b]));
  const asked: string[] = [];
  const blossom: ByteProvider = (loc) => { asked.push(loc.uri); return served.get(loc.uri); };
  return { c, asked, served, providers: { blossom } };
}

function sampleItem(d: string, wav: Uint8Array, pcm: Float32Array) {
  return alice.sign(item(alice.pk, { type: 'sample', subtype: 'one-shot', d, title: d.toUpperCase(),
    files: [file(wav, { m: 'audio/wav', path: `${d}.wav`, pcm: hash(bytesOf(pcm)) })] }, now));
}

function fakeStore(project: Project): ClipStore & { edits: number } {
  return {
    track: 0, get project() { return project; }, edits: 0,
    setClip(t, s, clip) { this.edits++; project = { ...project, tracks: project.tracks.map((x, j) => j === t ? { ...x, slots: x.slots.map((c, k) => k === s ? clip : c) } : x) }; },
    edit(fn) { this.edits++; project = fn(project); },
    select() {},
  };
}

describe('indexed sample packs', () => {
  const local = pcmOf(100), remote = pcmOf(200);
  const wav = encodeWav(remote, 48000, 'f32');
  const held = file(encodeWav(local, 48000, 'f32'), { m: 'audio/wav', path: 'kit/local.wav', pcm: hash(bytesOf(local)) });
  const kick = file(wav, { m: 'audio/wav', path: 'kit/kick.wav', pcm: hash(bytesOf(remote)) });

  function pack(entries: FileRef[]) {
    const index = strToU8(JSON.stringify(entries));
    const ev = alice.sign(item(alice.pk, { type: 'pack', subtype: 'sample-pack', d: 'indexed', title: 'Kit',
      files: [file(index, { m: 'application/json', path: 'index.json', role: 'index' })] }, now));
    const { c, asked, served, providers } = world([ev], [index, wav]);
    const added: string[] = [];
    const deps: OpenDeps = { client: c, providers, getSample: async id => id === 'sha256:' + held.pcm ? local : null,
      putSample: async (_pcm, name) => { added.push(name); return { ok: true, id: name }; } };
    return { run: (overrides?: Partial<OpenDeps>) => addPackSamples(parseEvent(ev), { ...deps, ...overrides }), asked, served, added };
  }

  it('reuses verified local PCM and downloads the other sample once across index aliases', async () => {
    const p = pack([held, kick, { ...kick, path: 'other/kick.wav' }]);
    expect(await p.run()).toMatchObject({ ok: true });
    expect(p.added).toEqual(['local', 'kick']);
    expect(p.asked).toHaveLength(2); // index plus kick
    expect(p.asked[1]).toBe(SERVER + '/' + kick.x);
  });

  it('imports nothing if a member fails verification or the index repeats a path', async () => {
    const p = pack([held, kick]);
    p.served.set(SERVER + '/' + kick.x, new Uint8Array(wav.length));
    expect(await p.run()).toMatchObject({ ok: false, text: expect.stringContaining(kick.path!) });
    expect(p.added).toEqual([]);
    const broken = pack([held, { ...kick, path: held.path }]);
    expect(await broken.run()).toMatchObject({ ok: false, text: expect.stringContaining('index') });
    expect(broken.asked).toHaveLength(1);
    expect(broken.added).toEqual([]);
  });

  it('reports the exact partial import when local storage fills after verification', async () => {
    const p = pack([held, kick]);
    const result = await p.run({ putSample: async (_pcm, name) =>
      name === 'kick' ? { ok: false, reason: 'full' } : { ok: true, id: name } });
    expect(result).toEqual({ ok: false, text: 'added 1 of 2 samples: full' });
  });
});

describe('opening what DISCOVER found', () => {
  it('a sample whose Blossom bytes match is decoded, checked against its PCM hash and stored', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32');
    const ev = sampleItem('kick', wav, pcm);
    const w = world([ev], [wav]);
    const put: { name: string; pcm: Float32Array }[] = [];
    const steps: string[] = [];
    const deps: OpenDeps = { client: w.c, providers: w.providers, progress: (t) => steps.push(t),
      putSample: async (p, name) => { put.push({ name, pcm: p }); return { ok: true, id: 'sha256:' + hash(bytesOf(p)) }; } };
    const r = await addSample(parseEvent(ev), deps);
    expect(r).toEqual({ ok: true, text: 'added KICK to your samples' });
    expect(put).toHaveLength(1);
    expect(Array.from(put[0]!.pcm)).toEqual(Array.from(pcm));
    expect(steps[0]).toBe('fetching 1 file · verifying hashes');
    expect(w.asked).toEqual([`${SERVER}/${hash(wav)}`]);
  });

  it('a song whose sample is already here fetches only what is missing, and a wrong held copy is fetched', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32'), id = 'sha256:' + hash(bytesOf(pcm));
    const project = strToU8(JSON.stringify(emptyProject('held')));
    const ev = alice.sign(item(alice.pk, { type: 'song', d: 'held', title: 'Held', files: [
      file(project, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' }),
      file(wav, { m: 'audio/wav', path: `samples/${id.slice(7)}.wav`, pcm: id.slice(7) })] }, now));
    for (const [held, fetched] of [[pcm, false], [pcmOf(479), true], [null, true]] as const) {
      const w = world([ev], [project, wav]);
      const asked: string[] = [];
      let zipped: Record<string, Uint8Array> = {};
      const r = await openSong(parseEvent(ev), { client: w.c, providers: w.providers, getSample: async (s) => { asked.push(s); return held; },
        openSong: async (zip) => { zipped = unzipSync(zip); return 'opened'; } });
      expect(r.ok).toBe(true);
      expect(asked).toEqual([id]);
      expect(w.asked.includes(`${SERVER}/${hash(wav)}`)).toBe(fetched);
      expect(hash(zipped[`samples/${id.slice(7)}.wav`]!)).toBe(hash(wav));
    }
  });

  it('a tampered byte fails, naming the file, and stores nothing', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32');
    const ev = sampleItem('snare', wav, pcm);
    const w = world([ev], []);
    const bad = wav.slice(); bad[100]! ^= 1;
    w.served.set(`${SERVER}/${hash(wav)}`, bad);
    let stored = 0;
    const r = await addSample(parseEvent(ev), { client: w.c, providers: w.providers, putSample: async () => { stored++; return { ok: true, id: 'x' }; } });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/could not fetch snare\.wav/);
    expect(stored).toBe(0);
  });

  it('a decoded PCM that does not match its published PCM hash is refused', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32');
    const ev = alice.sign(item(alice.pk, { type: 'sample', subtype: 'one-shot', d: 'liar', title: 'LIAR',
      files: [file(wav, { m: 'audio/wav', path: 'liar.wav', pcm: 'a'.repeat(64) })] }, now));
    const w = world([ev], [wav]);
    const r = await addSample(parseEvent(ev), { client: w.c, providers: w.providers, putSample: async () => ({ ok: true, id: 'x' }) });
    expect(r).toMatchObject({ ok: false, text: expect.stringMatching(/does not match its published hash/) });
  });

  it('a song zip round-trips into openSongFile with every file at its path', async () => {
    const project = JSON.stringify(emptyProject('tram'));
    const blob = strToU8('blob bytes');
    const files: FileRef[] = [
      file(project, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' }),
      file(blob, { m: 'application/octet-stream', path: `blobs/${hash(blob)}` }),
    ];
    const ev = alice.sign(item(alice.pk, { type: 'song', d: 'tram', title: 'Tram', files }, now));
    const w = world([ev], [strToU8(project), blob]);
    let zipped: Record<string, Uint8Array> = {};
    const r = await openSong(parseEvent(ev), { client: w.c, providers: w.providers,
      openSong: async (zip) => { zipped = unzipSync(zip); return `opened ${unpackSong(zip).project.name} as a new project`; } });
    expect(r).toEqual({ ok: true, text: 'opened tram as a new project' });
    expect(Object.keys(zipped).sort()).toEqual([`blobs/${hash(blob)}`, 'project.json']);
  });

  it('a song with a missing file opens nothing', async () => {
    const project = strToU8(JSON.stringify(emptyProject('x')));
    const ev = alice.sign(item(alice.pk, { type: 'song', d: 'x', title: 'X', files: [file(project, { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' })] }, now));
    const w = world([ev], []);
    let opened = 0;
    const r = await openSong(parseEvent(ev), { client: w.c, providers: w.providers, openSong: async () => { opened++; return ''; } });
    expect(r).toMatchObject({ ok: false, text: expect.stringMatching(/could not fetch project\.json/) });
    expect(opened).toBe(0);
  });

  it('a clip with notes lands in the first empty slot of the selected track, in one edit', async () => {
    const ev = alice.sign(item(alice.pk, { type: 'clip', subtype: 'notes', d: 'riff', title: 'Riff',
      clip: { format: 'wubl.clip/1', ppq: 960, name: 'riff', lengthTicks: 3840, notes: [{ tick: 0, dur: 480, pitch: 60, vel: 0.8 }, { tick: 960, dur: 480, pitch: 64, vel: 0.5 }] } }, now));
    const base = emptyProject('p');
    const taken: Clip = { id: 'c0', name: 'A1', lengthTicks: 3840, notes: [] };
    const store = fakeStore({ ...base, tracks: base.tracks.map((t, i) => i === 0 ? { ...t, slots: t.slots.map((s, j) => j === 0 ? taken : null) } : t) });
    const w = world([ev], []);
    const r = await addClip(parseEvent(ev), { client: w.c, providers: w.providers, store });
    expect(r.ok).toBe(true);
    expect(store.edits).toBe(1);
    const c = store.project.tracks[0]!.slots[1]!;
    expect(c).toMatchObject({ name: 'Riff', lengthTicks: 3840, notes: [{ tick: 0, dur: 480, pitch: 60, vel: 0.8 }, { tick: 960, dur: 480, pitch: 64, vel: 0.5 }] });
    expect(c.id).not.toBe('c0');
    expect(r.text).toBe(`added Riff to ${store.project.tracks[0]!.name} · slot 2`);
  });

  it('keeps the preview grid on Add for an unambiguous supported meter', async () => {
    for (const [facets, expected] of [
      [['sig:3/4'], { beats: 3, unit: 4 }], [['sig:4/4'], undefined], [['sig:7/3'], undefined],
      [['sig:3/4', 'sig:4/4'], undefined],
    ] as const) {
      const ev = alice.sign(item(alice.pk, { type: 'clip', subtype: 'notes', d: 'waltz', title: 'Waltz', facets: [...facets],
        clip: { format: 'wubl.clip/1', ppq: 960, name: 'waltz', lengthTicks: 2880, notes: [] } }, now));
      const store = fakeStore(emptyProject('p')), w = world([ev], []);
      expect(await addClip(parseEvent(ev), { client: w.c, providers: w.providers, store })).toMatchObject({ ok: true });
      expect(store.project.tracks[0]!.slots[0]!.meter).toEqual(expected);
    }
  });

  it('an audio clip brings its verified sample and lands through the sampler rules, in one edit', async () => {
    const pcm = pcmOf(4800), wav = encodeWav(pcm, 48000, 'f32');
    const sample = 'sha256:' + hash(bytesOf(pcm));
    // As assets.ts builds it: the WAV with role 'sample' and `pcm` = the sample id's hex.
    const ev = alice.sign(item(alice.pk, { type: 'clip', subtype: 'audio', d: 'loop', title: 'Loop',
      clip: { format: 'wubl.clip/1', ppq: 960, name: 'loop', lengthTicks: 3840, notes: [{ tick: 0, dur: 3840, pitch: 60, vel: 1 }],
        audio: { sample, start: 0, frames: 4800, gain: 0, bpm: 120 } },
      files: [{ ...file(wav, { m: 'audio/wav', path: 'sample.wav', role: 'sample' }), pcm: hash(bytesOf(pcm)) }] }, now));
    const store = fakeStore(emptyProject('p'));
    const w = world([ev], [wav]);
    const ids: string[] = [];
    const r = await addClip(parseEvent(ev), { client: w.c, providers: w.providers, store, placeAudioClip,
      putSample: async (p) => { const id = 'sha256:' + hash(bytesOf(p)); ids.push(id); return { ok: true, id }; } });
    expect(r.ok, r.text).toBe(true);
    expect(ids).toEqual([sample]);
    expect(store.edits).toBe(1);
    const placed = store.project.tracks.flatMap((t) => t.slots).find((c) => c?.audio);
    expect(placed?.audio).toMatchObject({ sample, start: 0, frames: 4800 });
  });

  it('a refused audio clip placement fetches and stores nothing', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32');
    const sample = 'sha256:' + hash(bytesOf(pcm));
    const ev = alice.sign(item(alice.pk, { type: 'clip', subtype: 'audio', d: 'x', title: 'X',
      clip: { format: 'wubl.clip/1', ppq: 960, name: 'x', lengthTicks: 960, notes: [], audio: { sample, start: 0, frames: 480, gain: 0, bpm: 120 } },
      files: [{ ...file(wav, { m: 'audio/wav', path: 'sample.wav', role: 'sample' }), pcm: hash(bytesOf(pcm)) }] }, now));
    const store = fakeStore(emptyProject('p'));
    const w = world([ev], [wav]);
    let stored = 0;
    const r = await addClip(parseEvent(ev), { client: w.c, providers: w.providers, store, placeAudioClip: () => 'no sampler here',
      putSample: async () => { stored++; return { ok: true, id: sample }; } });
    expect(r).toEqual({ ok: false, text: 'no sampler here' });
    expect(stored + w.asked.length + store.edits).toBe(0);
  });

  it('untrusted clip notes are clamped, and bad ones dropped', () => {
    const c = clipFrom({ lengthTicks: 960, notes: [{ tick: 0, dur: 10, pitch: 300, vel: 9 }, { tick: 2000, dur: 1, pitch: 1, vel: 1 }, { tick: 1, dur: NaN, pitch: 1, vel: 1 }, null] }, 'x');
    expect(c.notes).toEqual([{ tick: 0, dur: 10, pitch: 127, vel: 1 }]);
    expect(() => clipFrom({ lengthTicks: -1, notes: [] }, 'x')).toThrow(/length/);
    expect(() => clipFrom({ lengthTicks: 960, notes: new Array(5000).fill(0) }, 'x')).toThrow(/notes/);
  });

  it('a pack lists its members, and a sample pack adds all its WAVs', async () => {
    const pcm = pcmOf(240), wav = encodeWav(pcm, 48000, 'f32');
    const s = sampleItem('hat', wav, pcm);
    const clip = alice.sign(item(alice.pk, { type: 'clip', subtype: 'notes', d: 'beat', title: 'Beat', clip: { format: 'wubl.clip/1', ppq: 960, name: 'b', lengthTicks: 960, notes: [] } }, now));
    const pack = alice.sign(item(alice.pk, { type: 'pack', subtype: 'sample-pack', d: 'kit', title: 'Kit',
      members: [`${kinds.sample}:${alice.pk}:hat`, `${kinds.clip}:${alice.pk}:beat`, `${kinds.sample}:${alice.pk}:gone`],
      files: [file(wav, { m: 'audio/wav', path: 'hat.wav', pcm: hash(bytesOf(pcm)) })] }, now));
    const w = world([s, clip, pack], [wav]);
    const members = await packMembers(parseEvent(pack), w.c);
    expect(members.map((m) => m.key)).toEqual([`${kinds.sample}:${alice.pk}:hat`, `${kinds.clip}:${alice.pk}:beat`]);
    const names: string[] = [];
    const r = await addPackSamples(parseEvent(pack), { client: w.c, providers: w.providers, putSample: async (_p, n) => { names.push(n); return { ok: true, id: 'x' }; } });
    expect(r).toEqual({ ok: true, text: 'added 1 sample from Kit to your samples' });
    expect(names).toEqual(['hat']);
  });

  it('every member kind maps to its row\'s action: a module loads by address, a preset applies, a nested pack opens', async () => {
    const pcm = pcmOf(240), wav = encodeWav(pcm, 48000, 'f32');
    const s = sampleItem('tick', wav, pcm);
    const verb = alice.sign(item(alice.pk, { type: 'module', d: 'verb', title: 'Verb', role: 'effect',
      implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${alice.pk}:verb` }] }, now));
    const hall = alice.sign(item(alice.pk, { type: 'preset', d: 'hall', title: 'Hall', role: 'effect', params: 'c'.repeat(64),
      preset: { format: 'wubl.preset/1', module: `${kinds.module}:${alice.pk}:verb`, params: { mix: 0.5 } } }, now));
    const inner = alice.sign(item(alice.pk, { type: 'pack', subtype: 'sample-pack', d: 'inner', title: 'Inner', members: [`${kinds.sample}:${alice.pk}:tick`] }, now));
    const outer = alice.sign(item(alice.pk, { type: 'pack', subtype: 'mixed', d: 'outer', title: 'Outer',
      members: [`${kinds.module}:${alice.pk}:verb`, `${kinds.preset}:${alice.pk}:hall`, `${kinds.sample}:${alice.pk}:tick`, `${kinds.pack}:${alice.pk}:inner`] }, now));
    const w = world([s, verb, hall, inner, outer], [wav]);
    const members = await packMembers(parseEvent(outer), w.c);
    expect(members.map((m) => memberAction(m))).toEqual(['module', 'preset', 'sample', 'pack']);
    const t = loadTarget({ entry: members[0]!, source: '' });
    expect(t.ok).toBe(true);
    const nestedMembers = await packMembers(members[3]!, w.c);
    expect(nestedMembers.map((m) => m.key)).toEqual([`${kinds.sample}:${alice.pk}:tick`]);
    expect(memberAction({ event: { ...inner, kind: 1 } })).toBeNull();
  });

  it('a nested pack opens below its parent, never twice in one trail and at most MAX_PACK_DEPTH deep', () => {
    expect(nestPack(['a'], 'b')).toEqual({ ok: true });
    expect(nestPack(['a', 'b'], 'a').ok).toBe(false);
    expect(nestPack(['a'], 'a').ok).toBe(false);
    const deep = Array.from({ length: MAX_PACK_DEPTH + 1 }, (_, i) => `p${i}`);
    expect(nestPack(deep.slice(0, -1), 'z').ok).toBe(true);
    expect(nestPack(deep, 'z')).toEqual({ ok: false, reason: `packs open at most ${MAX_PACK_DEPTH} deep` });
  });
});

describe('importing clip extensions and choosing a destination', () => {
  it('checks a redirected sampler for a free slot again if an edit arrives during download', async () => {
    const pcm = pcmOf(480), wav = encodeWav(pcm, 48000, 'f32');
    const sample = 'sha256:' + hash(bytesOf(pcm));
    const ev = alice.sign(item(alice.pk, { type: 'clip', subtype: 'audio', d: 'hit', title: 'Hit',
      clip: { format: 'wubl.clip/1', ppq: 960, name: 'hit', lengthTicks: 960, notes: [], audio: { sample, start: 0, frames: 480, gain: 0, bpm: 120 } },
      files: [file(wav, { m: 'audio/wav', path: 'hit.wav', role: 'sample', pcm: sample.slice(7) })] }, now));
    const store = fakeStore(emptyProject());
    store.setClip(1, 0, emptyClip('OLD'));
    const result = await addClip(parseEvent(ev), {
      store, client: world([ev], []).c,
      placeAudioClip: (p, _selected, slot, clip) => placeAudioClip(p, 1, slot, clip),
      audio: async () => { store.setClip(1, 1, emptyClip('NEW')); return pcm; },
      putSample: async () => ({ ok: true, id: sample }),
    });
    expect(result.ok).toBe(true);
    expect(store.project.tracks[1]!.slots.slice(0, 3).map(c => c?.name)).toEqual(['OLD', 'NEW', 'Hit']);
    expect(store.project.tracks[0]!.slots[0]).toBeNull();
  });

  it('refuses to edit when recovered clip data disagrees with the signed file', async () => {
    const raw = item(alice.pk, { type: 'clip', subtype: 'notes', d: 'repair', title: 'Riff',
      clip: { id: 'local', name: 'riff', lengthTicks: 960, notes: [] } }, now);
    raw.tags.find(t => t[0] === 'inline')![3] = 'damaged';
    const entry = parseEvent(alice.sign(raw)), store = fakeStore(emptyProject('p'));
    const result = await addClip(entry, { store, client: world([], []).c,
      files: async (_e, [x]) => new Map([[x!, { bytes: strToU8('{}') }]]) });
    expect(result).toMatchObject({ ok: false, text: expect.stringMatching(/clip\.json is invalid/) });
    expect(store.edits).toBe(0);
  });

  it('keeps a detached Torus performance and drops gestures outside the clip', () => {
    const event = { id: 'hit', action: 'spawn', tick: 959, body: torusBody() };
    const torus = { mode: 'reset', initial: torusScene(), events: [event] };
    const source = { lengthTicks: 960, notes: [], torus };
    const saved = clipFrom(source, 'Orbit');
    expect(saved.torus).toEqual(torus);
    event.tick = 960;
    expect(clipFrom(source, 'Orbit').torus).toBeUndefined();
    expect(saved.torus?.events[0]?.tick).toBe(959);
  });
});
