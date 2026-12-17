import { describe, expect, it } from 'vitest';
import {
  availability, file, filePath, fileTag, fileTags, hash, inlineBytes, item, locatorTag, parseEvent, parseFile,
  rawCid, readFiles, readLocator, readPackIndex, validPath, validateUnsigned, verifyFile,
  type FileRef, type Locator,
} from '../src/index.ts';
import { unsigned } from '../src/wire.ts';
import { alice, now } from './fixtures.ts';

const bytes = new Uint8Array([0x00, 0x7f, 0x80, 0xfe, 0xff]);
const binary = file(bytes, { m: 'audio/mpeg', path: 'music/File 1.mp3', alt: 'A loop in A minor',
  urls: ['https://cdn.example/1', 'https://cdn.example/2'], rate: 48000, ch: 2, dur: 0.1 }, true);
const text = file('café 🎼', { m: 'text/plain', path: 'notes.txt' }, true);
const fields = (...files: FileRef[]) => fileTags(files);
const event = (tags: string[][]) => unsigned(alice.pk, 33576, tags, '', now);

describe('file integrity', () => {
  it('round-trips binary RFC 4648, UTF-8 bytes, repeated URLs, spaces and unknown extension keys', () => {
    const tags = fields(binary, text);
    tags[0]!.push('future apple pie', 'url javascript:alert(1)', 'future', '__proto__ x');
    expect(tags).toContainEqual(['inline', binary.x, 'base64', 'AH+A/v8=']);
    const { files, missingInline } = readFiles(event(tags));
    expect(missingInline).toEqual([]);
    expect(files).toEqual([binary, text]);
    expect(inlineBytes(files[0]!)).toEqual(bytes);
    expect(verifyFile(files[1]!, new TextEncoder().encode(text.inline as string))).toBe(true);
    expect(verifyFile({ ...binary, size: 12 }, bytes)).toBe(false);
    expect(filePath({ ...binary, path: undefined })).toBe(binary.x + '.mp3');
    expect(filePath(file('a', { m: 'audio/flac' }))).toBe(hash('a') + '.flac');
    expect(filePath(file('a', { m: 'application/very-long-opaque.subtype' }))).toBe(hash('a') + '.bin');
  });

  it('shares bytes across distinct paths and rejects duplicate paths or contradictory sizes', () => {
    const other = { ...binary, path: 'more/alternate.mp3' };
    const original = fields(binary, other);
    expect(original.filter(t => t[0] === 'x')).toHaveLength(1);
    expect(original.filter(t => t[0] === 'inline')).toHaveLength(1);
    expect(readFiles(event(original)).files.map(f => f.inline)).toEqual([bytes, bytes]);
    for (const path of ['MUSIC/file 1.MP3', 'music', 'music/File 1.mp3/file', undefined]) {
      expect(() => readFiles(event(fields(binary, { ...other, path })))).toThrow();
    }
    expect(() => readFiles(event(fields(binary, { ...other, inline: undefined, size: 500 })))).toThrow('Conflicting');
  });

  it('rejects unsafe paths, reserved sidecars, control characters, non-NFC and oversized segments', () => {
    for (const path of ['', '/absolute', '../file', '.', 'a/./b', 'a//b', 'a/', 'a/..', 'a/../b',
      'C:\\file', 'a\u0000b', 'a:b', 'a|b', 'file.', 'directory /file', 'a*b', 'NUL.txt', 'LPT1',
      'wubl-event.json', 'wubl-events.json/data', 'A.NFO', 'vol001.PAR2', 'e\u0301.txt', 'é'.repeat(128),
      'directory/\ud800', 'ab/'.repeat(1500) + 'tiny.wav']) {
      expect(validPath(path), path).toBe(false);
    }
    expect(validPath('audio/é 1 #%.wav')).toBe(true);
  });

  it('ignores incomplete file tags, never accepts unlisted hashes, ambiguous fields, bad numbers or lossy PCM', () => {
    for (const t of [['file'], ['file', 'x ' + text.x, 'size 5'], ['file', 'm text/plain']])
      expect(parseFile(t)).toBeUndefined();
    const t = fileTag(binary);
    expect(() => readFiles(event([t, ['x', binary.x], ['file']]), false, true)).toThrow('Incomplete');
    expect(() => parseFile([...t, 'size 100'])).toThrow('Duplicate');
    expect(() => readFiles(event([t]))).toThrow('x tags');
    expect(() => readFiles(event([...fields(text), ['x', text.x]]))).toThrow('x tags');
    expect(() => readFiles(event([...fields(text), ['inline', binary.x, 'utf8', '']]))).toThrow('inline');
    for (const bad of [{ pcm: binary.x }, { rate: -1 }, { ch: 0 }, { dur: Infinity }, { size: 2.5 },
      { role: 'Hello' }, { m: 'text/html\nbad' }, { x: 'x' }]) expect(() => parseFile(fileTag({ ...binary, ...bad }))).toThrow();
    expect(parseFile([...t, 'cid bad'])?.cid).toBeUndefined();
  });

  it('removes just the failed inline copy and keeps external retrieval possible', () => {
    for (const [encoding, payload] of [['base64', 'AH+A/v8'], ['unknown', 'hi'], ['base64', '%'], ['utf8', 'nope']]) {
      const t = event([fileTag(binary), ['x', binary.x], ['inline', binary.x, encoding!, payload!]]);
      const parsed = readFiles(t);
      expect(parsed.missingInline).toEqual([binary.x]);
      expect(parsed.files[0]?.inline).toBeUndefined();
      expect(parsed.files[0]?.urls).toEqual(binary.urls);
      expect(() => readFiles(t, false, true)).toThrow('inline');
    }
    expect(() => fields(file('a'.repeat(32769), { m: 'text/plain' }, true))).toThrow();
    expect(() => fields({ ...text, inline: 'other' })).toThrow();
  });

  it('enforces event byte limits including signatures, unpaired surrogates and the pack threshold', () => {
    expect(() => event([['t', '💥'.repeat(16400)]])).toThrow('64 KiB');
    expect(() => event([['t', '\ud800']])).toThrow();
    const members = Array.from({ length: 151 }, (_, i) => file(String(i), { m: 'audio/flac', path: String(i) + '.flac' }));
    expect(readFiles(event(fields(...members.slice(0, 150)))).files).toHaveLength(150);
    expect(() => readFiles(event(fields(...members)))).toThrow('Too many files');
    expect(() => item(alice.pk, { type: 'sample', d: 'x', title: 'X', subtype: 'loop', files: [binary],
      description: 'é'.repeat(32767) })).toThrow();
  });

  it('expands only verified indexes and rejects duplicate member paths and traversal', () => {
    const entries = [{ path: 'a/b.wav', x: hash('a'), size: 1, m: 'audio/wav', dur: 1 }];
    const encoded = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
    const expand = (value: unknown) => {
      const bytes = encoded(value);
      return readPackIndex(file(bytes, { m: 'application/json', role: 'index' }), bytes);
    };
    expect(expand(entries)).toEqual(entries);
    for (const data of [[...entries, ...entries], [{ ...entries[0], path: '../../x' }], {}, ['bad']]) expect(() => expand(data)).toThrow();
    expect(() => readPackIndex({ ...text, role: 'index' }, encoded(entries))).toThrow();
  });
});

describe('availability', () => {
  const x = hash('hello world'), cid = rawCid(x);
  const locators: Locator[] = [
    { transport: 'blossom', uri: 'https://blobs.example' },
    { transport: 'https', uri: 'https://seed.example/music/' },
    { transport: 'ipfs', uri: 'ipfs://' + cid },
    { transport: 'bittorrent', uri: 'magnet:?xt=urn:btmh:1220' + x, torrent: hash('torrent') },
    { transport: 'usenet', uri: 'blossom:' + x + '.nzb?xs=cdn.example', group: 'alt.binaries.music' },
  ];

  it('round-trips five locator shapes, including torrent and usenet attributes, ignoring unknown schemes', () => {
    expect(cid).toBe('bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e');
    for (const l of locators) expect(readLocator(locatorTag(l))).toEqual(l);
    for (const t of [['via', 'future', 'foo'], ['server', 'file:///path'], ['via', 'https', 'https://a.com/file'],
      ['via', 'ipfs', 'ipfs://bad'], ['via', 'bittorrent', 'magnet:?x=bad'], ['via', 'usenet', 'file://x']])
      expect(readLocator(t)).toBeUndefined();
    expect(() => locatorTag({ transport: 'blossom', uri: 'https://u:pass@blobs.example' })).toThrow();
  });

  it('allows independent availability, withdrawal, mapped paths, and NIP-40 expiration', () => {
    const target = '33575:' + alice.pk + ':sample';
    const common = { d: 'ipfs:' + cid, locators: [locators[2]!], hashes: [x], items: [target] };
    const e = availability(alice.pk, { ...common, note: 'pinned', expiration: now + 600,
      files: [{ path: 'other/file.wav', m: 'audio/wav', size: 11, x }] }, now);
    expect(parseEvent(alice.sign(e))).toMatchObject({ key: '33578:' + alice.pk + ':ipfs:' + cid,
      data: { hashes: [x], items: [target], withdrawn: false } });
    expect(parseEvent(alice.sign(availability(alice.pk, { ...common, locators: [], hashes: [] }))).data)
      .toMatchObject({ withdrawn: true });
    expect(() => validateUnsigned(e, now + 601)).toThrow('Expired');
    expect(() => availability(alice.pk, { ...common, locators: [] })).toThrow('locator');
    expect(() => availability(alice.pk, { ...common, hashes: Array.from({ length: 501 }, (_, i) => hash(String(i))) })).toThrow();
  });
});
