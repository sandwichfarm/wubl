/**
 * The open song's mix and stems as publish assets: planned (no files) while the Publish window is open, rendered when
 * PUBLISH is pressed. Loaded with the publishing session (publishing.svelte.ts), so the studio's first load stays light.
 */
import type { Project } from '@wubl/engine';
import type { Asset } from './assets.ts';
import { slug } from './assets.ts';
import { assetKey, type LedgerState } from './ledger.ts';
import type { BlobStore } from './trees.ts';
import { songLicense, songPreview } from './project-assets.ts';
import { mixFiles, sha256Hex } from './mix-files.ts';
import { drawCover } from './cover.ts';
import { mixKey, stemsKey } from './release-keys.ts';
import { mixAsset, partNames, stemsAsset, type MadeFile, type ReleaseInput, type RenderedMix, type RenderedStem } from './release-assets.ts';
import type { ReleaseAudio as Session, RenderedFiles } from './release-audio.svelte.ts';

/** What the plan reads of the Publish window's audio state (release-audio.svelte.ts). */
export type ReleaseAudio = Pick<Session, 'choice' | 'attached' | 'progress' | 'renderer' | 'projectId' | 'stemTracks' | 'render'>;

export interface Who { artist: string; servers(): readonly string[]; defaultLicense?: string }

function inputOf(audio: ReleaseAudio, song: Asset, who: Who): ReleaseInput | null {
  const p = audio.renderer?.project();
  if (!p) return null;
  const facets = songPreview(p, 0, 0).facets.filter(f => /^(bpm|key):/.test(f));
  return { projectId: audio.projectId, songD: slug(audio.projectId), songHash: song.contentHash, title: p.name || 'untitled', license: songLicense(p, who.defaultLicense),
    artist: p.meta?.authors?.[0] || who.artist, ...(p.meta?.about ? { about: p.meta.about } : {}), topics: p.meta?.tags ?? [], facets, servers: who.servers };
}
const partsOf = (audio: ReleaseAudio) => { const t = audio.stemTracks; return partNames(t.map(s => s.name)).map((part, i) => ({ part, track: t[i]!.track })); };

/** The song's assets with its mix and stems as chosen, not yet rendered. A song that is not public gets neither. */
export function planAudio(audio: ReleaseAudio, assets: Asset[], who: Who): Asset[] {
  const song = assets.find(a => a.kind === 'song');
  const input = song && !song.key.startsWith('unlisted:') && song.key === assetKey.song(audio.projectId) ? inputOf(audio, song, who) : null;
  if (!input) return assets;
  const stems = audio.choice.stems && audio.stemTracks.length > 0;
  return [...assets,
    ...(stems ? [stemsAsset(input, partsOf(audio), { song: true, stems: false })] : []),
    ...(audio.choice.mix ? [mixAsset(input, { render: audio.render, attached: audio.attached }, { song: true, stems })] : [])];
}

/**
 * PUBLISH: one render for the chosen mix and stems, the MP3 encoded in a worker, every file kept in the upload store
 * (a reload can still send it), and the planned assets swapped for rendered ones. The mix and stems link to the song,
 * and the mix to the stems, only when those are out or go in this job.
 */
export interface Prepare { pool: readonly Asset[]; chosen: Asset[]; ledger: LedgerState; store: BlobStore; who: Who }
export async function prepareAudio(audio: ReleaseAudio, { pool, chosen, ledger, store, who }: Prepare): Promise<Asset[]> {
  const mix = chosen.find(a => a.key === mixKey(audio.projectId)), stems = chosen.find(a => a.key === stemsKey(audio.projectId));
  const song = pool.find(a => a.key === assetKey.song(audio.projectId));
  if (!mix && !stems) return chosen;
  const input = song && inputOf(audio, song, who);
  if (!audio.renderer || !input) throw new Error('the song can’t be rendered here');
  const parts = stems ? partsOf(audio) : [];
  const out = (k: string) => chosen.some(a => a.key === k) || !!ledger[k];
  const lineage = { song: out(assetKey.song(audio.projectId)), stems: out(stemsKey(audio.projectId)) };
  audio.progress = { stage: 'rendering', value: 0 };
  try {
    const files = await audio.renderer.render(parts.map(p => p.track), x => { audio.progress = { stage: 'rendering', value: x }; });
    audio.progress = { stage: 'encoding', value: 1 };
    const r = await keep(audio, files, parts, store, mix ? audio.render : []);
    return chosen.map(a => a === mix ? mixAsset(input, { render: audio.render, attached: audio.attached }, lineage, r.mix)
      : a === stems ? stemsAsset(input, parts, { song: lineage.song, stems: false }, r.stems) : a);
  } finally { audio.progress = null; }
}

const made = (sha256: string, bytes: Uint8Array, mime: string, store: BlobStore): MadeFile =>
  ({ sha256, size: bytes.byteLength, mime, load: async () => (await store.get(sha256)) ?? bytes });
async function stored(bytes: Uint8Array, mime: string, store: BlobStore, sha?: string): Promise<MadeFile> {
  const sha256 = sha ?? await sha256Hex(bytes);
  await store.put(sha256, bytes);
  return made(sha256, bytes, mime, store);
}

async function keep(audio: ReleaseAudio, out: RenderedFiles, parts: { part: string; track: number }[], store: BlobStore, render: readonly string[]) {
  const wav = new Uint8Array(await out.mix.arrayBuffer());
  const m = await mixFiles(wav, render.includes('audio/mpeg'));
  const files: MadeFile[] = [];
  if (m.mp3) files.push(await stored(m.mp3.bytes, 'audio/mpeg', store, m.mp3.sha256));
  if (render.includes('audio/wav')) files.push(await stored(wav, 'audio/wav', store, m.wavSha));
  for (const f of audio.attached) await store.put(f.sha256, await f.load());
  const p: Project | undefined = audio.renderer?.project();
  const png = await drawCover(m.peaks, p?.name || 'untitled', p?.meta?.authors?.[0] ?? '');
  const cover = png ? await stored(png, 'image/png', store) : undefined;
  const stems: RenderedStem[] = [];
  for (const part of parts) {
    const blob = out.stems.find(s => s.track === part.track)?.blob;
    if (blob) stems.push({ ...await stored(new Uint8Array(await blob.arrayBuffer()), 'audio/wav', store), part: part.part, seconds: m.seconds });
  }
  const mix: RenderedMix = { seconds: m.seconds, files, peaks: m.wave, ...(cover ? { cover } : {}) };
  return { mix, stems };
}
