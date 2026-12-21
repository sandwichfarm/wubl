/**
 * PROFILE window state: whose page is open and what has arrived for it. The same page shows the signed-in account
 * (no pubkey asked: follows the account as it signs in and out) and anyone else (by pubkey). The reading happens in
 * the account's Nostr session, in its worker (person-read.ts); signed out, someone else's page gets an ownerless
 * session of its own, closed with the window.
 */
import type { PersonView } from './person-read.ts';
import type { SocialSession } from './social-client.ts';
import type { FollowResult } from './person-calls.ts';
import type { Store } from '../state.svelte.ts';
import type { Outcome } from './open.ts';
import { account, nostrSigning, nostrSocial } from './account.svelte.ts';
import { openDeps } from './open-deps.ts';

/** `pubkey` null: your own page. `back`: the window it was opened from, for ← BACK. */
export const profileUi = $state<{ open: boolean; pubkey: string | null; back: 'discover' | null }>({ open: false, pubkey: null, back: null });
export const openOwnProfile = () => { profileUi.pubkey = null; profileUi.back = null; profileUi.open = true; };
export const openProfile = (pubkey: string, back: 'discover' | null = null) => { profileUi.pubkey = pubkey; profileUi.back = back; profileUi.open = true; };
export const closeProfile = () => { profileUi.open = false; };
export const toggleOwnProfile = () => { if (profileUi.open && !profileUi.pubkey) closeProfile(); else openOwnProfile(); };

/** An npub or nprofile (with or without `nostr:`), or a 64-hex pubkey; null otherwise. */
export async function pubkeyOf(input: string): Promise<string | null> {
  const t = input.trim().replace(/^nostr:/i, '');
  if (/^[0-9a-f]{64}$/i.test(t)) return t.toLowerCase();
  try {
    const d = (await import('nostr-tools/nip19')).decode(t);
    return d.type === 'npub' ? d.data : d.type === 'nprofile' ? d.data.pubkey : null;
  } catch { return null; }
}

export class PersonModel {
  view = $state.raw<PersonView | null>(null);
  /** Whose page this is; null while signed out on your own page. */
  pubkey = $state<string | null>(null);
  following = $state<{ busy: boolean; result: FollowResult | null }>({ busy: false, result: null });
  private session: SocialSession | null = null;
  private anon: SocialSession | null = null;
  private turn = 0;
  private opening: AbortController | null = null;

  /** Whether this is the signed-in account's own page. */
  get own(): boolean { return !!account.pubkey && this.pubkey === account.pubkey; }

  /** Show a person (null: the signed-in account). Call again when the account or the person changes. */
  async show(asked: string | null): Promise<void> {
    const turn = ++this.turn, pubkey = asked ?? account.pubkey;
    this.stop();
    this.pubkey = pubkey;
    this.view = null;
    this.following = { busy: false, result: null };
    if (!pubkey) return;
    let s = account.pubkey ? await nostrSocial() : null;
    if (turn !== this.turn) return;
    if (!s) {
      const opened = await (await import('./social-client.ts')).openSocial({ owner: null });
      if (turn !== this.turn) { opened.close(); return; }
      s = this.anon = opened;
    }
    this.session = s;
    void s.person(pubkey, (v) => { if (turn === this.turn) this.view = v; }).catch(() => { /* the session closed with the window */ });
  }

  /** FOLLOW / UNFOLLOW. `create`: start a new contact list, after one was not found and the person said so. */
  async follow(on: boolean, create = false): Promise<void> {
    const s = this.session, target = this.pubkey;
    if (!s || !target || this.following.busy || this.own) return;
    const signing = await nostrSigning();
    if (!signing) { this.following = { busy: false, result: { ok: false, text: 'your account can’t sign here' } }; return; }
    this.following = { busy: true, result: null };
    let result: FollowResult;
    try { result = await s.setFollow(target, on, create, (e) => signing.sign(e)); }
    catch (e) { result = { ok: false, text: e instanceof Error ? e.message : String(e) }; }
    if (this.pubkey === target) this.following = { busy: false, result };
  }

  /** Fetch one of their songs, check every file, then open it as a new project (or nothing). Closing the page stops it. */
  async openSong(store: Store, key: string, progress: (text: string) => void): Promise<Outcome> {
    const s = this.session;
    if (!s) return { ok: false, text: 'not connected' };
    const stop = this.opening = new AbortController();
    try { return await s.open(key, await openDeps(store, stop.signal, progress)); }
    finally { if (this.opening === stop) this.opening = null; }
  }

  private stop(): void {
    this.opening?.abort();
    this.opening = null;
    void this.session?.closePerson().catch(() => { /* already closed */ });
    this.anon?.close();
    this.session = this.anon = null;
  }
  close(): void { this.turn++; this.stop(); }
}
