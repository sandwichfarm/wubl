/**
 * Sign in with ChatGPT, ChatGPT plan usage: the OAuth side. Only OpenAI's documented route for open-source, locally
 * hosted apps (https://developers.openai.com/siwc/token-sharing-open-source):
 *
 * - authorization code + PKCE (S256) with fresh state and nonce per attempt, opened in the system browser, the reply
 *   coming back to a 127.0.0.1 loopback listener at /auth/callback (desktop only: the main process listens);
 * - first sign-in registers with `client_id=dynamic_agent_client` and gets an issued `oaiapp_…` client id back,
 *   reused afterwards; every request carries this install's `ext_agent_host_id`;
 * - the ID token is checked against OpenAI's JWKS (signature, issuer, audience, expiry, nonce), and plan usage only
 *   counts when the granted scopes include `chatgpt.tokens.use.direct`;
 * - access tokens last an hour and are refreshed shortly before; the refresh token rotates, so refreshes for one
 *   sign-in run one at a time; sign-out revokes the refresh token and forgets the tokens.
 *
 * Tokens are sealed by the key vault before they leave the page; the desktop app keeps the sealed record in a
 * file only this user can read. They never go into localStorage, IndexedDB, logs or URLs.
 */
import { b64, unb64 } from './vault.ts';

export const ISSUER = 'https://auth.openai.com';
export const AUTHORIZE_URL = `${ISSUER}/api/accounts/authorize`;
export const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
export const DISCOVERY_URL = `${ISSUER}/.well-known/openid-configuration`;
/** From the discovery document, as of December 2026; read from it at sign-out when it can be. */
export const REVOKE_URL = `${ISSUER}/api/accounts/oauth/revoke`;
export const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
export const API = 'https://api.openai.com/v1';
export const RESOURCE = API;
export const REGISTER_CLIENT = 'dynamic_agent_client';
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
export const APP_NAME = 'wubl';
export const USAGE_URL = 'https://chatgpt.com/settings/usage';
/** Refresh this long before the access token runs out. */
const REFRESH_MARGIN_MS = 5 * 60_000;

/** What the page keeps about a sign-in, outside the vault: no tokens. */
export interface PlanAccount {
  /** The issued client id (`oaiapp_…`), bound to the user and the workspace picked at registration. */
  readonly clientId: string;
  /** The verified ID token's subject: the account's identity. */
  readonly sub: string;
  readonly email: string;
  /** Tokens are held (in the sealed file). False after sign-out or when the session ended. */
  readonly signedIn: boolean;
  /** The grant includes plan usage. */
  readonly planUse: boolean;
}

/** The tokens, as sealed into the desktop file. */
export interface TokenSet {
  readonly access: string;
  readonly refresh: string;
  /** Kept for `id_token_hint` on the next sign-in. */
  readonly idToken: string;
  readonly expiresAt: number;
  readonly scopes: readonly string[];
  readonly savedAt: number;
}

export class PlanError extends Error {
  /**
   * `ended`: the refresh token is no longer usable: sign in again. `client`: the client registration is wrong.
   * `denied`: the person declined. `invalid`: the reply failed a check. `transient`: try again later.
   */
  constructor(message: string, readonly kind: 'ended' | 'client' | 'denied' | 'invalid' | 'transient', readonly code?: string) { super(message); }
}

type Fetch = typeof fetch;

/**
 * fetch for auth.openai.com: through the desktop main process when it offers it (the sign-in endpoints send no CORS
 * header for the page to read, the keys document in particular), else the page's own fetch.
 */
const authFetch: Fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const bridge = typeof window !== 'undefined' ? window.wublChatGPT : undefined;
  if (!bridge?.auth) return fetch(input, init);
  const body = init?.body instanceof URLSearchParams ? init.body.toString() : typeof init?.body === 'string' ? init.body : undefined;
  const r = await bridge.auth({ url: String(input), method: (init?.method as 'GET' | 'POST' | undefined) ?? 'GET', ...(body !== undefined ? { body } : {}) });
  return new Response([101, 204, 205, 304].includes(r.status) ? null : r.body, { status: r.status });
}) as Fetch;

let planSeq = 0;
/**
 * fetch for the plan's two API calls (GET /v1/models, POST /v1/responses): through the desktop main process when it
 * offers it, because the page's own request is refused (net::ERR_FAILED) once a real plan token is sent. The reply is a
 * normal streaming Response; aborting the signal stops the request in the main process. Else the page's own fetch.
 */
export const planFetch: Fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const bridge = typeof window !== 'undefined' ? window.wublChatGPT : undefined;
  if (!bridge?.api || !bridge.apiAbort) return fetch(input, init);
  const api = bridge.api.bind(bridge);
  const abort = bridge.apiAbort.bind(bridge);
  const url = new URL(String(input));
  const token = (new Headers(init?.headers).get('Authorization') ?? '').replace(/^Bearer /, '');
  const signal = init?.signal ?? undefined;
  const aborted = () => new DOMException('Aborted', 'AbortError');
  if (signal?.aborted) throw aborted();
  const id = `p${++planSeq}-${random(9)}`;
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  let open = true;
  const finish = (err?: unknown) => {
    if (!open) return;
    open = false;
    signal?.removeEventListener('abort', onAbort);
    try { if (err === undefined) ctrl.close(); else ctrl.error(err); } catch { /* already settled */ }
  };
  const body = new ReadableStream<Uint8Array>({ start(c) { ctrl = c; }, cancel() { open = false; signal?.removeEventListener('abort', onAbort); void abort(id); } });
  let rejectHead: ((e: unknown) => void) | undefined;
  function onAbort() { void abort(id); finish(aborted()); rejectHead?.(aborted()); }
  signal?.addEventListener('abort', onAbort, { once: true });
  const req = { id, path: url.pathname, method: (init?.method ?? 'GET') as 'GET' | 'POST', token, ...(typeof init?.body === 'string' ? { body: init.body } : {}) };
  let head: { status: number; headers: Record<string, string> };
  try {
    head = await new Promise((resolve, reject) => {
      rejectHead = reject;
      api(req, (ev) => {
        if (ev.type === 'chunk') { if (open) try { ctrl.enqueue(ev.data); } catch { /* cancelled */ } }
        else if (ev.type === 'end') finish();
        else finish(signal?.aborted ? aborted() : new TypeError(ev.message));
      }).then(resolve, reject);
    });
  } catch (e) {
    finish(aborted());
    if (signal?.aborted) throw aborted();
    // Like fetch: a request that never got an answer is a TypeError (a network failure to retry).
    throw new TypeError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
  }
  return new Response([101, 204, 205, 304].includes(head.status) ? null : body, { status: head.status, headers: head.headers });
}) as Fetch;

const enc = new TextEncoder();
const b64url = (b: Uint8Array): string => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string): Uint8Array<ArrayBuffer> => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
const random = (n = 32): string => b64url(crypto.getRandomValues(new Uint8Array(n)));

// ------------------------------------------------------------ authorization request

export interface Attempt {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly redirectUri: string;
  /** The issued client id this attempt reauthorizes, or null for a first registration. */
  readonly clientId: string | null;
}

export async function newAttempt(port: number, clientId: string | null): Promise<Attempt & { challenge: string }> {
  const verifier = random(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
  return { state: random(), nonce: random(), verifier, challenge, redirectUri: `http://127.0.0.1:${port}/auth/callback`, clientId };
}

/**
 * The authorize URL. A first registration sends `dynamic_agent_client` and the app's name; a returning sign-in sends
 * the issued client id and the hints, never the name. `consent` asks again for plan usage after it was declined.
 */
export function authorizeUrl(a: Attempt & { challenge: string }, hostId: string, o: { idTokenHint?: string; loginHint?: string; consent?: boolean } = {}): string {
  const q = new URLSearchParams({
    client_id: a.clientId ?? REGISTER_CLIENT,
    ...(a.clientId ? {} : { agent_name_hint: APP_NAME }),
    ext_agent_host_id: hostId,
    ...(a.clientId && o.idTokenHint ? { id_token_hint: o.idTokenHint } : {}),
    ...(a.clientId && o.loginHint ? { login_hint: o.loginHint } : {}),
    response_type: 'code',
    redirect_uri: a.redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state: a.state,
    nonce: a.nonce,
    code_challenge_method: 'S256',
    code_challenge: a.challenge,
    ...(o.consent ? { prompt: 'consent' } : {}),
  });
  return `${AUTHORIZE_URL}?${q}`;
}

/** The callback's query, checked against the attempt: returns the code and the client id to exchange it with. */
export function readCallback(q: Record<string, string | undefined>, a: Attempt): { code: string; clientId: string } {
  if (!q.state || q.state !== a.state) throw new PlanError('The sign-in reply did not match this attempt.', 'invalid');
  if (q.error === 'access_denied') throw new PlanError('Sign-in was declined.', 'denied', q.error);
  if (q.error) throw new PlanError(`Sign-in failed: ${q.error_description || q.error}`, 'invalid', q.error);
  if (!q.code) throw new PlanError('The sign-in reply had no code.', 'invalid');
  if (a.clientId) {
    // Reauthorization: the client id may be left out; a different one is refused, never swapped in.
    if (q.client_id && q.client_id !== a.clientId) throw new PlanError('The sign-in came back for a different registration.', 'invalid');
    return { code: q.code, clientId: a.clientId };
  }
  if (!q.client_id || q.client_id === REGISTER_CLIENT) throw new PlanError('Registration did not complete (no client id came back).', 'invalid');
  return { code: q.code, clientId: q.client_id };
}

// ------------------------------------------------------------ token endpoint

interface TokenReply { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }

const TERMINAL = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

async function tokenRequest(form: Record<string, string>, f: Fetch, signal?: AbortSignal): Promise<TokenReply> {
  let res: Response;
  try {
    res = await f(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form), signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new PlanError(`Could not reach OpenAI to sign in (${e instanceof Error ? e.message : String(e)}).`, 'transient');
  }
  let j: TokenReply = {};
  try { j = (await res.json()) as TokenReply; } catch { /* not JSON */ }
  if (res.ok && j.access_token) return j;
  const code = typeof j.error === 'string' ? j.error : (j as { error?: { code?: string } }).error?.code;
  if (code && TERMINAL.has(code)) throw new PlanError('The ChatGPT session ended. Sign in again.', 'ended', code);
  if (code === 'invalid_client') throw new PlanError('OpenAI did not accept this registration (invalid_client).', 'client', code);
  if (res.status >= 500 || res.status === 429) throw new PlanError(`OpenAI could not sign in right now (${res.status}).`, 'transient', code);
  throw new PlanError(`Sign-in failed: ${j.error_description || code || res.status}`, 'invalid', code);
}

const tokenSet = (j: TokenReply, prev?: TokenSet, now = Date.now()): TokenSet => ({
  access: j.access_token!,
  refresh: j.refresh_token ?? prev?.refresh ?? '',
  idToken: j.id_token ?? prev?.idToken ?? '',
  expiresAt: now + (j.expires_in ?? 3600) * 1000,
  scopes: j.scope ? j.scope.split(/\s+/).filter(Boolean) : (prev?.scopes ?? []),
  savedAt: now,
});

export async function exchange(code: string, clientId: string, a: Attempt, f: Fetch = authFetch, now = Date.now()): Promise<TokenSet> {
  const j = await tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: a.verifier, redirect_uri: a.redirectUri, resource: RESOURCE }, f);
  if (!j.id_token) throw new PlanError('OpenAI sent no ID token.', 'invalid');
  return tokenSet(j, undefined, now);
}

/** Refresh: the issued client id (never `dynamic_agent_client`), no scope, keeps the grant. */
export async function refresh(set: TokenSet, clientId: string, f: Fetch = authFetch, now = Date.now()): Promise<TokenSet> {
  if (!set.refresh) throw new PlanError('The ChatGPT session ended. Sign in again.', 'ended');
  const j = await tokenRequest({ grant_type: 'refresh_token', client_id: clientId, refresh_token: set.refresh, resource: RESOURCE }, f);
  return tokenSet(j, set, now);
}

/**
 * Revoke the refresh token. Resolves to whether OpenAI confirmed it (an empty 200, even for a token already dead).
 * Network failures and 5xx are retried with backoff a few times.
 */
export async function revoke(set: TokenSet, clientId: string, f: Fetch = authFetch, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  if (!set.refresh) return true;
  let url = REVOKE_URL;
  try {
    const d = (await (await f(DISCOVERY_URL)).json()) as { revocation_endpoint?: unknown };
    if (typeof d.revocation_endpoint === 'string' && d.revocation_endpoint.startsWith(`${ISSUER}/`)) url = d.revocation_endpoint;
  } catch { /* the known endpoint */ }
  for (let i = 0; i < 4; i++) {
    try {
      const res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: set.refresh, token_type_hint: 'refresh_token', client_id: clientId }) });
      if (res.ok) return true;
      if (res.status < 500) return false;
    } catch { /* network: retry */ }
    if (i < 3) await wait(500 * 2 ** i);
  }
  return false;
}

export const needsRefresh = (set: TokenSet, now = Date.now()): boolean => set.expiresAt - now < REFRESH_MARGIN_MS;
export const planAllowed = (scopes: readonly string[]): boolean => scopes.includes(PLAN_SCOPE);

// ------------------------------------------------------------ ID token

export interface IdClaims { readonly sub: string; readonly email: string }
interface Jwk { kid?: string; kty: string; n?: string; e?: string; alg?: string; use?: string }

/** Check the ID token: RS256 signature against OpenAI's keys, issuer, audience (the issued client id), expiry and nonce. */
export async function verifyIdToken(token: string, o: { clientId: string; nonce: string; jwks: { keys: Jwk[] }; now?: number }): Promise<IdClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new PlanError('The ID token is malformed.', 'invalid');
  let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(unb64url(parts[0]!)));
    claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1]!)));
  } catch { throw new PlanError('The ID token is malformed.', 'invalid'); }
  if (header.alg !== 'RS256') throw new PlanError(`The ID token uses ${header.alg ?? 'no'} signature.`, 'invalid');
  const jwk = o.jwks.keys.find((k) => k.kty === 'RSA' && (!header.kid || k.kid === header.kid));
  if (!jwk) throw new PlanError('No OpenAI key matches the ID token.', 'invalid');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]!), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new PlanError('The ID token signature is not OpenAI\'s.', 'invalid');
  const now = (o.now ?? Date.now()) / 1000;
  const aud = claims.aud;
  if (claims.iss !== ISSUER) throw new PlanError('The ID token is from another issuer.', 'invalid');
  if (!(aud === o.clientId || (Array.isArray(aud) && aud.includes(o.clientId)))) throw new PlanError('The ID token is for another client.', 'invalid');
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new PlanError('The ID token has expired.', 'invalid');
  if (claims.nonce !== o.nonce) throw new PlanError('The ID token does not match this sign-in.', 'invalid');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new PlanError('The ID token has no subject.', 'invalid');
  return { sub: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' };
}

export async function fetchJwks(f: Fetch = authFetch): Promise<{ keys: Jwk[] }> {
  const res = await f(JWKS_URL);
  if (!res.ok) throw new PlanError(`Could not read OpenAI's keys (${res.status}).`, 'transient');
  return (await res.json()) as { keys: Jwk[] };
}

// ------------------------------------------------------------ models

export interface PlanModel { readonly slug: string; readonly name: string }

/** The account's model catalog, in OpenAI's order: the ones meant for a picker. A catalog, not a promise of access. */
export async function planModels(access: string, f: Fetch = planFetch, signal?: AbortSignal): Promise<PlanModel[]> {
  const res = await f(`${API}/models`, { headers: { Authorization: `Bearer ${access}` }, signal });
  if (!res.ok) {
    // Say what OpenAI said: an empty picker with no reason gives the person nothing to act on.
    const text = await res.text().catch(() => '');
    let why = '';
    try { const b = JSON.parse(text) as { error?: { message?: string; code?: string } | string; detail?: unknown }; why = typeof b.error === 'string' ? b.error : b.error?.message || b.error?.code || (typeof b.detail === 'string' ? b.detail : ''); } catch { why = text.slice(0, 200); }
    throw new PlanError(`Could not list models (${res.status}${why ? `: ${why}` : ''}).`, res.status >= 500 ? 'transient' : 'invalid');
  }
  const j = (await res.json()) as { models?: { slug?: string; display_name?: string; visibility?: string }[] };
  const all = Array.isArray(j.models) ? j.models : [];
  const list = all.filter((m) => m.visibility === 'list' && typeof m.slug === 'string').map((m) => ({ slug: m.slug!, name: m.display_name || m.slug! }));
  if (!list.length) throw new PlanError(Array.isArray(j.models) ? `OpenAI listed ${all.length} model${all.length === 1 ? '' : 's'} for this account, none for display.` : `OpenAI's model list came back in an unexpected shape (${Object.keys(j ?? {}).slice(0, 5).join(', ') || 'empty'}).`, 'invalid');
  return list;
}

// ------------------------------------------------------------ one sign-in's tokens while the app runs

/**
 * The live tokens of one connection: hands out a fresh access token, refreshing when it is about to run out.
 * Refreshes are chained, so two requests never spend the same rotating refresh token. `persist` writes each new
 * set (sealed) before it is used.
 */
export class PlanSession {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(public set: TokenSet, private readonly clientId: string, private readonly persist: (s: TokenSet) => Promise<void>, private readonly f: Fetch = authFetch) {}

  /** A usable access token. `force`: refresh even if it looks valid (the API refused it). */
  token(force = false): Promise<string> {
    const run = async (): Promise<string> => {
      if (!force && !needsRefresh(this.set)) return this.set.access;
      const next = await refresh(this.set, this.clientId, this.f);
      await this.persist(next);
      this.set = next;
      return next.access;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
}

// ------------------------------------------------------------ the desktop bridge

/** What the desktop app's preload exposes (apps/desktop/chatgpt.cjs). Absent in the browser: there is no plan sign-in on the web. */
export interface ChatGPTBridge {
  host(): Promise<string>;
  read(id: string): Promise<unknown>;
  write(id: string, data: unknown): Promise<void>;
  listen(): Promise<number>;
  open(url: string): Promise<Record<string, string>>;
  reopen(url: string): Promise<void>;
  cancel(): Promise<void>;
  usage(): Promise<void>;
  /** OpenAI's sign-in endpoints, called by the main process (they send no CORS header for the page). */
  auth?(req: { url: string; method?: 'GET' | 'POST'; body?: string }): Promise<{ status: number; body: string }>;
  /** The plan's API calls, made by the main process; the body streams back through `onEvent`. */
  api?(req: { id: string; path: string; method: 'GET' | 'POST'; token: string; body?: string }, onEvent: (ev: PlanApiEvent) => void): Promise<{ status: number; headers: Record<string, string> }>;
  apiAbort?(id: string): Promise<void>;
}
export type PlanApiEvent = { type: 'chunk'; data: Uint8Array } | { type: 'end' } | { type: 'error'; message: string };
declare global { interface Window { wublChatGPT?: ChatGPTBridge } }

export const chatgptBridge = (): ChatGPTBridge | null => (typeof window !== 'undefined' ? window.wublChatGPT ?? null : null);
/** The flag: ChatGPT plan sign-in exists only where the desktop bridge does. The web build never has it. */
export const planAvailable = (): boolean => chatgptBridge() !== null;
/** Manage usage: ChatGPT's usage settings, through the system browser. */
export const openUsage = (): void => { void chatgptBridge()?.usage(); };
