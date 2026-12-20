/**
 * The nostr account: a sigport session, its Signing and the Nostr session (social.ts, in a worker) for its pubkey.
 * Everything heavy (sigport, applesauce, @wubl/nostr) loads on first use, so the header can import
 * this at startup without touching audio or boot time. The active account is remembered by sigport
 * in localStorage; a keystore account stores only its pubkey and reopens its secret from the studio's
 * key vault (secrets.ts) on demand.
 */
import type { Sigport, SigportState, Row, View } from '@sigport/core';
import type { Settings, Signing, Review, ReviewDecision, WaveformSource } from '@wubl/nostr';
import type { Profile } from './profile.ts';
import type { SocialSession } from './social-client.ts';
import { setAddressRelays } from './address-relays.ts';

/** Desktop is detected like the agent bridge: by what its preload exposes. */
export const isDesktop = (): boolean => typeof window !== 'undefined' && !!(window.wublAgent || window.wublKeystore);

export type Method = 'extension' | 'passkey' | 'remote' | 'key' | 'readonly' | 'other';

export type { Profile };

export interface AccountState {
  status: 'idle' | 'loading' | 'ready';
  /** Hex pubkey of the active account, or null. */
  pubkey: string | null;
  npub: string | null;
  method: Method | null;
  /** Human label for how this account signs ("remote signer", "read-only", …). */
  methodLabel: string;
  readOnly: boolean;
  /** A passphrase key restored after reload signs only after unlock(passphrase). */
  locked: boolean;
  /**
   * What unlocks it: the key's own passphrase (an ncryptsec), the one for every key kept on this computer, or nothing
   * the person can type (`keystore`: the system keystore did not give the key; see AGENT › KEYS).
   */
  lockedBy: 'key' | 'keys' | 'keystore' | null;
  desktop: boolean;
  /** Ranked rows for the dialog (sigport's plan): shown first, then others. */
  rows: Row[];
  others: Row[];
  /** sigport's current screen, pairing and error, for the dialog's sub-views. */
  screen: SigportState['screen'];
  pairing: SigportState['pairing'];
  busy: boolean;
  error: string | null;
  profile: Profile;
  writeRelays: string[];
  servers: string[];
  /** The lookup of the account's own lists (kinds 0, 10002, 10063) ended: every relay asked answered, failed or timed out. */
  listsSettled: boolean;
  /** Relays that answered that lookup to the end (EOSE): a list not found there is missing, not late. */
  listsAnswered: string[];
  /** Contacts in the account's kind 3 list, or null before it is seen. */
  follows: number | null;
}

export const account: AccountState = $state({
  status: 'idle', pubkey: null, npub: null, method: null, methodLabel: '', readOnly: false, locked: false, lockedBy: null,
  desktop: false, rows: [], others: [], screen: { name: 'list' }, pairing: null, busy: false, error: null,
  profile: {}, writeRelays: [], servers: [], listsSettled: false, listsAnswered: [], follows: null,
});

/** Whether the SignIn dialog is open. Header owns the dialog; anything may open it. */
export const signInUi = $state({ open: false });
export const openSignIn = () => { signInUi.open = true; void loadAccount(); };
export const closeSignIn = () => { signInUi.open = false; session?.back(); };

let session: Sigport | null = null;
let keyStore: import('../secrets.ts').KeyStore | null = null;
let loading: Promise<Sigport> | null = null;
let client: SocialSession | null = null;
let settings: Settings | null = null;
let signing: Signing | null = null;
let clientFor: string | null = null;
let stopSettings: (() => void) | null = null;
let infoFor: SocialSession | null = null;

/** Guests have a separate device-local choice. Read it only when DISCOVER opens. */
const GUEST_WAVEFORM = 'wubl:nostr:guest:waveformSource';
let guestSource = $state<WaveformSource | null>(null);
let accountSource = $state<WaveformSource>('auto');

export function waveformSource(): WaveformSource {
  if (account.pubkey) return accountSource;
  if (guestSource) return guestSource;
  try {
    const saved = localStorage.getItem(GUEST_WAVEFORM);
    return saved === 'publisher' || saved === 'local' ? saved : 'auto';
  } catch { return 'auto'; }
}

/** A failed write leaves the current choice in effect. Never write to an account still connecting. */
export function setWaveformSource(source: WaveformSource): boolean {
  try {
    if (account.pubkey) {
      if (settings?.pubkey !== account.pubkey) return false;
      settings.update({ waveformSource: source });
    } else {
      localStorage.setItem(GUEST_WAVEFORM, source);
      guestSource = source;
    }
    return true;
  } catch { return false; }
}

/** Reviews start declined until a prompt UI registers; the SignerPrompt calls setReview. */
let reviewer: Review = () => ({ approved: false });
export function setReview(review: Review) { reviewer = review; }
const review: Review = (request, signal): ReviewDecision | Promise<ReviewDecision> => reviewer(request, signal);

const METHOD_LABEL: Record<Method, string> = {
  extension: 'browser extension', passkey: 'passkey', remote: 'remote signer', key: 'key on this device',
  readonly: 'read-only', other: 'signer',
};

function methodOf(type: string | undefined): Method {
  switch (type) {
    case 'extension': return 'extension';
    case 'nostr-connect': return 'remote';
    case 'ncryptsec': case 'wubl-keystore': return 'key';
    case 'readonly': return 'readonly';
    default: return type?.includes('passkey') ? 'passkey' : 'other';
  }
}

async function sync(s: Sigport, st: SigportState) {
  const { describeRows } = await import('@sigport/core');
  const rows = st.plan ? describeRows(s, st) : { shown: [], others: [] };
  account.rows = [...rows.shown];
  account.others = [...rows.others];
  account.screen = st.screen;
  account.pairing = st.pairing;
  account.busy = st.busy;
  account.error = st.error;
  account.status = st.status === 'detecting' ? 'loading' : 'ready';
  const active = st.active;
  const pubkey = active?.pubkey ?? null;
  const changed = pubkey !== account.pubkey;
  account.pubkey = pubkey;
  if (changed) {
    resetClient();
    accountSource = 'auto';
    account.profile = {}; account.writeRelays = []; account.servers = []; account.follows = null; account.npub = null;
    account.listsSettled = false; account.listsAnswered = [];
    if (pubkey) {
      const npub = (await import('nostr-tools/nip19')).npubEncode(pubkey);
      if (account.pubkey === pubkey) account.npub = npub;
    }
  }
  const type = (active?.constructor as { type?: string } | undefined)?.type;
  // RESEND asks a phone signer again while its first request is still open. applesauce's per-account queue would hold
  // the new request behind the unanswered one (until that one times out, 60 s), so a remote account runs requests directly.
  if (active && type === 'nostr-connect') (active as { disableQueue?: boolean }).disableQueue = true;
  account.method = active ? methodOf(type) : null;
  account.methodLabel = account.method ? (account.method === 'key' && type === 'wubl-keystore' ? 'key on this computer' : METHOD_LABEL[account.method]) : '';
  account.readOnly = account.method === 'readonly';
  account.locked = !!active && 'unlocked' in active && !(active as { unlocked: boolean }).unlocked;
  account.lockedBy = account.locked ? (type !== 'wubl-keystore' ? 'key' : keyStore?.lockedBy() === 'keystore' ? 'keystore' : 'keys') : null;
  if (changed && pubkey) void info();
}

/** Create (once) and detect the sigport session. Restores the remembered account. */
export function loadAccount(): Promise<Sigport> {
  return loading ??= (async () => {
    account.status = 'loading';
    account.desktop = isDesktop();
    const { createSession } = await import('./signin.ts');
    // Desktop keeps a key in the studio's vault, opened by the system keystore before anything asks for it.
    const secrets = account.desktop ? await import('../secrets.ts') : null;
    await secrets?.startVault();
    const keys = keyStore = secrets?.nostrKeys() ?? null;
    const s = await createSession({ desktop: account.desktop, keys, vault: secrets?.vault ?? null, storage: localStorage });
    session = s;
    s.subscribe(st => void sync(s, st));
    // A key the desktop app kept in its own file before moves into the vault as soon as the vault is open.
    const adopt = () => {
      const active = s.getState().active;
      if (keys && active && (active.constructor as { type?: string }).type === 'wubl-keystore' && !keys.lockedBy()) void keys.open(active.pubkey).catch(() => {});
    };
    // The vault can be unlocked from the agent panel too: a key waiting for it is no longer locked then.
    keys?.subscribe(() => { adopt(); void sync(s, s.getState()); });
    await sync(s, s.getState());
    await s.detect();
    adopt();
    return s;
  })();
}

/** Restore a remembered account at startup without loading anything when there is none. */
export async function restoreAccount() {
  const { hasStoredSession } = await import('./signin.ts');
  if (hasStoredSession(localStorage)) await loadAccount();
}

/** Pick a dialog row: extensions sign in at once; others open their view (pairing, key, read-only). */
export async function signIn(adapterId: string, opts: { autoPairing?: boolean } = {}) {
  const s = await loadAccount();
  await s.choose(adapterId, opts);
}

/** Run an action of the open view (e.g. 'save' on the key view, the bunker or read-only continue). */
export async function runAction(actionId: string, values: Record<string, string> = {}) {
  await (await loadAccount()).run(actionId, values);
}

export async function startPairing() { await (await loadAccount()).startPairing(); }

/** The phone signer's pairing relays: the defaults, the ones in use, and whether the person changed them. */
export function pairingRelays(): { defaults: readonly string[]; current: readonly string[]; changed: boolean } {
  return {
    defaults: session?.viewOf('remote')?.pairing?.relays ?? [],
    current: session?.pairingRelays('remote') ?? [],
    changed: session?.pairingRelaysChanged('remote') ?? false,
  };
}
/** Pair over these relays from now on (remembered) and make a new code; `null` goes back to the defaults. */
export async function setPairingRelays(urls: readonly string[] | null) { await session?.setPairingRelays(urls); }
/** Check one relay: whether it answers, and how fast. */
export async function checkRelay(url: string) { return (await loadAccount()).checkRelay(url); }
export function back() { session?.back(); }
export function dismissError() { session?.dismissError(); }
export function viewOf(adapterId: string): View | undefined { return session?.viewOf(adapterId); }

/** Unlock a restored passphrase key. On desktop an ncryptsec from before then moves into the studio's vault. */
export async function unlock(passphrase: string) {
  const active = session?.getState().active as { unlock?: (p: string) => Promise<void> } | null | undefined;
  if (active?.unlock) await (await import('./key-seal.ts')).unlockAccount(active as never, passphrase);
  if (session && active && account.desktop) {
    const [{ moveToVault }, secrets] = await Promise.all([import('./signin.ts'), import('../secrets.ts')]);
    await moveToVault(session, active, passphrase, secrets.nostrKeys(), secrets.vault).catch(() => false);
  }
  if (session) await sync(session, session.getState());
}

export function signOut() {
  session?.signOut();
  resetClient();
}

function resetClient() {
  stopSettings?.(); stopSettings = null; infoFor = null;
  client?.close();
  client = null; settings = null; signing = null; clientFor = null;
}

/**
 * e2e builds only (tests/e2e/nostr.mjs): a shorter upload stall timeout, so a Blossom server that never answers ends
 * TIMEOUT within the test. `import.meta.env.MODE` is replaced at build time; production keeps Blossom's 30 s.
 */
function e2eBlossomOptions(): { stallMs?: number } {
  if (import.meta.env.MODE !== 'e2e') return {};
  const ms = Number(localStorage.getItem('wubl:e2e:blossom-stall-ms'));
  return ms > 0 ? { stallMs: ms } : {};
}

type Live = { client: SocialSession; settings: Settings; signing: Signing };
let making: Promise<Live | null> | null = null;

function ensure(): Promise<Live | null> {
  const pubkey = account.pubkey;
  if (pubkey && clientFor === pubkey && client && settings && signing) return Promise.resolve({ client, settings, signing });
  // One in-flight build per pubkey, so concurrent callers share a client instead of leaking one.
  return making ??= (async () => {
    try {
      const s = await loadAccount();
      const pk = account.pubkey;
      if (!pk) return null;
      if (clientFor !== pk || !client || !settings || !signing) {
        resetClient();
        const [{ Settings, warmupVerification }, { sessionSigning }, { openSocial }] = await Promise.all([import('@wubl/nostr'), import('@wubl/nostr/sigport'), import('./social-client.ts')]);
        if (account.pubkey !== pk) return null;
        const own = new Settings(pk, localStorage);
        const opened = await openSocial({ owner: pk, settings: own.current, blossom: e2eBlossomOptions() });
        if (account.pubkey !== pk) { opened.close(); return null; }
        settings = own;
        // Signing checks signatures in this thread: the fast verifier is several times shorter than the fallback.
        void warmupVerification();
        client = opened;
        const sub = own.changes$.subscribe(values => {
          accountSource = values.waveformSource;
          void opened.configure(values).catch(() => {});
        });
        stopSettings = () => sub.unsubscribe();
        signing = sessionSigning(s, settings, review);
        clientFor = pk;
        // Module addresses are looked up on this account's relays (not the public defaults) from now on.
        setAddressRelays(() => clientFor === pk ? settings?.current.relays : undefined);
      }
      return { client: client!, settings: settings!, signing: signing! };
    } finally { making = null; }
  })();
}

/** The active account's Nostr session (settings persisted per pubkey in localStorage), or null. */
export async function nostrSocial(): Promise<SocialSession | null> { return (await ensure())?.client ?? null; }
/** The Signing for the active account; reviews go through setReview's callback. Null when signed out or read-only. */
export async function nostrSigning(): Promise<Signing | null> {
  const e = await ensure();
  // A passphrase key restored after reload would wait for its passphrase inside the signer: unlock first.
  return e && !account.readOnly && !account.locked ? e.signing : null;
}
export async function nostrSettings(): Promise<Settings | null> { return (await ensure())?.settings ?? null; }

/** Profile (kind 0), write relays (10002) and Blossom servers (10063) for the active account. */
export async function info() {
  const e = await ensure();
  if (!e || infoFor === e.client) return;
  const from = infoFor = e.client;
  await from.lists(l => {
    if (client !== from) return;
    if (l.profile) account.profile = l.profile;
    if (l.writeRelays) account.writeRelays = l.writeRelays;
    if (l.servers) account.servers = l.servers;
    if (l.follows !== undefined) account.follows = l.follows;
    account.listsAnswered = l.answered;
    account.listsSettled = l.settled;
  }).catch(() => {});
}
