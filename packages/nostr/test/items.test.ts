import { createHash } from 'node:crypto';
import { verifyEvent } from 'nostr-tools/pure';
import { describe, expect, it } from 'vitest';
import {
  adaptPreset, Catalog, file, fileTags, hash, interfaceHash, item, kinds, measuredFacets, parseEvent, parseSidecar, payload,
  supportedImplementations, traitDistance, validateUnsigned, verifyPCM, type Clip, type ItemInput, type Traits,
} from '../src/index.ts';
import { alice, bob, hub, now } from './fixtures.ts';

const author = alice.pk;
const bytes = new Uint8Array([0, 1, 2, 255]);
const html = file('<html></html>', { m: 'text/html', path: 'module/index.html', role: 'module' });
const project = file('{"format":"wubl.project/1"}', { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' });
const audio = file(bytes, { m: 'audio/wav', path: 'sample.wav', role: 'sample', pcm: hash(new Uint8Array(8)), ch: 2, rate: 48000 });
const manifest = '35129:' + author + ':ep';
const listing = '33570:' + author + ':ep';
const repository = '30617:' + author + ':piano-source';
const params = [{ id: 'm', min: -1, max: 1 }, { id: 'freq', min: 20, max: 22050, unit: 'Hz', options: ['A', 'B'] }];
const traits: Traits = {
  format: 'wubl.traits/2', sound_ms: 3870, brightness: 0.41, transient: 0.72, noisiness: 0.12, width: 0.8,
  category: 'keys', category_confidence: 0.95, key: 'A minor', key_confidence: 0.6, bpm: 83.8, bpm_confidence: 0.7,
  root: 57, pitch_confidence: 0.8, vector: [0.1, 0.2],
};
const clip: Clip = { format: 'wubl.clip/1', name: 'Walk', ppq: 960, lengthTicks: 7680,
  notes: [{ tick: 0, dur: 300, vel: 0.9, pitch: 45, fx: [] }], bpm: 84 };
const base = { d: 'keys', title: 'Keys' };
const moduleInput: ItemInput = {
  ...base, d: 'ep', type: 'module', role: 'instrument', license: 'MIT', description: 'Physical model',
  implementations: [{ format: 'nip5d', ref: manifest, relay: hub },
    { format: 'future', ref: 'sha256:' + html.x, properties: ['os linux'] }],
  files: [html], params: interfaceHash(params), protocol: '0.6',
  source: { repository, commit: 'a'.repeat(40), euc: '1'.repeat(40), relay: hub },
  image: { url: 'https://images.example/image.png', x: hash('pic') },
  contributors: [{ pubkey: bob.pk, role: 'musician', relay: hub }], splits: [{ pubkey: author, weight: 3, relay: hub }],
  warning: '', topics: ['Latin', 'latin'], external: ['isrc:12345'], publishedAt: now,
};
const presetInput: ItemInput = {
  ...base, type: 'preset', role: 'instrument', params: interfaceHash(params),
  preset: { format: 'wubl.preset/1', module: listing, params: { m: 0.5, freq: 20, old: 1 }, note: 'warm' },
};
const sample: ItemInput = { ...base, type: 'sample', subtype: 'one-shot', files: [audio], license: 'CC0-1.0',
  generated: { provider: 'local', model: 'synth' }, edit: 'cut', root: 57, traits, duration: 4 };
const stem = (part: string, rate = 48000) => file(part, { path: 'stems/' + part + '.flac', m: 'audio/flac', role: 'stem', part, rate, dur: 30 });
const fixtures: ItemInput[] = [
  moduleInput, presetInput,
  { ...base, type: 'song', files: [project, audio], facets: ['sig:4/4', 'bpm:84', 'key:am'],
    links: [{ marker: 'module', target: listing }, { marker: 'prev', target: hash('old') }] },
  { ...base, type: 'stems', files: [stem('drums'), stem('bass')] },
  { ...base, type: 'clip', subtype: 'notes', clip },
  sample,
  { ...base, type: 'pack', subtype: 'sample-pack', members: ['33575:' + author + ':keys', hash('member')] },
  { ...base, type: 'asset', subtype: 'wavetable', files: [{ ...audio, frames: 1, 'frame-size': 2048 }] },
];
function read(input: ItemInput) {
  const event = alice.sign(item(author, input, now));
  const parsed = parseEvent(event);
  if (parsed.data.family !== 'item') throw Error('Expected item');
  return { ...parsed.data, key: parsed.key, event };
}

describe('wubl item schemas', () => {
  it.each(fixtures)('signs and round trips $type offline including the exact coordinate and release id', input => {
    const value = read(input);
    expect(value.type).toBe(input.type);
    expect(value.key).toBe([kinds[input.type], author, input.d].join(':'));
    const expected = createHash('sha256').update(value.key).digest('hex').slice(0, 12);
    expect(value.facets).toContain('rid:' + expected);
    expect(value.rid).toBe(expected);
    expect(value.topics).toEqual(expect.arrayContaining(['wubl', 'wubl-' + input.type]));
    const sidecar = JSON.stringify(value.event);
    expect(verifyEvent(JSON.parse(sidecar))).toBe(true);
    expect(parseSidecar(sidecar, { coordinate: value.key, id: value.event.id }).event.id).toBe(value.event.id);
    expect(() => parseSidecar(sidecar, { coordinate: value.key + 'x' })).toThrow();
    expect(() => parseSidecar(sidecar, { id: hash('different') })).toThrow();
    expect(JSON.parse(sidecar).tags.filter((t: string[]) => t[0] === 'x')).toHaveLength(new Set(value.files.map(f => f.x)).size);
  });

  it('distinguishes author listings, third-party and unsupported implementations and NIP-34 links', () => {
    const mod = read(moduleInput);
    expect(mod.firstParty).toBe(true);
    expect(supportedImplementations(mod.implementations)).toEqual([{ format: 'nip5d', ref: manifest, relay: hub, properties: [] }]);
    expect(mod.implementations[1]!.properties).toEqual(['os linux']);
    expect(mod.links.find(l => l.marker === 'repo')?.target).toBe(repository);
    expect(mod.source).toMatch(/^nostr:\/\/naddr1/);
    expect(mod.splits).toEqual([{ pubkey: author, weight: 3, relay: hub }]);
    expect(mod.topics.filter(t => t === 'latin')).toHaveLength(1);
    expect(mod.warning).toBe('');
    expect(mod.facets).toContain('license:mit');
    const foreign = { ...moduleInput, implementations: [{ format: 'nip5d', ref: '35129:' + bob.pk + ':synth' }] };
    expect(read(foreign).firstParty).toBe(false);
    expect(read({ ...moduleInput, implementations: [{ format: 'vst3', ref: hash('a build') }] }).firstParty).toBe(false);
    expect(() => read({ ...moduleInput, implementations: [{ format: 'nip5d', ref: listing }] })).toThrow();
    expect(() => read({ ...moduleInput, implementations: [{ format: 'clap', ref: 'sha256:' + hash('unknown') }] })).toThrow();
  });

  it('hashes sorted parameter tuples, independently of defaults and order, and adapts an old preset', () => {
    const id = createHash('sha256').update('[["freq",20,22050,"Hz",2],["m",-1,1,"",0]]').digest('hex');
    expect(interfaceHash(params.slice().reverse())).toBe(id);
    expect(() => interfaceHash([...params, params[0]!])).toThrow('Duplicate');
    expect(() => interfaceHash([{ id: 'bad', min: NaN, max: 1 }])).toThrow();
    const { preset } = read(presetInput);
    expect(adaptPreset(preset!, id, params)).toEqual({ values: { m: 0.5, freq: 20 }, ignored: ['old'], changed: false });
    expect(adaptPreset(preset!, id, [{ id: 'freq', min: 100, max: 1000 }])).toMatchObject({ changed: true, values: { freq: 100 } });
    const builtin = read({ ...presetInput, preset: { ...presetInput.preset, module: 'wubl:device:poly' } });
    expect(builtin.external).toEqual(['wubl:device:poly']);
    expect(builtin.event.tags).toContainEqual(['k', 'wubl:device']);
    expect(() => read({ ...presetInput, preset: { ...presetInput.preset, note: 'x'.repeat(121) } })).toThrow('preset');
  });

  it('verifies PPQ, note values, clip audio links, and leaves engine execution to the host', () => {
    const sound = { ...clip, audio: { sample: audio.pcm! } };
    expect(read({ ...base, type: 'clip', subtype: 'audio', clip: sound, files: [audio] }).clip).toEqual(sound);
    expect(() => read({ ...base, type: 'clip', subtype: 'audio', clip: sound })).toThrow('Missing clip');
    expect(() => read({ ...base, type: 'clip', subtype: 'drums', clip: { ...clip, notes: [{ ...clip.notes[0]!, pitch: 128 }] } })).toThrow();
    expect(() => read({ ...base, type: 'clip', subtype: 'notes', clip: { ...clip, ppq: 480 as 960 } })).toThrow();
    expect(verifyPCM(audio, new Uint8Array(8))).toBe(true);
    expect(verifyPCM(audio, bytes)).toBe(false);
  });

  it('derives traits/2 facets at confidence and bucket boundaries, keeping numbers for similarity', () => {
    const s = read(sample);
    expect(s.traits).toEqual(traits);
    expect(s.facets).toEqual(expect.arrayContaining(['bright:mid', 'tone:tonal', 'attack:hard', 'len:long',
      'width:wide', 'pitch:57', 'key:am', 'bpm:84', 'cat:keys']));
    const uncertain = { ...traits, sound_ms: 249, brightness: 0.32, noisiness: 0.66, transient: 0.33, width: 0,
      category_confidence: 0.2, key_confidence: 0.59, bpm_confidence: 0.69, pitch_confidence: 0.79 };
    expect(measuredFacets(uncertain)).toEqual(['bright:dark', 'attack:medium', 'tone:noisy', 'len:short', 'width:mono']);
    expect(measuredFacets({ ...traits, width: 0.05, sound_ms: 250 })).toContain('len:medium');
    expect(measuredFacets({ ...traits, width: null, sound_ms: 4000 })).toContain('len:very-long');
    expect(traitDistance(traits, uncertain)).toBe(0);
    expect(traitDistance(traits, { ...uncertain, vector: undefined })).toBeGreaterThan(0);
    expect(traitDistance(traits, { ...uncertain, format: 'wubl.traits/3' } as unknown as Traits)).toBeUndefined();
    expect(() => measuredFacets({ ...traits, transient: Infinity })).toThrow();
  });

  it('rejects deeply nested extensions before a signed item can poison the index', () => {
    const catalog = new Catalog();
    const healthy = alice.sample('healthy');
    catalog.ingest(healthy);
    const bad = item(author, { ...base, type: 'clip', subtype: 'notes', clip });
    const json = JSON.stringify(clip).slice(0, -1) + ',"fx":' + '['.repeat(5000) + ']'.repeat(5000) + '}';
    bad.tags = bad.tags.filter(t => !['file', 'inline', 'x'].includes(t[0]!)).concat(fileTags([
      file(json, { path: 'clip.json', m: 'application/vnd.wubl.clip+json' }, true),
    ]));
    expect(() => catalog.ingest(alice.sign(bad))).toThrow('nesting');
    expect(catalog.query([{}]).map(x => x.event.id)).toEqual([healthy.id]);
    catalog.close();
  });

  it('binds license labels and Blossom image hashes to the metadata on a signed item', () => {
    for (const license of [undefined, 'CC-BY-SA-4.0', 'https://example.org/license']) {
      const e = item(author, { ...sample, license });
      e.tags.push(['l', 'license:cc0-1.0', 'wubl']);
      expect(() => parseEvent(alice.sign(e))).toThrow('license');
    }
    const x = hash('pic');
    const url = 'blossom:' + x + '.png?xs=blobs.example';
    expect(read({ ...sample, image: { url, x } }).image).toEqual({ url, x });
    expect(() => read({ ...sample, image: { url, x: hash('other') } })).toThrow('image');
    expect(() => read({ ...sample, image: { url: 'javascript:1', x } })).toThrow('image');
  });

  it('protects conversations by default and enforces per-type requirements', () => {
    const song = { ...base, type: 'song' as const, files: [project, file('[]', { path: 'conversations.json', m: 'application/json' })] };
    expect(() => read(song)).toThrow('explicit');
    expect(read({ ...song, includeConversations: true }).files).toHaveLength(2);
    expect(() => read({ ...song, files: [audio] })).toThrow('project');
    expect(() => read({ ...base, type: 'pack', subtype: 'mixed' })).toThrow('Empty');
    expect(() => read({ ...base, type: 'stems', files: [stem('bass'), stem('snare', 44100)] })).toThrow('Unaligned');
    expect(() => read({ ...base, type: 'asset', subtype: 'wavetable', files: [audio] })).toThrow('wavetable');
    expect(() => read({ ...sample, root: 999 })).toThrow('root');
    expect(() => read({ ...sample, d: 'UPPER' })).toThrow('d tag');
    expect(() => read({ ...sample, facets: ['rid:000000000000'] })).toThrow('release id');
    expect(() => read({ ...sample, facets: ['key:db'] })).toThrow('key');
  });

  it('keeps unknown markers as plain links, unknown future asset names discoverable, and reserved rights implicit', () => {
    const e = item(author, { ...base, type: 'asset', subtype: 'theme', files: [file('{}', { m: 'application/json' })] });
    e.tags.push(['a', manifest, 'wss://bad url', 'future']);
    e.tags.find(t => t[1] === 'type:theme')![1] = 'type:future';
    expect(parseEvent(alice.sign(e)).data).toMatchObject({ links: [{ target: manifest, marker: undefined, relay: undefined }],
      subtype: 'future', license: undefined });
  });

  it('accepts a corrupt inline fallback only as missing bytes, never as a usable preset', () => {
    const template = item(author, presetInput);
    template.tags.find(t => t[0] === 'inline')![3] = '{"module":"fake"}';
    const result = parseEvent(alice.sign(template));
    expect(result.data).toMatchObject({ preset: undefined, missingInline: [expect.stringMatching(/^[a-f0-9]{64}$/)] });
    expect(() => validateUnsigned(template)).toThrow('inline');
    expect(payload(audio)).toBeUndefined();
    expect(() => payload(audio, new Uint8Array(2))).toThrow('Unverified');
  });
});
