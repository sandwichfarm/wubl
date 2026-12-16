import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { emptyProject, type DeviceRef, type Project } from '@wubl/engine';
import { strFromU8, unzipSync } from 'fflate';
import { newAudioClip } from '../src/audio-clips.ts';
import { packSong, type ModuleBytes, type SampleBytes } from '../src/song-file.ts';
import type { KV } from '../src/projects.ts';

// The library on an in-memory store, and no downloads: the tool runs as it does in the page.
const kv = vi.hoisted(() => {
  const m = new Map<string, unknown>();
  return {
    m,
    get: async (st: string, k: string) => m.get(`${st}/${k}`),
    put: async (st: string, k: string, v: unknown) => { m.set(`${st}/${k}`, JSON.parse(JSON.stringify(v))); },
    del: async (st: string, k: string) => { m.delete(`${st}/${k}`); },
    keys: async (st: string) => [...m.keys()].filter((k) => k.startsWith(`${st}/`)).map((k) => k.slice(st.length + 1)),
  };
});
const here = vi.hoisted(() => ({ modules: new Map<string, unknown>(), samples: new Map<string, { pcm: Float32Array; name: string }>() }));
vi.mock('../src/persist.ts', async (orig) => ({ ...(await orig<typeof import('../src/persist.ts')>()), idbKV: kv as unknown as KV, downloadBlob: () => {} }));
vi.mock('../src/modules.ts', async (orig) => ({ ...(await orig<typeof import('../src/modules.ts')>()), loadLocalModule: async (k: string) => here.modules.get(k) ?? null }));
vi.mock('../src/samples.ts', async (orig) => ({
  ...(await orig<typeof import('../src/samples.ts')>()),
  getSample: async (id: string) => here.samples.get(id)?.pcm ?? null,
  sampleInfo: async (id: string) => (here.samples.has(id) ? { name: here.samples.get(id)!.name } : null),
}));

const { STUDIO_TOOLS } = await import('../src/agent/tools-studio.ts');
const { library, openId } = await import('../src/library.ts');
const { toBase64 } = await import('../src/agent/bytes.ts');

const tool = STUDIO_TOOLS.find((t) => t.name === 'project')!;
const html = '<!doctype html><title>fuzz</title><script>/* an effect */</script>';
const FUZZ = `sha256:${createHash('sha256').update(html, 'utf8').digest('hex')}`;
const pcm = (() => { const x = new Float32Array(960); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.02) * 0.5; return x; })();
const KICK = `sha256:${createHash('sha256').update(new Uint8Array(pcm.buffer)).digest('hex')}`;
const dev = (id: string, kind: string): DeviceRef => ({ id, kind, params: {} });

function song(): Project {
  const p = emptyProject('late tram');
  const clip = newAudioClip('kick', { sample: KICK, start: 0, frames: 480, gain: 1, bpm: 120 }, 120, { id: 'k' });
  const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: dev('a', 'sampler'), effects: [dev('b', FUZZ)], slots: t.slots.map((c, j) => (j === 0 ? clip : c)) } : t));
  return { ...p, tracks };
}
const zip = () => packSong(song(), {
  modules: new Map<string, ModuleBytes>([[FUZZ, { html, title: 'fuzz', note: 'more drive' }]]),
  samples: new Map<string, SampleBytes>([[KICK, { pcm, name: 'kick', about: { license: 'cc0' } }]]),
}, 'late-tram');

/** The store's side of opening a song: what keepSongParts was handed, and the song on screen. */
function standIn() {
  const s = {
    project: emptyProject('before'),
    kept: { modules: [] as string[], samples: [] as string[] },
    refuse: false,
    replaceProject(p: Project) { s.project = p; },
    async keepSongParts(_p: Project, parts: { modules?: ReadonlyMap<string, unknown>; samples?: ReadonlyMap<string, unknown> }) {
      s.kept = { modules: [...(parts.modules ?? new Map()).keys()], samples: [...(parts.samples ?? new Map()).keys()] };
      return { refused: s.refuse ? ['the sample store is full'] : [] };
    },
  };
  return s;
}
const run = (s: ReturnType<typeof standIn>, a: Record<string, unknown>) => tool.run(s as never, a) as Promise<Record<string, unknown>>;

beforeEach(() => {
  kv.m.clear();
  here.modules.clear();
  here.samples.clear();
  const ls = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) });
});

describe('agent project open', () => {
  it('opens a .wubl.zip from base64, keeping its module and sample, as a new project', async () => {
    const s = standIn();
    const r = await run(s, { action: 'open', data: toBase64(zip().bytes) });
    expect(r).toMatchObject({ ok: true, name: 'late tram', modules: 1, samples: 1, skipped: 0, refused: [] });
    expect(r.note).toBe('opened late tram as a new project with 1 module and 1 sample');
    expect(s.kept).toEqual({ modules: [FUZZ], samples: [KICK] });
    expect(s.project.tracks[0]!.effects[0]!.kind).toBe(FUZZ);
    const list = await library.list();
    expect(list.map((p) => p.name)).toEqual(['late tram']);
    expect(openId()).toBe(list[0]!.id);
  });

  it('takes a data: URL and says what the file did not carry and what the store refused', async () => {
    const s = standIn();
    s.refuse = true;
    const thin = packSong(song(), { samples: new Map([[KICK, { pcm, name: 'kick' }]]) }, 'thin');
    const r = await run(s, { action: 'open', data: `data:application/zip;base64,${toBase64(thin.bytes)}` });
    expect(r).toMatchObject({ ok: true, modules: 0, samples: 0, skipped: 1, refused: ['the sample store is full'] });
  });

  it('a .wubl.json names what it uses that is not on this machine, and not what is', async () => {
    const s = standIn();
    const r = await run(s, { action: 'open', json: JSON.stringify(song()) });
    expect(r).toMatchObject({ modules: 0, samples: 0, skipped: 2 });
    expect(r.note).toBe('opened late tram as a new project · 2 modules or samples it uses are not on this machine');
    here.modules.set(FUZZ, { html, title: 'fuzz' });
    expect(await run(standIn(), { action: 'open', json: JSON.stringify(song()) })).toMatchObject({ skipped: 1 });
  });

  it('still opens json text, as a new project', async () => {
    const s = standIn();
    const r = await run(s, { action: 'open', json: JSON.stringify({ ...emptyProject('plain'), bpm: 97 }) });
    expect(r).toMatchObject({ ok: true, name: 'plain', modules: 0, samples: 0, skipped: 0 });
    expect(s.project.bpm).toBe(97);
    expect((await library.list()).map((p) => p.name)).toEqual(['plain']);
  });

  it('opens a .wubl.json sent as base64', async () => {
    const s = standIn();
    const bytes = new TextEncoder().encode(JSON.stringify(emptyProject('as bytes')));
    expect(await run(s, { action: 'open', data: toBase64(bytes) })).toMatchObject({ ok: true, name: 'as bytes' });
  });

  it('takes exactly one of json, data and url', async () => {
    const s = standIn();
    await expect(run(s, { action: 'open', json: '{}', data: 'UEsDBA==' })).rejects.toThrow(/one of json, data or url, not json and data/);
    await expect(run(s, { action: 'open' })).rejects.toThrow(/needs json .* data .* or url/);
    expect(s.project.name).toBe('before');
  });

  it('says plainly when data is not base64 or not a song', async () => {
    const s = standIn();
    await expect(run(s, { action: 'open', data: 'not base64!' })).rejects.toThrow('data must be the file\'s bytes as base64');
    await expect(run(s, { action: 'open', data: toBase64(new TextEncoder().encode('hello')) })).rejects.toThrow(/not a wubl project/);
    await expect(run(s, { action: 'open', json: '{"nope":1}' })).rejects.toThrow(/not a wubl project/);
    await expect(run(s, { action: 'open', url: 'ftp://example.com/x.wubl.zip' })).rejects.toThrow(/http\(s\)/);
    expect(s.project.name).toBe('before');
    expect(await library.list()).toEqual([]);
  });

  it('opens a song from a url', async () => {
    const s = standIn();
    const f = zip();
    vi.stubGlobal('fetch', async () => new Response(f.bytes as BodyInit, { status: 200 }));
    try {
      expect(await run(s, { action: 'open', url: 'https://example.com/songs/late-tram.wubl.zip' })).toMatchObject({ ok: true, modules: 1, samples: 1 });
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('agent project save', () => {
  it('returns the zip as base64 when asked (with_data), with its counts and the json', async () => {
    here.modules.set(FUZZ, { html, title: 'fuzz' });
    here.samples.set(KICK, { pcm, name: 'kick' });
    const s = standIn();
    s.project = song();
    const r = await run(s, { action: 'save', download: false, with_data: true });
    expect(r).toMatchObject({ ok: true, file: 'late-tram.wubl.zip', modules: 1, samples: 1 });
    expect(JSON.parse(r.json as string).name).toBe('late tram');
    const files = unzipSync(Uint8Array.from(atob(r.data as string), (c) => c.charCodeAt(0)));
    expect(JSON.parse(strFromU8(files['project.json']!)).name).toBe('late tram');
    expect(Object.keys(files)).toContain(`modules/${FUZZ.slice(7)}.html`);
    expect(Object.keys(files)).toContain(`samples/${KICK.slice(7)}.wav`);
    // …and it opens back.
    const t = standIn();
    expect(await run(t, { action: 'open', data: r.data })).toMatchObject({ modules: 1, samples: 1, skipped: 0 });
    expect((await run(s, { action: 'save', download: false, })).data).toBeUndefined();
  });

  it('a .wubl.json comes back as json only, and what is missing is named', async () => {
    const s = standIn();
    s.project = emptyProject('plain');
    const r = await run(s, { action: 'save', download: false });
    expect(r).toMatchObject({ file: 'plain.wubl.json', modules: 0, samples: 0 });
    expect(r.data).toBeUndefined();
    s.project = song();
    const m = await run(s, { action: 'save', download: false });
    expect(m.missing).toEqual([FUZZ, KICK]);
  });
});

describe('dropping a song file on the studio', () => {
  it('tells song files from audio and other files by their bytes', async () => {
    const { isSongFile } = await import('../src/ui/audio-ui.ts');
    const f = (bytes: BlobPart, name: string, type = '') => new File([bytes], name, { type });
    expect(await isSongFile(f(zip().bytes as BlobPart, 'late-tram.wubl.zip'))).toBe(true);
    expect(await isSongFile(f(zip().bytes as BlobPart, 'renamed.bin'))).toBe(true);
    expect(await isSongFile(f(JSON.stringify(emptyProject('x')), 'song.json', 'application/json'))).toBe(true);
    expect(await isSongFile(f('{"not":"a project"}', 'data.json'))).toBe(false);
    expect(await isSongFile(f('{', 'broken.wubl.json'))).toBe(true); // opening then says why it won't
    expect(await isSongFile(f('RIFF....WAVE', 'kick.wav', 'audio/wav'))).toBe(false);
    expect(await isSongFile(f('hello', 'notes.txt'))).toBe(false);
  });

  it('opens the song file and leaves audio to the target', async () => {
    const { dropFiles } = await import('../src/ui/audio-ui.ts');
    const flashes: string[] = [];
    const s = Object.assign(standIn(), { flash: (m: string) => void flashes.push(m) });
    const audio = vi.fn();
    await dropFiles(s as never, [new File(['RIFF'], 'kick.wav', { type: 'audio/wav' })] as never, audio);
    expect(audio).toHaveBeenCalledWith([expect.objectContaining({ name: 'kick.wav' })]);
    audio.mockClear();
    await dropFiles(s as never, [new File(['RIFF'], 'kick.wav', { type: 'audio/wav' }), new File([zip().bytes as BlobPart], 'late-tram.wubl.zip')] as never, audio);
    expect(audio).not.toHaveBeenCalled();
    expect(flashes).toEqual(['opened late tram as a new project with 1 module and 1 sample']);
  });
});
