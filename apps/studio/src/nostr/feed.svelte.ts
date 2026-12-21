/**
 * FEED window state (⌘⇧F): what the people you follow, their follows or everyone published, and what was said about it.
 * The reading happens in the account's Nostr session, in its worker (feed-read.ts); signed out, FEED reads GLOBAL in an
 * ownerless session of its own, closed with the window. The same model, given an author, is PROFILE › ACTIVITY.
 * FEED plays through its own preview reader in the session, so DISCOVER closing never cuts its sound.
 */
import type { Source } from './discover.ts';
import type { FeedList } from './feed-read.ts';
import type { FeedItem } from './feed-items.ts';
import type { ItemContext } from './feed-context.ts';
import type { Sent } from './feed-posts.ts';
import type { Sign, ZapInvoice, ZapTicket } from './feed-zaps.ts';
import type { SocialSession } from './social-client.ts';
import type { Store } from '../state.svelte.ts';
import { FEED_LABELS, type FeedType } from './feed-types.ts';
import { account, nostrSigning, nostrSocial, waveformSource } from './account.svelte.ts';
import { Audition } from './audition.svelte.ts';
import { playable, PreviewWindow } from './preview-window.ts';
import { feedAction, localProjectOf } from './feed-open.ts';
import { openItem } from './open-item.ts';
import { closeProfile } from './person.svelte.ts';
import { openId, openProject } from '../library.ts';

export const feedUi = $state({ open: false });
export const closeFeed = () => { feedUi.open = false; };
export const toggleFeed = () => { feedUi.open = !feedUi.open; };

const EMPTY: FeedList = { items: [], progress: { people: 0, reached: 0, relays: 0, answered: 0, slow: 0, done: false }, done: false, error: null };
const DWELL_MS = 80;
const SONG = 33572;
const line = (e: unknown) => e instanceof Error ? e.message : String(e);

/** FEED's own preview calls in the session: what its PreviewWindow and Audition read through. */
interface Reader { preview: SocialSession['feedPreview']; previewAudio: SocialSession['feedAudio'] }

export class FeedModel {
  source = $state<Source>('following');
  /** The types switched on: every one at first. */
  types = $state<FeedType[]>(FEED_LABELS.map((t) => t.id));
  list = $state.raw<FeedList>(EMPTY);
  /** Reactions, zaps and comments of the cards seen, by card key; kept when a card scrolls away. */
  contexts = $state.raw<Record<string, ItemContext>>({});
  selected = $state<string | null>(null);
  /** One line per card after an action: sent, failed, fetching. */
  notes = $state.raw<Record<string, Sent>>({});
  /** The card an open or add is working on. */
  busy = $state<string | null>(null);
  /** The card whose ⚡ dialog is open. */
  zapping = $state<string | null>(null);
  /** The session's account; null: signed out, read-only. */
  owner = $state<string | null>(null);
  ready = $state(false);
  readonly previews = new PreviewWindow();
  readonly audition: Audition;
  private reader: Reader | null = null;
  private session: SocialSession | null = null;
  private anon: SocialSession | null = null;
  private turn = 0;
  private reads = 0;
  /** The person picked a scope: following nobody no longer switches to GLOBAL. */
  private picked = false;
  private seen = '';
  private dwell: ReturnType<typeof setTimeout> | undefined;
  private opening: AbortController | null = null;

  /** `author`: one person's activity (PROFILE › ACTIVITY) instead of FEED. */
  constructor(private store: Store, readonly author?: string) {
    const model = this;
    // A comment card plays its song: the click selects the card, not what plays.
    this.audition = new Audition(store, { get session() { return model.reader; }, select: () => {} }, this.previews);
  }

  /** The cards of the types switched on, newest first. */
  get items(): FeedItem[] { return this.list.items.filter((i) => this.types.includes(i.type)); }
  get item(): FeedItem | null { return this.list.items.find((i) => i.key === this.selected) ?? null; }

  /** Connect to the account's session (or an ownerless one) and read. Call again when the account changes. */
  async connect(): Promise<void> {
    const turn = ++this.turn, owner = account.pubkey;
    this.stop();
    this.owner = owner;
    this.ready = false;
    if (!owner && !this.author) this.source = 'global';
    let s = owner ? await nostrSocial() : null;
    if (turn !== this.turn) return;
    if (!s) {
      const opened = await (await import('./social-client.ts')).openSocial({ owner: null });
      if (turn !== this.turn) { opened.close(); return; }
      s = this.anon = opened;
      this.owner = null;
    }
    this.session = s;
    this.reader = { preview: s.feedPreview, previewAudio: s.feedAudio };
    this.ready = true;
    this.read();
  }

  private read(): void {
    const s = this.session, read = ++this.reads;
    if (!s) return;
    this.list = EMPTY;
    this.seen = '';
    s.feed({ source: this.source, ...(this.author ? { author: this.author } : {}) }, (v) => { if (read === this.reads) this.show(v); })
      .catch((e: unknown) => { if (read === this.reads) this.list = { ...this.list, error: line(e) }; });
  }

  private show(v: FeedList): void {
    this.list = v;
    // Following nobody: show everyone, unless the person chose FOLLOWS.
    if (v.done && !this.picked && !this.author && this.source === 'following' && !v.progress.people) { this.source = 'global'; this.read(); }
  }

  setSource(s: Source): void {
    this.picked = true;
    if (s === this.source) return;
    this.source = s;
    this.selected = null;
    this.read();
  }
  toggleType(t: FeedType): void { this.types = this.types.includes(t) ? this.types.filter((x) => x !== t) : [...this.types, t]; }
  select(key: string | null): void { this.selected = key; }

  /** The cards on screen: their waveforms load, and after a short dwell their reactions, zaps and comments. */
  see(visible: readonly FeedItem[]): void {
    const s = this.session, reader = this.reader, read = this.reads;
    if (!s || !reader) return;
    this.previews.update(reader, waveformSource(), visible.map((i) => i.play).filter(playable));
    // A song card keeps its key when its mix arrives: what its context reads changes with its target.
    const seen = visible.map((i) => `${i.key}>${i.target}`).join(' ');
    if (seen === this.seen) return;
    this.seen = seen;
    clearTimeout(this.dwell);
    const keys = visible.map((i) => i.key);
    this.dwell = setTimeout(() => {
      void s.feedContext(keys, (cs) => {
        if (read !== this.reads) return;
        const next = { ...this.contexts };
        for (const c of cs) next[c.key] = c;
        this.contexts = next;
      }, this.author ? 'person' : 'feed').catch(() => { /* the session closed with the window */ });
    }, DWELL_MS);
  }

  /** Seconds of a card's audio, from its event or its loaded waveform. */
  duration(item: FeedItem): number | undefined {
    const t = this.previews.values.get(item.play.revision);
    return item.duration ?? (t?.kind === 'audio' ? t.duration : undefined);
  }
  /** ▶ / ❚❚: pause or resume what plays, else start this card (a second click while it loads cancels). */
  listen(item: FeedItem): void {
    const a = this.audition;
    this.select(item.key);
    if (a.revision === item.play.revision && (a.playing || a.paused)) a.pauseOrResume();
    else void this.play(item);
  }
  /** Seek within a card's audio (0..1), starting it if it was not playing. */
  scrub(item: FeedItem, fraction: number): Promise<void> { return this.play(item, fraction); }
  /** Play a card from a time in its audio (a comment's position): the start when its length is not known yet. */
  async playAt(item: FeedItem, seconds: number): Promise<void> {
    if (!playable(item.play)) return;
    this.select(item.key);
    let d = this.duration(item);
    if (d === undefined) { const t = await this.previews.request(item.play); d = t?.kind === 'audio' ? t.duration : undefined; }
    await this.play(item, d ? Math.min(1, Math.max(0, seconds / d)) : 0);
  }
  /** A pass that fails (unreadable, a hash that does not match, too long) says why on its card. */
  private async play(item: FeedItem, offset?: number): Promise<void> {
    this.select(item.key);
    await this.audition.toggle(item.play, offset);
    if (this.audition.error) this.note(item.key, { ok: false, text: this.audition.error });
  }

  react(item: FeedItem): Promise<Sent> { return this.post(item.key, (s, sign) => s.react(item.key, sign)); }
  /** `position`: seconds into the audio, or undefined for the whole song. */
  comment(item: FeedItem, text: string, position: number | undefined): Promise<Sent> {
    return this.post(item.key, (s, sign) => s.comment(item.key, text, position, sign));
  }
  private async post(key: string, send: (s: SocialSession, sign: Sign) => Promise<Sent>): Promise<Sent> {
    const s = this.session, signing = s && this.owner ? await nostrSigning() : null;
    const r: Sent = !s ? { ok: false, text: 'not connected' } : !this.owner ? { ok: false, text: 'sign in to react or comment' }
      : !signing ? { ok: false, text: 'your account can’t sign here' } : await send(s, (e) => signing.sign(e)).catch((e: unknown) => ({ ok: false, text: line(e) }));
    this.note(key, r);
    return r;
  }

  /** ⚡: the zap dialog asks for an invoice; nothing is fetched before it opens. */
  zap(item: FeedItem): void { if (item.lightning) this.zapping = item.key; }
  /** The zap dialog's invoice for the card's author. Signed out (or an account that can't sign here), a key made for it signs. */
  async zapInvoice(item: FeedItem, sats: number, note: string): Promise<ZapInvoice> {
    const s = this.session;
    if (!s) return { ok: false, text: 'not connected' };
    const signing = this.owner ? await nostrSigning() : null;
    return s.zapInvoice(item.key, sats, note, signing ? (e) => signing.sign(e) : null).catch((e: unknown) => ({ ok: false as const, text: line(e) }));
  }
  /** Until `onPaid` (a matching receipt), `signal`, or FEED closing. */
  watchZap(item: FeedItem, ticket: ZapTicket, onPaid: (paid: { sats: number }) => unknown, signal: AbortSignal): Promise<void> {
    return this.session?.watchZap(item.key, ticket, onPaid, signal) ?? Promise.resolve();
  }

  /** OPEN PROJECT: your own song opens its project on this device; anyone else's is fetched, checked and opened as a new one. */
  openProject(item: FeedItem): Promise<void> {
    const song = item.song;
    if (!song) return Promise.resolve();
    return this.work(item, async (s, signal, progress) => {
      const local = item.pubkey === this.owner ? await localProjectOf(song) : null;
      if (!local) return openItem(this.store, s, { key: song, kind: SONG }, signal, progress);
      if (local !== openId()) await openProject(this.store, local);
      // From PROFILE › ACTIVITY, the project shows once PROFILE closes too.
      if (this.author) closeProfile(); else closeFeed();
      return { ok: true, text: 'opened' };
    });
  }
  /** DISCOVER's action on a row: ADD a module to the selected track, a sample or pack to SAMPLES, a clip to the track. */
  act(item: FeedItem): Promise<void> { return this.work(item, (s, signal, progress) => feedAction(this.store, s, item, signal, progress)); }

  private async work(item: FeedItem, run: (s: SocialSession, signal: AbortSignal, progress: (text: string) => void) => Promise<Sent>): Promise<void> {
    const s = this.session;
    if (!s || this.busy) return;
    this.audition.stop();
    this.busy = item.key;
    const progress = (text: string) => this.note(item.key, { ok: true, text });
    progress('checking · fetching · verifying file hashes');
    const stop = this.opening = new AbortController();
    try { this.note(item.key, await run(s, stop.signal, progress)); }
    catch (e) { if (!stop.signal.aborted) this.note(item.key, { ok: false, text: line(e) }); }
    finally { if (this.opening === stop) this.opening = null; this.busy = null; }
  }

  private note(key: string, r: Sent): void { this.notes = { ...this.notes, [key]: r }; }

  private stop(): void {
    this.reads++;
    clearTimeout(this.dwell);
    this.opening?.abort();
    this.opening = null;
    this.audition.stop();
    this.previews.clear();
    if (this.anon) this.anon.close();
    else void this.session?.closeFeed(this.author ? 'person' : 'feed').catch(() => { /* already closed */ });
    this.session = this.anon = this.reader = null;
    this.list = EMPTY;
    this.contexts = {};
    this.notes = {};
    this.zapping = null;
  }
  close(): void { this.turn++; this.stop(); this.audition.close(); }
}
