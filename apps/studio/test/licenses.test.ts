import './nostr/no-network.ts';
import { describe, expect, it } from 'vitest';
import { cleanLicense, emptyProject, normalizeMeta, SAMPLE_RATE, encodeWav } from '@wubl/engine';
import { validateUnsigned, type UnsignedEvent } from '@wubl/nostr';
import { ALL_RIGHTS_RESERVED, ccTerms, copyrightNotice, licenseId, licenseMatches, licenseOf, sampleLicense, SHORTLIST, termsLine } from '../src/licenses/catalogue.ts';
import { originRule, restrictive } from '../src/licenses/rules.ts';
import { everyLicense, searchLicenses } from '../src/licenses/spdx.ts';
import { licensedWav } from '../src/licenses/wav.ts';
import { contentHash, projectAssets, underLicense, type ProjectAssetsInput } from '../src/nostr/assets.ts';
import { originOf } from '../src/nostr/open.ts';
import { stampLicense, stampOrigin, withInfo } from '../src/project-info.ts';
import { validate } from '../src/settings/registry.ts';
import { SHARING } from '../src/settings/sections/sharing.ts';
import { wavPcm } from '../src/song-file.ts';
import spdx from '../src/licenses/spdx.json';
import { bytes, fakeSigner } from './nostr/fakes.ts';

const THEM = 'b'.repeat(64);
const SONG = `33572:${THEM}:tram`;

describe('licence catalogue', () => {
  it('distinguishes a custom URL from a long-tail SPDX id and matches older sample labels', () => {
    const url = 'https://example.test/terms/loops';
    expect(licenseOf(url)).toMatchObject({ short: 'custom licence', url });
    expect(licenseOf('Zlib')).toMatchObject({ short: 'Zlib', url: 'https://spdx.org/licenses/Zlib.html' });
    expect(licenseMatches(' CC-BY ', 'cc-by-4.0')).toBe(true);
    expect(licenseMatches('cc-by-nc', 'CC-BY-4.0')).toBe(false);
    expect(licenseMatches('own', 'royalty-free')).toBe(false);
    expect(licenseMatches(undefined, 'unknown')).toBe(false);
  });

  it('opens with copyright, then the Creative Commons music uses, public domain near the top', () => {
    const ids = SHORTLIST.map((l) => l.id);
    expect(ids[0]).toBe(ALL_RIGHTS_RESERVED);
    expect(ids.slice(1, 7)).toEqual(['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'CC-BY-NC-SA-4.0', 'CC-BY-ND-4.0', 'CC-BY-NC-ND-4.0']);
    for (const id of ['CC0-1.0', 'CC-PDM-1.0', 'Unlicense']) expect(ids.indexOf(id)).toBeLessThan(10);
  });

  it('uses real SPDX ids, each linked to the text SPDX lists for it', () => {
    const listed = new Map((spdx.licenses as [string, string, string][]).map(([id, , url]) => [id, url]));
    for (const l of SHORTLIST.filter((x) => x.id !== ALL_RIGHTS_RESERVED)) {
      expect(listed.has(l.id), l.id).toBe(true);
      expect(l.url, l.id).toMatch(/^https:\/\//);
    }
    // The CC legal code and the Unlicense are where SPDX says they are.
    for (const id of ['CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'Unlicense']) expect(licenseOf(id).url).toBe(listed.get(id));
    expect(licenseOf(ALL_RIGHTS_RESERVED).url).toBeUndefined();
  });

  it('is exhaustive: every SPDX licence, found by words in any order', async () => {
    const all = await everyLicense();
    expect(all.length).toBeGreaterThanOrEqual(700);
    expect(new Set(all.map((l) => l.id)).size).toBe(all.length);
    expect(searchLicenses(all, 'gpl 3.0 later').map((l) => l.id)).toContain('GPL-3.0-or-later');
    expect(searchLicenses(all, 'share alike germany').map((l) => l.id)).toContain('CC-BY-SA-3.0-DE');
    expect(all.every((l) => l.url?.startsWith('https://') || l.id === ALL_RIGHTS_RESERVED)).toBe(true);
  });

  it('reads Creative Commons terms from the id, for every version and port', () => {
    expect(ccTerms('CC-BY-NC-SA-3.0-DE')).toEqual({ derivatives: 'share-alike', commercial: false, attribution: true });
    expect(ccTerms('CC-BY-ND-4.0')).toEqual({ derivatives: 'no', commercial: true, attribution: true });
    expect(ccTerms('CC0-1.0')).toBeUndefined();
    expect(termsLine(licenseOf('CC-BY-NC-4.0'))).toBe('credit · changes ok · non-commercial');
    expect(termsLine(licenseOf('CC0-1.0'))).toBe('anyone may do anything with it');
  });

  it('maps the old sample labels; "own" leaves the song’s licence to apply', () => {
    expect(licenseId('cc-by')).toBe('CC-BY-4.0');
    expect(licenseId('all-rights-reserved')).toBe(ALL_RIGHTS_RESERVED);
    expect(licenseId('own')).toBeUndefined();
    expect(sampleLicense({ license: 'cc0' }, 'CC-BY-4.0')).toBe('CC0-1.0');
    expect(sampleLicense({ license: 'own' }, 'CC-BY-4.0')).toBe('CC-BY-4.0');
    expect(sampleLicense(undefined, 'CC-BY-4.0')).toBe('CC-BY-4.0');
  });
});

describe('licence rules', () => {
  it('asks before publishing under a licence its holder must enforce', () => {
    expect(restrictive(ALL_RIGHTS_RESERVED)).toBe(true);
    expect(restrictive('CC-BY-NC-4.0')).toBe(true);
    expect(restrictive('CC-BY-ND-4.0')).toBe(true);
    expect(restrictive('CC-BY-4.0')).toBe(false);
    expect(restrictive('CC0-1.0')).toBe(false);
  });

  it('limits what a song opened from someone else may be published under', () => {
    const from = (license?: string) => ({ address: SONG, pubkey: THEM, title: 'tram', ...(license ? { license } : {}) });
    expect(originRule(from(), 'a'.repeat(64)).blocked).toMatch(/not publish/); // no licence tag: all rights reserved
    expect(originRule(from('CC-BY-NC-ND-4.0')).blocked).toBeDefined();
    const sa = originRule(from('CC-BY-SA-4.0'));
    expect(sa.lockedTo).toBe('CC-BY-SA-4.0');
    expect([sa.allowed('CC-BY-SA-4.0'), sa.allowed('CC-BY-4.0')]).toEqual([true, false]);
    const nc = originRule(from('CC-BY-NC-4.0'));
    expect([nc.allowed('CC-BY-NC-SA-4.0'), nc.allowed('CC-BY-4.0')]).toEqual([true, false]);
    expect(originRule(from('CC-BY-4.0')).note).toMatch(/credit/);
    // Your own song restricts nothing.
    expect(originRule(from(), THEM)).toEqual({ allowed: expect.any(Function) });
  });
});

const tagsOf = (e: UnsignedEvent, name: string) => e.tags.filter((t) => t[0] === name);

describe('licence on every event', () => {
  const input = (license?: string): ProjectAssetsInput => ({
    projectId: 'tram', title: 'late tram home', ...(license ? { license } : {}), origin: { address: SONG, pubkey: THEM },
    song: [{ path: 'project.json', mime: 'application/vnd.wubl.project+json', role: 'project', bytes: bytes('{}') }],
    modules: [{ source: 'local', sha: 'f'.repeat(64), title: 'Tape', role: 'effect', d: 'tape',
      manifest: (owner) => ({ pubkey: owner, kind: 35129, created_at: 1_800_000_000, content: 'Tape', tags: [['d', 'tape'], ['x', 'f'.repeat(64)], ['title', 'Tape']] }) }],
    samples: [{ id: 'dust', title: 'Dust', bytes: bytes('RIFF') }, { id: 'rain', title: 'Rain', license: 'CC0-1.0', bytes: bytes('RIFF2') }],
    clips: [{ id: 'c1', title: 'Riff', subtype: 'notes', clip: { format: 'wubl.clip/1', name: 'Riff', ppq: 960, lengthTicks: 3840, notes: [], bpm: 82 } }],
    presets: [{ moduleKind: 'keys', name: 'WARM', role: 'instrument', params: 'c'.repeat(64), preset: { format: 'wubl.preset/1', module: 'wubl:device:keys', params: { cutoff: 0.4 } } }],
  });

  it('tags the song, its parts and the module manifest with exactly one licence; a sample keeps its own', async () => {
    const { pubkey } = fakeSigner();
    const events = (await projectAssets(input('CC-BY-SA-4.0'))).flatMap((a) => a.build(pubkey, 1_800_000_000).map((e) => ({ kind: a.kind, title: a.title, e })));
    expect(events.map((x) => x.e.kind).sort()).toEqual([33570, 33571, 33572, 33574, 33575, 33575, 35129]);
    for (const { e, title } of events) {
      expect(tagsOf(e, 'license'), `${e.kind} ${title}`).toEqual([['license', title === 'Rain' ? 'CC0-1.0' : 'CC-BY-SA-4.0']]);
      if (e.kind !== 35129) validateUnsigned(e, 1_800_000_000);
    }
  });

  it('defaults to all rights reserved, written out rather than left absent', async () => {
    const { pubkey } = fakeSigner();
    const song = (await projectAssets(input())).at(-1)!.build(pubkey)[0]!;
    expect(tagsOf(song, 'license')).toEqual([['license', ALL_RIGHTS_RESERVED]]);
    expect(song.tags).toContainEqual(['l', 'license:licenseref-all-rights-reserved', 'wubl']);
  });

  it('links a song opened from someone else back to it and credits its author', async () => {
    const { pubkey } = fakeSigner();
    const song = (await projectAssets(input('CC-BY-4.0'))).at(-1)!.build(pubkey)[0]!;
    expect(song.tags).toContainEqual(['a', SONG, '', 'remix']);
    expect(song.tags).toContainEqual(['p', THEM, '', 'original']);
  });

  it('shows published items as changed when the licence changes; all rights reserved keeps old hashes', async () => {
    expect(underLicense('h', ALL_RIGHTS_RESERVED)).toBe('h');
    expect(underLicense('h', 'CC-BY-4.0')).toBe(contentHash(['h', 'CC-BY-4.0']));
    const a = await projectAssets(input('CC-BY-4.0')), b = await projectAssets(input('CC-BY-NC-4.0'));
    for (const kind of ['module', 'clip', 'preset', 'song'] as const) {
      expect(a.find((x) => x.kind === kind)!.contentHash, kind).not.toBe(b.find((x) => x.kind === kind)!.contentHash);
    }
  });
});

describe('licence in the samples', () => {
  it('writes it to the WAV INFO chunk, after the audio, which readers skip', () => {
    const pcm = new Float32Array([0.5, -0.5, 0.25, -0.25]);
    const bare = encodeWav(pcm, SAMPLE_RATE, 'f32'), wav = licensedWav(pcm, 'CC-BY-4.0');
    const text = new TextDecoder().decode(wav.subarray(bare.length));
    expect(text.startsWith('LIST')).toBe(true);
    expect(text).toContain('INFOICOP');
    expect(text).toContain(copyrightNotice('CC-BY-4.0'));
    expect(copyrightNotice('CC-BY-4.0')).toContain('https://creativecommons.org/licenses/by/4.0/legalcode');
    const riff = new DataView(wav.buffer).getUint32(4, true);
    expect(riff).toBe(wav.length - 8);
    expect(wav.length % 2).toBe(0);
    expect(Array.from(wavPcm(wav) as Float32Array)).toEqual(Array.from(pcm));
    expect(licensedWav(pcm, undefined)).toEqual(bare);
  });
});

describe('licence of a song', () => {
  it('keeps a licence and origin in the project meta, and drops malformed ones', () => {
    const origin = { address: SONG, pubkey: THEM, license: 'CC-BY-SA-4.0', title: 'tram' };
    expect(normalizeMeta({ license: 'CC-BY-4.0', origin })).toEqual({ license: 'CC-BY-4.0', origin });
    expect(normalizeMeta({ license: 'not a licence!', origin: { address: 'x', pubkey: THEM } })).toBeUndefined();
    expect(cleanLicense('https://example.org/my-licence')).toBe('https://example.org/my-licence');
    expect(cleanLicense('http://example.org/x')).toBeUndefined();
  });

  it('stamps the default on a new song, never over its own', () => {
    const p = emptyProject('x');
    expect(stampLicense(p, 'CC0-1.0').meta?.license).toBe('CC0-1.0');
    expect(stampLicense({ ...p, meta: { license: 'MIT' } }, 'CC0-1.0').meta?.license).toBe('MIT');
    expect(withInfo(p, { license: 'bad licence' })).toMatch(/SPDX/);
  });

  it('opened from DISCOVER, keeps the licence its signed event carried (none: all rights reserved)', () => {
    const event = (tags: string[][]) => ({ event: { kind: 33572, pubkey: THEM, tags: [['d', 'tram'], ['title', 'late tram'], ...tags] }, data: { title: 'late tram' } });
    const tagged = originOf(event([['license', 'CC-BY-NC-4.0']]) as never);
    expect(tagged).toEqual({ address: SONG, pubkey: THEM, license: 'CC-BY-NC-4.0', title: 'late tram' });
    const p = { ...emptyProject('x'), meta: { license: 'CC0-1.0' } };
    expect(stampOrigin(p, tagged, ALL_RIGHTS_RESERVED).meta).toMatchObject({ license: 'CC-BY-NC-4.0', origin: tagged });
    expect(stampOrigin(p, originOf(event([]) as never), ALL_RIGHTS_RESERVED).meta?.license).toBe(ALL_RIGHTS_RESERVED);
  });

  it('has a default in SETTINGS › SHARING that only takes licences', () => {
    const s = { id: 'sharing.default_license', name: 'default_license', section: SHARING, def: SHARING.settings.default_license! };
    expect(s.def).toMatchObject({ kind: 'license', default: ALL_RIGHTS_RESERVED, agent: 'read' });
    expect(validate(s, 'CC-BY-4.0')).toBe('CC-BY-4.0');
    expect(() => validate(s, 'cc by please')).toThrow(/licence id/);
  });
});
