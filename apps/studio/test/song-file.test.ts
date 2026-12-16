import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, encodeWav, normalizeProject, SAMPLE_RATE, type Clip, type DeviceRef, type Project } from '@wubl/engine';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { newAudioClip } from '../src/audio-clips.ts';
import { addressKinds, isZip, localKinds, needsZip, packSong, songSamples, unpackSong, wavPcm, type AddressCopy, type ModuleBytes, type SampleBytes } from '../src/song-file.ts';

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
    const f = packSong(p, { modules: store() }, 'plain');
    expect(f.name).toBe('plain.wubl.json');
    expect(isZip(f.bytes)).toBe(false);
    expect(JSON.parse(strFromU8(f.bytes)).name).toBe('plain');
    expect(unpackSong(f.bytes).project.name).toBe('plain');
  });

  it('saves a song with its modules as a .wubl.zip and opens it back', () => {
    const p = song();
    const f = packSong(p, { modules: store() }, 'late-tram');
    expect(f).toMatchObject({ name: 'late-tram.wubl.zip', type: 'application/zip', modules: 2, samples: 0 });
    expect(isZip(f.bytes)).toBe(true);
    const files = unzipSync(f.bytes);
    expect(Object.keys(files).sort()).toEqual(['modules.json', `modules/${FUZZ.slice(7)}.html`, `modules/${SYNTH.slice(7)}.html`, 'project.json'].sort());
    const back = unpackSong(f.bytes);
    expect(back.project).toEqual(normalizeProject(p));
    expect(back.skipped).toEqual({ modules: [], samples: [], addresses: [] });
    expect(back.modules.get(SYNTH)).toEqual(store().get(SYNTH));
    expect(back.modules.get(FUZZ)).toEqual(store().get(FUZZ));
  });

  it('leaves out modules whose bytes are not here, and says so on open', () => {
    const only = new Map([[FUZZ, store().get(FUZZ)!]]);
    const f = packSong(song(), { modules: only }, 'x');
    expect(f.modules).toBe(1);
    const back = unpackSong(f.bytes);
    expect([...back.modules.keys()]).toEqual([FUZZ]);
    expect(back.skipped.modules).toEqual([SYNTH]);
  });

  it('refuses a module whose bytes do not match its hash', () => {
    const files = unzipSync(packSong(song(), { modules: store() }, 'x').bytes);
    files[`modules/${SYNTH.slice(7)}.html`] = strToU8('<script>something else</script>');
    expect(() => unpackSong(zipSync(files))).toThrow(/does not match its hash/);
  });

  it('ignores files it does not know and modules the song does not use', () => {
    const files = unzipSync(packSong(song(), { modules: store() }, 'x').bytes);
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

  describe('samples', () => {
    const pcm = (seed: number, frames = 480) => { const x = new Float32Array(frames * 2); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.01 * seed) * 0.5; return x; };
    const idOf = (x: Float32Array) => `sha256:${createHash('sha256').update(new Uint8Array(x.buffer, x.byteOffset, x.byteLength)).digest('hex')}`;
    const KICK = pcm(1), PAD = pcm(2, 960), STRETCH = pcm(3);
    const audioClip = (id: string, sample: string, stretched?: string): Clip => newAudioClip(id, { sample, start: 0, frames: 480, gain: 1, bpm: 120, ...(stretched ? { warp: true, stretched: { sample: stretched, bpm: 120 } } : {}) }, 120, { id });
    function withAudio(): Project {
      const p = emptyProject('dust');
      const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, slots: t.slots.map((c, j) => (j === 0 ? audioClip('k', idOf(KICK), idOf(STRETCH)) : c)) } : i === 1 ? { ...t, frozen: { sample: idOf(PAD), frames: 960 } } : t));
      return { ...p, tracks };
    }
    const samples = (): Map<string, SampleBytes> => new Map([
      [idOf(KICK), { pcm: KICK, name: 'kick', about: { license: 'cc0', tags: ['drum'] } }],
      [idOf(PAD), { pcm: PAD, name: 'pad (frozen)', generated: { origin: 'generated', provider: 'procedural' } }],
      [idOf(STRETCH), { pcm: STRETCH, name: 'stretched kick' }],
    ]);

    it('finds the samples the song plays, without stretched copies', () => {
      expect(songSamples(withAudio())).toEqual([idOf(KICK), idOf(PAD)].sort());
      expect(needsZip(withAudio())).toBe(true);
      expect(needsZip(emptyProject())).toBe(false);
    });

    it('also finds what saved variants use', () => {
      const p = withAudio();
      const variant = { ...song(), name: 'v' };
      const q = { ...emptyProject('host'), context: { variants: [{ id: 'v1', name: 'v', at: 1, project: variant }] } } as unknown as Project;
      expect(localKinds(q)).toEqual([SYNTH, FUZZ].sort());
      const r = { ...emptyProject('host'), context: { variants: [{ id: 'v1', name: 'v', at: 1, project: p }] } } as unknown as Project;
      expect(songSamples(r)).toEqual(songSamples(p));
    });

    it('saves samples as float WAVs with their names, licence and provenance, and opens them back bit for bit', () => {
      const f = packSong(withAudio(), { samples: samples() }, 'dust');
      expect(f).toMatchObject({ name: 'dust.wubl.zip', samples: 2, modules: 0 });
      const files = unzipSync(f.bytes);
      expect(Object.keys(files).sort()).toEqual(['project.json', 'samples.json', `samples/${idOf(KICK).slice(7)}.wav`, `samples/${idOf(PAD).slice(7)}.wav`].sort());
      const back = unpackSong(f.bytes);
      expect(back.skipped.samples).toEqual([]);
      const kick = back.samples.get(idOf(KICK))!;
      expect(kick.name).toBe('kick');
      expect(kick.about).toEqual({ license: 'cc0', tags: ['drum'] });
      expect(Array.from(kick.pcm)).toEqual(Array.from(KICK));
      expect(back.samples.get(idOf(PAD))!.generated).toEqual({ origin: 'generated', provider: 'procedural' });
    });

    it('reads its own WAVs and refuses others', () => {
      expect(Array.from(wavPcm(encodeWav(KICK, SAMPLE_RATE, 'f32')) as Float32Array)).toEqual(Array.from(KICK));
      expect(wavPcm(encodeWav(KICK, SAMPLE_RATE, 's16'))).toMatch(/not 32-bit float/);
      expect(wavPcm(encodeWav(KICK, 44100, 'f32'))).toMatch(/48 kHz/);
      expect(wavPcm(strToU8('hello there'))).toBe('not a WAV');
    });

    it('refuses a sample whose PCM does not match its id', () => {
      const files = unzipSync(packSong(withAudio(), { samples: samples() }, 'x').bytes);
      files[`samples/${idOf(KICK).slice(7)}.wav`] = encodeWav(pcm(9), SAMPLE_RATE, 'f32');
      expect(() => unpackSong(zipSync(files))).toThrow(/does not match its hash/);
    });

    it('says which samples were not in the file', () => {
      const only = new Map([[idOf(PAD), samples().get(idOf(PAD))!]]);
      const back = unpackSong(packSong(withAudio(), { samples: only }, 'x').bytes);
      expect(back.skipped.samples).toEqual([idOf(KICK)]);
      expect([...back.samples.keys()]).toEqual([idOf(PAD)]);
    });
  });

  describe('modules loaded by address', () => {
    const ADDR = 'naddr1qqxnzdesxqmnxvpexqunzvpcqyt8wumn8ghj7un9d3shjtnwdaehgu3wvfskueqzyp3x7tn0wfn';
    const html = strToU8('<!doctype html><title>by address</title>');
    const hex = createHash('sha256').update(html).digest('hex');
    const copy = (): AddressCopy => ({ title: 'GLASS', event: { kind: 35128, pubkey: 'ab', sig: 'cd', tags: [['x', hex, '/index.html']] }, blobs: new Map([[hex, html]]) });
    const p = () => { const q = emptyProject('glass'); return { ...q, tracks: q.tracks.map((t, i) => (i === 0 ? { ...t, instrument: dev('g', ADDR) } : t)) }; };

    it('finds them and carries the signed event with its blobs', () => {
      expect(addressKinds(p())).toEqual([ADDR]);
      const f = packSong(p(), { addresses: new Map([[ADDR, copy()]]) }, 'glass');
      expect(f).toMatchObject({ name: 'glass.wubl.zip', modules: 1 });
      expect(Object.keys(unzipSync(f.bytes)).sort()).toEqual(['addresses.json', `blobs/${hex}`, 'project.json']);
      const back = unpackSong(f.bytes);
      expect(back.addresses.get(ADDR)!.event).toEqual(copy().event);
      expect(strFromU8(back.addresses.get(ADDR)!.blobs.get(hex)!)).toBe(strFromU8(html));
    });

    it('stays JSON with no copy, and refuses a blob that does not match its hash', () => {
      expect(packSong(p(), {}, 'glass').name).toBe('glass.wubl.json');
      const files = unzipSync(packSong(p(), { addresses: new Map([[ADDR, copy()]]) }, 'x').bytes);
      files[`blobs/${hex}`] = strToU8('<script>other</script>');
      expect(() => unpackSong(zipSync(files))).toThrow(/does not match its hash/);
    });

    it('skips a copy without its event', () => {
      const files = unzipSync(packSong(p(), { addresses: new Map([[ADDR, copy()]]) }, 'x').bytes);
      files['addresses.json'] = strToU8(JSON.stringify({ [ADDR]: { title: 'GLASS', blobs: [hex] } }));
      expect(unpackSong(zipSync(files)).skipped.addresses).toEqual([ADDR]);
    });
  });
});
