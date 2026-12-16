import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, normalizeProject, type DeviceRef, type Project } from '@wubl/engine';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { isZip, localKinds, packSong, unpackSong, type ModuleBytes } from '../src/song-file.ts';

const kindOf = (html: string) => `sha256:${createHash('sha256').update(html, 'utf8').digest('hex')}`;
const synth = '<!doctype html><title>fuzz synth</title><script>/* é ü — a module */</script>';
const fuzz = '<!doctype html><title>fuzz</title><script>/* an effect */</script>';
const SYNTH = kindOf(synth);
const FUZZ = kindOf(fuzz);
const dev = (id: string, kind: string): DeviceRef => ({ id, kind, params: {} });

function song(): Project {
  const p = emptyProject('late tram');
  const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: dev('a', SYNTH), effects: [dev('b', 'reverb')] } : i === 1 ? { ...t, instrument: dev('c', 'drums'), effects: [dev('d', FUZZ)] } : t));
  return { ...p, tracks, masterEffects: [dev('e', FUZZ)] };
}
const store = (): Map<string, ModuleBytes> => new Map([
  [SYNTH, { html: synth, title: 'fuzz synth', source: 'wubl.runDevice({})', at: 5 }],
  [FUZZ, { html: fuzz, title: 'fuzz', parent: SYNTH, note: 'more drive' }],
]);

describe('song files', () => {
  it('finds the modules written here on every chain, once each', () => {
    expect(localKinds(song())).toEqual([SYNTH, FUZZ].sort());
    expect(localKinds(emptyProject())).toEqual([]);
  });

  it('stays a .wubl.json when no module needs to go with it', () => {
    const p = { ...emptyProject('plain'), tracks: emptyProject().tracks.map((t, i) => (i === 0 ? { ...t, instrument: dev('a', 'poly') } : t)) };
    const f = packSong(p, store(), 'plain');
    expect(f.name).toBe('plain.wubl.json');
    expect(isZip(f.bytes)).toBe(false);
    expect(JSON.parse(strFromU8(f.bytes)).name).toBe('plain');
    expect(unpackSong(f.bytes).project.name).toBe('plain');
  });

  it('saves a song with its modules as a .wubl.zip and opens it back', () => {
    const p = song();
    const f = packSong(p, store(), 'late-tram');
    expect(f).toMatchObject({ name: 'late-tram.wubl.zip', type: 'application/zip', modules: 2 });
    expect(isZip(f.bytes)).toBe(true);
    const files = unzipSync(f.bytes);
    expect(Object.keys(files).sort()).toEqual(['modules.json', `modules/${FUZZ.slice(7)}.html`, `modules/${SYNTH.slice(7)}.html`, 'project.json'].sort());
    const back = unpackSong(f.bytes);
    expect(back.project).toEqual(normalizeProject(p));
    expect(back.skipped).toEqual([]);
    expect(back.modules.get(SYNTH)).toEqual(store().get(SYNTH));
    expect(back.modules.get(FUZZ)).toEqual(store().get(FUZZ));
  });

  it('leaves out modules whose bytes are not here, and says so on open', () => {
    const only = new Map([[FUZZ, store().get(FUZZ)!]]);
    const f = packSong(song(), only, 'x');
    expect(f.modules).toBe(1);
    const back = unpackSong(f.bytes);
    expect([...back.modules.keys()]).toEqual([FUZZ]);
    expect(back.skipped).toEqual([SYNTH]);
  });

  it('refuses a module whose bytes do not match its hash', () => {
    const files = unzipSync(packSong(song(), store(), 'x').bytes);
    files[`modules/${SYNTH.slice(7)}.html`] = strToU8('<script>something else</script>');
    expect(() => unpackSong(zipSync(files))).toThrow(/does not match its hash/);
  });

  it('ignores files it does not know and modules the song does not use', () => {
    const files = unzipSync(packSong(song(), store(), 'x').bytes);
    const stray = '<p>not used</p>';
    files[`modules/${kindOf(stray).slice(7)}.html`] = strToU8(stray);
    files['../evil.html'] = strToU8('x');
    const back = unpackSong(zipSync(files));
    expect([...back.modules.keys()].sort()).toEqual([SYNTH, FUZZ].sort());
  });

  it('says what is wrong with a file that is not a song', () => {
    expect(() => unpackSong(strToU8('{"nope":1}'))).toThrow(/not a wubl project/);
    expect(() => unpackSong(strToU8('hello'))).toThrow(/not JSON/);
    expect(() => unpackSong(zipSync({ 'a.txt': strToU8('a') }))).toThrow(/no project.json/);
    expect(() => unpackSong(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).toThrow(/damaged/);
  });
});
