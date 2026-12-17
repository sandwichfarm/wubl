import type { SigportState } from '@sigport/core';
import { getEventHash } from 'applesauce-core/helpers';
import { v2 } from 'nostr-tools/nip44';
import { Subject } from 'rxjs';
import { uploadPermit } from './directory.ts';
import { readFiles } from './files.ts';
import { validateUnsigned } from './parse.ts';
import { encryptedPreferences, parsePrivatePreferences, readPreferences, type PrivatePreferences } from './preferences.ts';
import { type PromptType, type PublicAction, type Settings } from './settings.ts';
import { check, copyUnsigned, isRecord, itemKinds, kinds, nowSeconds, tags, unsigned, utf8, verifyEnvelope,
  type NostrEvent, type UnsignedEvent } from './wire.ts';

export type Signer = Pick<NonNullable<SigportState['active']>, 'getPublicKey' | 'signEvent' | 'nip44'>;

export interface ReviewRequest {
  id: number;
  type: PromptType;
  pubkey: string;
  kind: number;
  /** A separate copy of the exact public template. Private requests expose only scope and size. */
  event?: UnsignedEvent;
  bytes?: number;
  draftKind?: number;
}
export interface ReviewDecision { approved: boolean; skipNext?: boolean }
export type Review = (request: ReviewRequest, signal?: AbortSignal) => ReviewDecision | Promise<ReviewDecision>;
export interface SigningProgress {
  id: number;
  type: PromptType;
  stage: 'review' | 'signer' | 'complete' | 'cancelled' | 'failed';
  /** False if an explicit preference edit took precedence or local storage rejected the write. */
  skipSaved?: boolean;
}
type Description = Omit<ReviewRequest, 'id' | 'pubkey'>;
type Guard = () => void;

function publicAction(e: UnsignedEvent, migration: boolean): PromptType {
  if ((e.kind === kinds.asset && tags(e, 'l').some(t => t[1] === 'type:conversation' && t[2] === 'wubl'))
    || (e.kind === kinds.song && readFiles(e).files.some(f => f.path?.toLowerCase() === 'conversations.json')))
    return 'conversation';
  const action = (Object.keys(kinds) as (keyof typeof kinds)[]).find(k => kinds[k] === e.kind);
  check(action && action !== 'receipt' && action !== 'draft' && action !== 'preferences', 'Use a supported signing operation');
  if (migration) {
    check(itemKinds.includes(e.kind), 'Only items can be migrated');
    return 'migration';
  }
  return action satisfies PublicAction;
}

/** External signers may finish after cancellation. Discard that result and prevent subsequent calls. */
async function cancellable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([operation, cancelled]); }
  finally { signal.removeEventListener('abort', abort); }
}

function ensureSize(plaintext: string) {
  const bytes = utf8(plaintext).length;
  // NIP-44 v2 uses 1 version byte, 32 nonce bytes, a 2-byte prefix and a 32-byte MAC.
  check(bytes > 0 && bytes < 65536 && 4 * Math.ceil((67 + v2.utils.calcPaddedLen(bytes)) / 3) < 65536,
    'Private content exceeds the event size limit');
  return bytes;
}

/**
 * The caller supplies the currently active account, never a secret key. The account object must be
 * stable for a single operation. No prompt decision implicitly publishes an event.
 */
export class Signing {
  private readonly settings: Settings;
  private readonly active: () => Signer | null | undefined;
  private readonly review: Review;
  private readonly progress = new Subject<SigningProgress>();
  private nextId = 0;
  readonly progress$ = this.progress.asObservable();

  constructor(settings: Settings, active: () => Signer | null | undefined, review: Review) {
    this.settings = settings;
    this.active = active;
    this.review = review;
  }

  private async request<T>(description: Description, signal: AbortSignal | undefined,
    perform: (account: Signer, guard: Guard) => Promise<T>, assertCurrent?: Guard): Promise<T> {
    const { type } = description;
    const id = ++this.nextId;
    const stage = (stage: SigningProgress['stage'], skipSaved?: boolean) => this.progress.next({ id, type, stage, skipSaved });
    const { pubkey, current } = this.settings;
    const account = this.active();
    const guard = () => {
      signal?.throwIfAborted();
      check(this.active() === account, 'Active account changed');
      assertCurrent?.();
    };
    try {
      signal?.throwIfAborted();
      check(account, 'Sign in first');
      let saveSkip: (() => boolean) | undefined;
      if (!current.skipPrompts.includes(type)) {
        const pending = this.settings.pendingSkip(type);
        stage('review');
        guard();
        const decision = await cancellable(Promise.resolve(this.review({ ...description, id, pubkey }, signal)), signal);
        if (decision?.approved !== true) throw new DOMException('Request declined', 'AbortError');
        if (decision.skipNext === true) saveSkip = pending;
      }
      guard();
      stage('signer');
      guard();
      check(await cancellable(account.getPublicKey(), signal) === pubkey, 'Signer belongs to another account');
      guard();
      const result = await cancellable(perform(account, guard), signal);
      guard();
      // The signer already succeeded. A local storage failure must not trigger another signature.
      let skipSaved: boolean | undefined;
      try { skipSaved = saveSkip?.(); } catch { skipSaved = false; }
      stage('complete', skipSaved);
      return result;
    } catch (error) {
      stage(signal?.aborted || (error instanceof Error && error.name === 'AbortError') ? 'cancelled' : 'failed');
      throw error;
    }
  }

  private async signExact(account: Signer, event: UnsignedEvent, guard: Guard) {
    validateUnsigned(event);
    const expected = getEventHash(event);
    guard();
    const signed = verifyEnvelope(await account.signEvent(copyUnsigned(event)));
    check(signed.id === expected, 'Signer changed the reviewed event');
    return signed;
  }

  async sign(input: UnsignedEvent, options: { signal?: AbortSignal; migration?: boolean; assertCurrent?: Guard } = {}): Promise<NostrEvent> {
    const event = copyUnsigned(input);
    check(event.pubkey === this.settings.pubkey, 'Another author owns this event');
    validateUnsigned(event);
    const type = publicAction(event, !!options.migration);
    return this.request({ type, kind: event.kind, event: copyUnsigned(event) }, options.signal,
      (account, guard) => this.signExact(account, event, guard), options.assertCurrent);
  }

  async auth(relay: string, challenge: string, signal?: AbortSignal) {
    return this.sign(unsigned(this.settings.pubkey, kinds.auth, [['relay', relay], ['challenge', challenge]]), { signal });
  }

  /** Blossom upload authorisation for exactly these blobs. The review request carries the exact template. */
  async uploadPermit(hashes: string[], opts: { expiration?: number; server?: string[]; signal?: AbortSignal } = {}) {
    const event = uploadPermit(this.settings.pubkey, hashes, opts.expiration ?? nowSeconds() + 600, opts.server);
    return this.sign(event, { signal: opts.signal });
  }

  async savePreferences(input: PrivatePreferences, signal?: AbortSignal) {
    const plaintext = JSON.stringify(input);
    const { concern } = parsePrivatePreferences(JSON.parse(plaintext));
    const type: PromptType = 'preferences.' + concern + '.save' as PromptType;
    return this.request({ type, kind: kinds.preferences, bytes: ensureSize(plaintext) }, signal, async (account, guard) => {
      check(account.nip44, 'NIP-44 encryption unavailable');
      const ciphertext = await account.nip44.encrypt(this.settings.pubkey, plaintext);
      guard();
      return this.signExact(account, encryptedPreferences(this.settings.pubkey, concern, ciphertext), guard);
    });
  }

  /** Use an opaque d value. It is public even though the item itself is encrypted. */
  async saveDraft(d: string, input: UnsignedEvent, options: { signal?: AbortSignal; expiration?: number } = {}) {
    const event = copyUnsigned(input);
    check(event.pubkey === this.settings.pubkey && itemKinds.includes(event.kind), 'Invalid draft owner or kind');
    check(d.trim() && d.length <= 256, 'Invalid draft identifier');
    validateUnsigned(event);
    const expiration = options.expiration ?? nowSeconds() + 90 * 86400;
    check(Number.isSafeInteger(expiration) && expiration > nowSeconds(), 'Invalid draft expiration');
    const plaintext = JSON.stringify(event);
    return this.request({ type: 'draft.save', kind: kinds.draft, bytes: ensureSize(plaintext), draftKind: event.kind },
      options.signal, async (account, guard) => {
        check(account.nip44, 'NIP-44 encryption unavailable');
        const ciphertext = await account.nip44.encrypt(event.pubkey, plaintext);
        guard();
        check(ciphertext, 'Empty encrypted draft');
        return this.signExact(account, unsigned(event.pubkey, kinds.draft, [
          ['d', d], ['k', String(event.kind)], ['expiration', String(expiration)],
        ], ciphertext), guard);
      });
  }

  async deleteDraft(d: string, kind: number, signal?: AbortSignal) {
    const e = unsigned(this.settings.pubkey, kinds.draft, [['d', d], ['k', String(kind)]]);
    validateUnsigned(e);
    return this.request({ type: 'draft.delete', kind: e.kind, draftKind: kind, event: copyUnsigned(e) }, signal,
      (account, guard) => this.signExact(account, e, guard));
  }

  async openPrivate(raw: unknown, signal?: AbortSignal) {
    const e = verifyEnvelope(raw);
    check(e.pubkey === this.settings.pubkey, 'Another author owns this event');
    const data = readPreferences(e);
    check(data.family !== 'storage' && e.content, 'Expected encrypted preferences or a live draft');
    const type: PromptType = data.family === 'draft' ? 'draft.open' : 'preferences.' + data.concern + '.open' as PromptType;
    const draftKind = data.family === 'draft' ? data.kind : undefined;
    return this.request({ type, kind: e.kind, draftKind }, signal, async (account, guard) => {
      check(account.nip44, 'NIP-44 decryption unavailable');
      const text = await account.nip44.decrypt(e.pubkey, e.content);
      guard();
      check(typeof text === 'string' && text.length < 65536, 'Invalid plaintext');
      let value: unknown;
      try { value = JSON.parse(text); } catch { throw new Error('Malformed private data'); }
      if (data.family === 'preferences') {
        return { family: 'preferences' as const, ...parsePrivatePreferences(value, data.concern) };
      }
      check(isRecord(value) && !('sig' in value || 'id' in value), 'Expected an unsigned draft');
      const event = copyUnsigned(value);
      check(event.pubkey === e.pubkey && event.kind === data.kind, 'Mismatched draft');
      validateUnsigned(event);
      return { family: 'draft' as const, event };
    });
  }
}
