/**
 * What a song is to listeners: its MIX (a music track, kind 36787, in a one-track release, kind 34139, the way music
 * stores publish a single) and its STEMS (kind 33573). Both are rendered from the song, so until PUBLISH renders them
 * they are planned with the song's hash and no files (`rendered` absent); DRY RUN shows their events with zero hashes.
 */
import { album, audioFormat, item, kinds, track, type FileRef, type Link, type UnsignedEvent } from '@wubl/nostr';
import type { Asset, AssetFile } from './assets.ts';
import { contentHash, slug, underLicense } from './assets.ts';
import { mixKey, stemsKey } from './release-keys.ts';
import { waveformTag } from './preview-hints.ts';

/** A file PUBLISH has made or was given: hashed, its bytes read again when it is uploaded. */
export interface MadeFile { sha256: string; size: number; mime: string; load(): Promise<Uint8Array> }
/** `peaks` is the rendered mix's waveform hint (preview-hints.ts); every rendition is the same audio. */
export interface RenderedMix { seconds: number; files: MadeFile[]; cover?: MadeFile; peaks?: Uint8Array }
export interface RenderedStem extends MadeFile { part: string; seconds: number }

export interface ReleaseInput {
  projectId: string;
  /** The composition's d tag and content hash: the mix and stems are of this version of the song. */
  songD: string;
  songHash: string;
  title: string;
  artist: string;
  about?: string;
  topics?: readonly string[];
  /** bpm and key labels, as the song carries them. */
  facets?: readonly string[];
  /** The song's licence, tagged on the mix, the single and the stems as on the song. */
  license: string;
  /** The Blossom servers the files go to; URLs name the first. The queue rewrites them for the job's own servers. */
  servers(): readonly string[];
}
export interface MixChoice {
  /** Encodings PUBLISH renders: `audio/mpeg` and/or `audio/wav`. Files the musician attached come on top. */
  render: readonly string[];
  attached: readonly MadeFile[];
}
export interface Lineage { song: boolean; stems: boolean }

const ZERO = '0'.repeat(64);
const EXT: Record<string, string> = { mp3: 'mp3', wav: 'wav', flac: 'flac', ogg: 'ogg', opus: 'opus', m4a: 'm4a', aiff: 'aiff', webm: 'webm' };
const ext = (mime: string) => EXT[audioFormat(mime)] ?? 'bin';
/** Players differ, so the track's `url` is the most widely playable file; the rest are `imeta` renditions. */
const PLAYABLE = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'flac', 'wav', 'aiff'];
const rank = (f: MadeFile) => { const i = PLAYABLE.indexOf(audioFormat(f.mime)); return i < 0 ? PLAYABLE.length : i; };
const blobUrl = (servers: readonly string[], f: Pick<MadeFile, 'sha256' | 'mime'>, e = ext(f.mime)) =>
  `${(servers[0] ?? 'https://blossom.example').replace(/\/+$/, '')}/${f.sha256}.${e}`;
const asFile = (f: MadeFile, path?: string): AssetFile => ({ sha256: f.sha256, size: f.size, mime: f.mime, ...(path ? { path } : {}), staged: true, load: f.load });
const today = (at: number) => new Date(at * 1000).toISOString().slice(0, 10);
const stemsD = (input: ReleaseInput) => slug(input.songD + '-stems');
const songLink = (owner: string, input: ReleaseInput): Link => ({ target: `${kinds.song}:${owner}:${input.songD}`, marker: 'source' });

export function mixAsset(input: ReleaseInput, choice: MixChoice, lineage: Lineage, rendered?: RenderedMix): Asset {
  const planned = [...choice.render.map(mime => ({ sha256: ZERO, size: 0, mime, load: async () => new Uint8Array() })), ...choice.attached];
  const files = rendered ? [...rendered.files, ...choice.attached] : planned;
  const singleD = slug(input.songD + '-single');
  return {
    key: mixKey(input.projectId), kind: 'mix', title: input.title,
    contentHash: underLicense(contentHash({ song: input.songHash, render: [...choice.render].sort(), attached: choice.attached.map(f => f.sha256).sort() }), input.license),
    dependsOn: [], files: rendered ? [...files, ...(rendered.cover ? [rendered.cover] : [])].map(f => asFile(f)) : [],
    build(owner, createdAt) {
      const at = createdAt ?? Math.floor(Date.now() / 1000), servers = input.servers();
      const [main, ...rest] = [...files].sort((a, b) => rank(a) - rank(b));
      const cover = rendered?.cover;
      const image = cover ? { url: blobUrl(servers, cover, 'png'), x: cover.sha256 } : undefined;
      const base = { title: input.title, artist: input.artist, license: input.license, released: today(at), client: 'wubl', ...(image ? { image } : {}),
        ...(input.about ? { description: input.about } : {}), ...(input.topics?.length ? { topics: [...input.topics] } : {}) };
      const links: Link[] = [...(lineage.song ? [songLink(owner, input)] : []),
        ...(lineage.stems ? [{ target: `${kinds.stems}:${owner}:${stemsD(input)}`, marker: 'source' as const }] : []),
        { target: `${kinds.album}:${owner}:${singleD}` }];
      const t = track(owner, { ...base, d: input.songD, duration: Math.max(1, Math.round(rendered?.seconds ?? 1)), album: input.title,
        audio: { x: main!.sha256, size: main!.size, m: main!.mime, url: blobUrl(servers, main!) },
        renditions: rest.map(f => ({ x: f.sha256, size: f.size, m: f.mime, url: blobUrl(servers, f) })),
        format: audioFormat(main!.mime), access_mode: 'free', links, facets: [...input.facets ?? []] }, at);
      if (rendered?.peaks) t.tags.push(waveformTag(main!.sha256, rendered.peaks));
      const single = album(owner, { ...base, d: singleD, tracks: [`${kinds.track}:${owner}:${input.songD}`], releaseType: 'single', publishedAt: at }, at);
      return [t, single];
    },
  };
}

export function stemsAsset(input: ReleaseInput, parts: readonly { part: string }[], lineage: Lineage, rendered?: readonly RenderedStem[]): Asset {
  const path = (i: number, part: string) => `stems/${String(i + 1).padStart(2, '0')}-${part}.wav`;
  return {
    key: stemsKey(input.projectId), kind: 'stems', title: `${input.title} · ${parts.length} stem${parts.length === 1 ? '' : 's'}`,
    contentHash: underLicense(contentHash({ song: input.songHash, parts: parts.map(p => p.part) }), input.license),
    dependsOn: [], files: (rendered ?? []).map((f, i) => asFile(f, path(i, f.part))),
    build(owner, createdAt): UnsignedEvent[] {
      const servers = input.servers();
      const refs: FileRef[] = (rendered ?? parts.map(p => ({ ...p, sha256: ZERO, size: 0, mime: 'audio/wav', seconds: 0 }))).map((f, i) => ({
        x: f.sha256, size: f.size, m: f.mime, path: path(i, f.part), role: 'stem', part: f.part, rate: 48000, ch: 2, bits: 16,
        ...(f.seconds ? { dur: Math.round(f.seconds * 1000) / 1000 } : {}), urls: [blobUrl(servers, f)] }));
      return [item(owner, { type: 'stems', d: stemsD(input), title: input.title + ' (stems)', license: input.license, files: refs,
        ...(input.about ? { description: input.about } : {}), facets: [...input.facets ?? []], topics: [...input.topics ?? []],
        ...(lineage.song ? { links: [songLink(owner, input)] } : {}),
        alt: `wubl stems: ${input.title}, ${refs.length} part${refs.length === 1 ? '' : 's'}` }, createdAt)];
    },
  };
}

/** A stem's part name: the track's name as a tag (`drums`, `bass`), else its number. */
export function partNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n, i) => {
    const base = n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'track-' + (i + 1);
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    return k > 1 ? `${base}-${k}` : base;
  });
}

const BLOB = /^https?:\/\/[^/]+(?:\/[^/]+)*\/([0-9a-f]{64}(?:\.[\w-]+)?)$/;
const moved = (url: string, server: string) => { const m = BLOB.exec(url); return m ? `${server.replace(/\/+$/, '')}/${m[1]}` : url; };

/**
 * A mix or stems event pointed at the job's own Blossom servers, which are known only when it first runs: every file URL
 * moves to the first server, the track's main file falls back to the others, and stems name them all as `server` tags.
 * Other events come back as they were.
 */
export function onServers(e: UnsignedEvent, servers: readonly string[]): UnsignedEvent {
  const first = servers[0];
  if (!first || ![kinds.track, kinds.album, kinds.stems].includes(e.kind as 36787)) return e;
  const tags = e.tags.filter(t => t[0] !== 'fallback' && t[0] !== 'server').map(t => {
    if (['url', 'audio', 'image'].includes(t[0]!)) return [t[0]!, moved(t[1]!, first), ...t.slice(2)];
    if (t[0] === 'imeta' || t[0] === 'file') return t.map(v => v.startsWith('url ') ? 'url ' + moved(v.slice(4), first) : v);
    return [...t];
  });
  const main = tags.find(t => t[0] === 'url')?.[1];
  if (e.kind === kinds.track && main) for (const s of servers.slice(1)) tags.push(['fallback', moved(main, s)]);
  if (e.kind === kinds.stems) for (const s of new Set(servers)) tags.push(['server', s]);
  return { ...e, tags };
}
