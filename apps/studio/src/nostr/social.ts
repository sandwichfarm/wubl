/**
 * Everything the studio reads from and sends to Nostr for one account (or signed out): the relay connections, the
 * catalogue, DISCOVER's feed and detail, the account's own lists, and fetching and checking shared files. It runs in a
 * worker (social.worker.ts, started by social-client.ts), because the main thread has to ask every module for its next
 * block of audio within a few milliseconds: checking signatures or ranking a thousand people there silences the music.
 * So nothing here touches the DOM, and what crosses over is small: plain rows, and only the ones that changed.
 */
import { authorInfo, kinds, NostrClient, Settings, type NostrEvent, type NostrSettings, type ParsedEvent, type PublishResult, type RelayIO, type WaveformSource } from '@wubl/nostr';
import { lastValueFrom, toArray } from 'rxjs';
import { DiscoverFeed, groupOf, loadTarget, manifestCoordinates, memberAction, moduleCoordinates, presetModules, rawParams, watchDetail,
  type Detail, type DiscoverRow, type FeedView, type KindFilter, type MemberAction, type Source, type Target } from './discover.ts';
import { Blossom, type BlossomOptions, type UploadProgress } from './blossom.ts';
import { addPackSamples, addSample, fetchAudio, fetchFiles, openSong, openUnlisted, packHasFiles, packMembers, type OpenDeps, type Outcome } from './open.ts';
import { profileOf, type Profile } from './profile.ts';
import { PreviewReader, type AudioPreview, type PreviewDecoder } from './preview-reader.ts';

/** A row as the list shows it. The signed event stays here. */
export type RowView = Omit<DiscoverRow, 'entry'> & { revision: string };
/** What changed since the last patch. `order` is every listed row's slot, best first; `put` the new and changed rows. */
export interface FeedPatch extends Omit<FeedView, 'rows'> { order: Int32Array; put: RowView[] }
export interface FeedAsk { source: Source; kind: KindFilter; facets: string[]; text: string }

/** Which modules in the song a preset fits, and its values (untrusted: clamp them to the module's ranges). */
export interface PresetUse { builtIn: string[]; manifests: string[]; params: Record<string, unknown> }
export interface PresetView { key: string; name: string; by: string; picture?: string; use: PresetUse }
/** Everything the detail pane needs about the selected row, ready to show. */
export interface DetailView extends Omit<Detail, 'presets'> {
  key: string; license?: string; protocol?: string; description?: string; hasFiles: boolean;
  /** Where LOAD finds a module; the manifests that count as the same module in the song. */
  target: Target | null; manifests: string[]; use: PresetUse | null; presets: PresetView[];
}
export interface MemberView { key: string; title: string; kind: number; act: MemberAction | null; description?: string; hasFiles: boolean; target: Target | null; use: PresetUse | null }
export interface AccountLists { profile?: Profile; writeRelays?: string[]; servers?: string[]; follows?: number; settled: boolean; answered: string[] }

type Opens = Pick<OpenDeps, 'signal' | 'progress' | 'treeProgress' | 'openSong' | 'putSample' | 'getSample' | 'decodeAudio'>;
type PreviewOptions = Pick<Opens, 'signal' | 'getSample'> & { decodeAudio?: PreviewDecoder };
export interface SocialOptions { owner: string | null; settings?: Partial<NostrSettings>; io?: RelayIO; blossom?: Pick<BlossomOptions, 'stallMs'>; paceMs?: number; providers?: OpenDeps['providers']; parts?: OpenDeps['parts'] }

const text = (v: unknown, max: number) => typeof v === 'string' && v ? v.slice(0, max) : undefined;
const plain = (v: unknown) => v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number').slice(0, 512)) : {};

/**
 * At most one run per `ms`, and never one before the last was taken: a busy studio gets fewer patches, not a queue of
 * them. The first run is immediate and the last is never dropped.
 */
function paced(ms: number, run: () => unknown) {
  let busy = false, again = false, stopped = false;
  const go = async () => {
    busy = true; again = false;
    try { await Promise.all([run(), new Promise((r) => setTimeout(r, ms))]); } catch { /* the other side is gone */ }
    busy = false;
    if (again && !stopped) void go();
  };
  return Object.assign(() => { if (stopped) return; if (busy) again = true; else void go(); }, { stop: () => { stopped = true; } });
}
/** A subscription's promise: it ends when it is stopped or replaced, and its callback is let go then. */
function until(): { ended: Promise<void>; end: () => void } {
  let end!: () => void;
  return { ended: new Promise<void>((r) => { end = r; }), end };
}

export type Social = ReturnType<typeof social>;
export function social(o: SocialOptions) {
  const settings = o.owner ? new Settings(o.owner) : null;
  if (settings && o.settings) settings.update(o.settings);
  const client = new NostrClient({ settings: settings ?? o.settings ?? {}, ...(o.io ? { io: o.io } : {}) });
  const pace = o.paceMs ?? 100, blossom = new Blossom(undefined, o.blossom), parts = new Map<string, Uint8Array>();
  let feed: DiscoverFeed | null = null, refresh: (() => void) | null = null, stopFeed = () => {}, stopDetail = () => {}, stopLists = () => {};
  /** Pack members and presets shown, by key: a click on one names it by that. Rows come from the feed. */
  const shown = new Map<string, ParsedEvent>();
  const entry = (key: string): ParsedEvent => {
    const e = feed?.rows.get(key)?.entry ?? shown.get(key);
    if (!e) throw new Error('It is no longer listed');
    return e;
  };
  const deps = (d: Opens): OpenDeps => ({ ...d, client, ...(o.providers ? { providers: o.providers } : {}), ...(o.parts ? { parts: o.parts } : {}) });
  const previews = new PreviewReader(entry);
  const previewDeps = (d: PreviewOptions) => ({ ...d, client, providers: o.providers });
  const use = (e: ParsedEvent): PresetUse => {
    const { builtIn, local, coordinates } = presetModules(e);
    return { builtIn: [...builtIn, ...local], manifests: manifestCoordinates(client, coordinates), params: plain(rawParams(e)) };
  };
  const target = (e: ParsedEvent, source: string) => feed ? loadTarget({ entry: e, source }, feed.dir.writeRelays(e.event.pubkey)) : null;

  return {
    /** Changed settings apply from the next read on. */
    configure(patch: Partial<NostrSettings>) { settings?.update(patch); },

    /** Read for DISCOVER until the next call or `closeDiscover`. Each call replaces the one before and starts a new list. */
    discover(ask: FeedAsk, onPatch: (p: FeedPatch) => unknown): Promise<void> {
      stopFeed(); stopDetail(); stopDetail = () => {};
      const { ended, end } = until();
      // Opening another source keeps the directory already read: it is the same account's.
      const f = feed ??= new DiscoverFeed({ client, owner: o.owner, live: true, notify: () => refresh?.() });
      const sent = new Map<string, string>();
      const send = paced(pace, () => {
        const { rows, ...rest } = f.view(), put: RowView[] = [];
        const now = new Set(rows.map((r) => r.key));
        for (const k of sent.keys()) if (!now.has(k)) sent.delete(k);
        for (const { entry: e, ...r } of rows) {
          const mark = `${e.event.id} ${r.slot} ${r.score} ${r.author} ${r.picture ?? ''} ${r.trust.text}`;
          if (sent.get(r.key) !== mark) { sent.set(r.key, mark); put.push({ ...r, revision: e.event.id }); }
        }
        f.fetchProfiles();
        return onPatch({ ...rest, order: Int32Array.from(rows, (r) => r.slot), put });
      });
      refresh = send;
      stopFeed = () => { send.stop(); if (refresh === send) refresh = null; f.stop(); end(); };
      Object.assign(f, ask);
      f.start();
      return ended;
    },
    /** Filter the running feed by kind. Counts stay live for every kind. */
    kind(kind: KindFilter) { if (feed) { feed.kind = kind; refresh?.(); } },

    /** Follow one row's detail until the next call (null: none). */
    async detail(key: string | null, onDetail: (d: DetailView) => unknown): Promise<void> {
      stopDetail(); stopDetail = () => {};
      const f = feed, row = f?.rows.get(key ?? ''), e = row?.entry, group = e && groupOf(e.event.kind);
      if (!f || !row || !e || !group) return;
      const { ended, end } = until();
      const data = e.data as { license?: string; protocol?: string; description?: string };
      let last: Detail | undefined;
      const send = paced(pace, () => {
        if (!last) return;
        for (const p of last.presets) shown.set(p.key, p.entry);
        return onDetail({ ...last, key: row.key, license: text(data.license, 64), protocol: text(data.protocol, 32), description: text(data.description, 400), hasFiles: packHasFiles(e),
          target: group === 'modules' ? target(e, row.source) : null, manifests: group === 'modules' ? manifestCoordinates(client, moduleCoordinates(e)) : [],
          use: group === 'presets' ? use(e) : null, presets: last.presets.map(({ entry: p, ...x }) => ({ ...x, use: use(p) })) });
      });
      const stop = watchDetail(client, { pubkey: e.event.pubkey, key: row.key, entry: e }, o.owner, (d) => { last = d; send(); }, f);
      stopDetail = () => { stop(); send.stop(); end(); };
      await ended;
    },
    /** DISCOVER closed: stop reading. The catalogue stays for next time. */
    closeDiscover() { previews.close(); stopFeed(); stopDetail(); stopFeed = stopDetail = () => {}; feed?.close(); feed = null; shown.clear(); },

    preview(key: string, revision: string, mode: WaveformSource, d: PreviewOptions = {}) {
      return previews.preview(key, revision, mode, previewDeps(d));
    },
    /** Two contiguous channels of verified 48 kHz audio, left then right, ready for Web Audio. */
    previewAudio(key: string, revision: string, d: PreviewOptions & { onWaveform?: (a: AudioPreview) => void } = {}) {
      return previews.audio(key, revision, previewDeps(d), d.onWaveform);
    },

    async members(key: string): Promise<MemberView[]> {
      const source = feed?.rows.get(key)?.source ?? '';
      return (await packMembers(entry(key), client)).map((e) => {
        shown.set(e.key, e);
        const d = e.data as { title?: string; d?: string; description?: string }, act = memberAction(e);
        return { key: e.key, title: (d.title || d.d || 'untitled').slice(0, 64), kind: e.event.kind, act, description: text(d.description, 400), hasFiles: packHasFiles(e),
          target: act === 'module' ? target(e, source) : null, use: act === 'preset' ? use(e) : null };
      });
    },

    /** Fetch every file of an item, check every hash, then hand it over (or nothing). Clips are placed by the caller. */
    open(key: string, d: Opens): Promise<Outcome> {
      const e = entry(key);
      return e.event.kind === kinds.song ? openSong(e, deps(d)) : e.event.kind === kinds.sample ? addSample(e, deps(d))
        : e.event.kind === kinds.pack ? addPackSamples(e, deps(d)) : Promise.resolve({ ok: false, text: 'this kind does not open yet' });
    },
    entry,
    files: (e: ParsedEvent, xs: string[], d: Opens) => fetchFiles(e, deps(d), (f) => xs.includes(f.x)),
    audio: (e: ParsedEvent, x: string, d: Opens) => fetchAudio(e, x, deps(d)),
    openUnlisted: (link: string, d: Opens) => openUnlisted(link, { ...deps(d), client }),

    /** One result per relay. */
    publish: (signed: NostrEvent, relays: string[]): Promise<PublishResult[]> => lastValueFrom(client.publish(signed, { relays }).pipe(toArray())),

    // Uploads too: handing a long recording to the network copies all of it on the thread that asks.
    hasBlob: (server: string, sha: string, signal?: AbortSignal) => blossom.has(server, sha, signal),
    /** A file to upload arrives in parts (`sendFile`), so no single copy is long enough to hear. */
    part(id: string, size: number, offset: number, bytes: Uint8Array) {
      const whole = parts.get(id) ?? new Uint8Array(size);
      whole.set(bytes, offset);
      parts.set(id, whole);
    },
    drop(id: string) { parts.delete(id); },
    async upload(server: string, id: string, sha: string, mime: string, permit: object, signal?: AbortSignal, onProgress?: UploadProgress) {
      const bytes = parts.get(id);
      parts.delete(id);
      if (!bytes) throw new Error('The file to upload did not arrive');
      return blossom.upload(server, bytes, sha, mime, permit, signal, onProgress);
    },

    /** The account's own profile, relay list, servers and contacts: what is known now, then every change. */
    async lists(onLists: (l: AccountLists) => unknown): Promise<void> {
      const owner = o.owner;
      stopLists(); stopLists = () => {};
      if (!owner) return;
      const { ended, end } = until();
      const known: AccountLists = { settled: false, answered: [] };
      const send = paced(pace, () => {
        const newest = (kind: number) => client.catalog.query([{ kinds: [kind], authors: [owner] }]).sort((a, b) => b.event.created_at - a.event.created_at)[0];
        const tagged = (e: ParsedEvent, name: string) => e.event.tags.filter((t) => t[0] === name && t[1]);
        const p = newest(kinds.profile), r = newest(kinds.relays), s = newest(kinds.servers), f = newest(kinds.follows);
        return onLists({ ...known, ...(p ? { profile: profileOf(p.data, 64) } : {}),
          ...(r ? { writeRelays: tagged(r, 'r').filter((t) => !t[2] || t[2] === 'write').map((t) => t[1]!) } : {}),
          ...(s ? { servers: tagged(s, 'server').map((t) => t[1]!) } : {}), ...(f ? { follows: new Set(tagged(f, 'p').map((t) => t[1])).size } : {}) });
      });
      // The lists lookup is finite (no live tail): it asks the bootstrap relays and, once the 10002 is in, the account's
      // write relays, then completes. Which relays answered, and that it ended, tell "no list" apart from "not yet".
      const settle = () => { known.settled = true; send(); };
      const subs = [
        client.discover(authorInfo([owner])).subscribe({ next: (c) => {
          if (c.type === 'relay' && c.phase === 'results' && c.outcome === 'eose' && !known.answered.includes(c.relay)) known.answered = [...known.answered, c.relay];
          send();
        }, error: settle, complete: settle }),
        client.discover({ filters: [{ kinds: [kinds.follows], authors: [owner], limit: 1 }] }).subscribe({ next: send, error: () => {} }),
      ];
      stopLists = () => { send.stop(); for (const x of subs) x.unsubscribe(); end(); };
      await ended;
    },

    close() { previews.close(); stopFeed(); stopDetail(); stopLists(); feed?.close(); feed = null; client.close(); },
  };
}
