// Headless end-to-end check of the ChatGPT plan connection (Sign in with ChatGPT, plan usage) in the built studio.
// Never opens a visible window. OpenAI is mocked with page.route; the desktop preload bridge (window.wublChatGPT) is
// a fake installed before the studio loads, its sealed file kept in Node.
//
//  2. web build: no bridge, so the provider is disabled ("· desktop app") and the web note shows;
//  5. sign-in: vault set up, NEW CONNECTION → ChatGPT plan → Continue with ChatGPT; the authorize URL, PKCE, the
//     RS256 ID token, the sealed file; welcome modal, account, PLAN USE ALLOWED, the model catalog; then a turn on
//     the Responses API (store false, stream true, the whole history resent, nothing forbidden) with a tool call,
//     and the usage meter;
//  6. limit reached (response.failed), unretried, plan row paused;  7. model not on the plan (400);
//  8. the session ended (refresh refused);  9. sign in again (returning client id) and SIGN OUT (revoke).
//  (Step numbers follow the test plan: 1 starts the preview server, 3 and 4 are the fake bridge and the mocks.)
//
//   WUBL_PORT=4392 node tests/e2e/chatgpt-plan.mjs     (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const shotDir = join(root, 'docs/chatgpt-plan');
mkdirSync(shotDir, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
/** Problems the mocks saw in what the app sent: each one fails the run. */
const violations = [];
const violate = (what) => { violations.push(what); console.log(`FAIL  mock: ${what}`); };

const PASS = 'correct horse battery staple';
const HOST = 'urn:uuid:3f1c2a9e-5b7d-4e8a-9c0b-1d2e3f4a5b6c';
const CLIENT = 'oaiapp_test';
const EMAIL = 'listener@example.test';
const SUB = 'user-test-1234';
const ISSUER = 'https://auth.openai.com';
const API = 'https://api.openai.com/v1';
const KID = 'test-key-1';

// ---- OpenAI's signing key (the ID token is checked against the JWKS below)
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const b64url = (b) => Buffer.from(b).toString('base64url');
function idToken(claims) {
  const head = b64url(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64url(sig)}`;
}

// ---- what the OAuth side holds
const oauth = {
  authorizes: [], // parsed authorize URLs
  pending: null, // { code, nonce, challenge, redirect }
  access: null, refresh: null, issued: [], // every token string handed out
  refreshes: 0, refreshFails: false, revokes: [],
};
const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const tok = (p) => `${p}_${randomBytes(12).toString('hex')}`;
function issue(withId) {
  oauth.access = tok('at'); oauth.refresh = tok('rt');
  oauth.issued.push(oauth.access, oauth.refresh);
  const now = Math.floor(Date.now() / 1000);
  const id = withId ? idToken({ iss: ISSUER, aud: CLIENT, sub: SUB, email: EMAIL, nonce: oauth.pending.nonce, iat: now, exp: now + 3600 }) : undefined;
  if (id) oauth.issued.push(id);
  // A minute: inside the five-minute margin, so every request refreshes first (rotating the refresh token).
  return { access_token: oauth.access, refresh_token: oauth.refresh, ...(id ? { id_token: id } : {}), expires_in: 60, token_type: 'Bearer', scope: SCOPE };
}

/** Node side of `bridge.open(url)`: check the authorize URL, answer as the loopback callback would. */
function authorize(url) {
  const u = new URL(url);
  const q = Object.fromEntries(u.searchParams);
  const first = oauth.authorizes.length === 0;
  oauth.authorizes.push(q);
  const want = {
    origin: `${u.origin}${u.pathname}` === `${ISSUER}/api/accounts/authorize`,
    client_id: q.client_id === (first ? 'dynamic_agent_client' : CLIENT),
    agent_name_hint: first ? q.agent_name_hint === 'wubl' : q.agent_name_hint === undefined,
    ext_agent_host_id: q.ext_agent_host_id === HOST,
    redirect_uri: q.redirect_uri === 'http://127.0.0.1:1455/auth/callback',
    response_type: q.response_type === 'code',
    code_challenge_method: q.code_challenge_method === 'S256' && /^[\w-]{43}$/.test(q.code_challenge ?? ''),
    scope: (q.scope ?? '').split(' ').includes('chatgpt.tokens.use.direct') && (q.scope ?? '').split(' ').includes('openid'),
    resource: q.resource === API,
    state_nonce: !!q.state && !!q.nonce,
  };
  const bad = Object.entries(want).filter(([, ok]) => !ok).map(([k]) => k);
  if (bad.length) violate(`authorize URL #${oauth.authorizes.length}: ${bad.join(', ')} (${url})`);
  oauth.pending = { code: tok('code'), nonce: q.nonce, challenge: q.code_challenge, redirect: q.redirect_uri };
  return { code: oauth.pending.code, state: q.state, ...(first ? { client_id: CLIENT } : {}), scope: SCOPE };
}

// ---- the Responses API
const api = { mode: 'normal', requests: [], models: 0 };
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const FORBIDDEN = ['previous_response_id', 'temperature', 'top_p', 'max_output_tokens'];
function checkBody(b, auth) {
  const bad = [];
  if (auth !== `Bearer ${oauth.access}`) bad.push(`authorization ${auth?.slice(0, 20)}… is not the current access token`);
  if (b.store !== false) bad.push(`store ${b.store}`);
  if (b.stream !== true) bad.push(`stream ${b.stream}`);
  for (const k of FORBIDDEN) if (k in b) bad.push(`${k} sent`);
  if ((b.input ?? []).some((i) => i.role === 'system')) bad.push('a system message in input');
  if (bad.length) violate(`/v1/responses #${api.requests.length}: ${bad.join(', ')}`);
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
const json = (route, status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function routeAuth(route) {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const path = new URL(req.url()).pathname;
  if (path === '/.well-known/jwks.json') return json(route, 200, { keys: [jwk] });
  if (path === '/.well-known/openid-configuration') return json(route, 200, { issuer: ISSUER, revocation_endpoint: `${ISSUER}/api/accounts/oauth/revoke`, jwks_uri: `${ISSUER}/.well-known/jwks.json` });
  const form = Object.fromEntries(new URLSearchParams(req.postData() ?? ''));
  if (path === '/api/accounts/oauth/revoke') { oauth.revokes.push(form); return route.fulfill({ status: 200, headers: cors, body: '' }); }
  if (path === '/api/accounts/oauth/token') {
    if (form.grant_type === 'authorization_code') {
      const p = oauth.pending;
      const pkce = p && createHash('sha256').update(form.code_verifier ?? '').digest('base64url') === p.challenge;
      if (!p || form.code !== p.code || !pkce || form.client_id !== CLIENT || form.redirect_uri !== p.redirect || form.resource !== API) {
        violate(`token exchange: code ${form.code === p?.code} pkce ${pkce} client ${form.client_id} redirect ${form.redirect_uri} resource ${form.resource}`);
        return json(route, 400, { error: 'invalid_grant' });
      }
      return json(route, 200, issue(true));
    }
    if (form.grant_type === 'refresh_token') {
      oauth.refreshes++;
      if (form.client_id !== CLIENT || form.scope !== undefined || form.resource !== API) violate(`refresh: client ${form.client_id} scope ${form.scope} resource ${form.resource}`);
      if (oauth.refreshFails || form.refresh_token !== oauth.refresh) return json(route, 400, { error: 'invalid_grant', error_description: 'refresh token is no longer valid' });
      return json(route, 200, issue(false));
    }
  }
  violate(`unexpected auth request ${req.method()} ${path}`);
  return json(route, 404, { error: 'not_found' });
}

async function routeApi(route) {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const path = new URL(req.url()).pathname;
  const auth = (await req.allHeaders()).authorization;
  if (path === '/v1/models') {
    api.models++;
    if (auth !== `Bearer ${oauth.access}`) violate(`/v1/models with ${auth?.slice(0, 20)}…`);
    return json(route, 200, { models: [{ slug: 'gpt-test-a', display_name: 'GPT Test A', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }, { slug: 'gpt-test-b', display_name: 'GPT Test B', visibility: 'list' }] });
  }
  if (path !== '/v1/responses') { violate(`unexpected API request ${path}`); return json(route, 404, {}); }
  const b = JSON.parse(req.postData() ?? '{}');
  api.requests.push({ mode: api.mode, body: b });
  checkBody(b, auth);
  const stream = (events) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse(events) });
  const usage = { input_tokens: 1200, output_tokens: 30, input_tokens_details: { cached_tokens: 800 }, output_tokens_details: { reasoning_tokens: 0 } };
  if (api.mode === 'limit') return stream([{ type: 'response.created', response: { id: 'resp_l', status: 'in_progress' } }, { type: 'response.failed', response: { id: 'resp_l', status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'You have reached your usage limit.' } } }]);
  if (api.mode === 'model') return json(route, 400, { error: { code: 'subscription_sharing_unsupported_capability', param: 'model', message: 'This model is not available on your plan.', type: 'invalid_request_error' } });
  const input = b.input ?? [];
  const last = input.at(-1);
  if (last?.type === 'message' && last.role === 'user') {
    const item = { type: 'function_call', id: 'fc_1', call_id: 'call_1', namespace: 'wubl', name: 'get_session', arguments: '{}', status: 'completed' };
    return stream([
      { type: 'response.created', response: { id: 'resp_1', status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '' } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: 'resp_1', status: 'completed', model: b.model, usage } },
    ]);
  }
  const text = 'The session has eight tracks. All good from here.';
  const msg = { type: 'message', id: 'msg_2', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
  return stream([
    { type: 'response.created', response: { id: 'resp_2', status: 'in_progress' } },
    { type: 'response.output_text.delta', item_id: 'msg_2', output_index: 0, content_index: 0, delta: text },
    { type: 'response.output_item.done', output_index: 0, item: msg },
    { type: 'response.completed', response: { id: 'resp_2', status: 'completed', model: b.model, usage } },
  ]);
}

// ---- the fake desktop bridge's file, kept here
const files = new Map();
const writes = [];
const bridgeOps = { host: 0, listen: 0, opened: 0 };

let page;
try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  const openAgent = async (p) => {
    await p.mouse.click(700, 450);
    await p.waitForFunction(() => !!window.__wubl, null, { timeout: 20000 });
    await p.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await p.locator('[data-agent]').waitFor({ timeout: 10000 });
  };
  const fresh = async (p) => {
    await p.goto(`http://127.0.0.1:${PORT}/?starter`);
    await p.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-agent'); localStorage.clear(); });
    await p.reload();
    await openAgent(p);
  };

  // ======== 2. Web build: no bridge
  {
    const web = await context.newPage();
    web.on('pageerror', (e) => errors.push(String(e)));
    await fresh(web);
    await web.locator('[data-connections]').click();
    const note = await web.locator('[data-conn-page] [data-plan-web]').textContent().catch(() => '');
    await web.locator('[data-conn-page] [data-conn-new]').click();
    const opt = web.locator('[data-provider] option[value="chatgpt-plan"]');
    const label = (await opt.textContent()) ?? '';
    const disabled = await opt.evaluate((o) => o.disabled);
    check('2 web: ChatGPT plan provider is disabled with "· desktop app"', disabled && /ChatGPT plan · desktop app/.test(label), label);
    check('2 web: data-plan-web explains the desktop app', /ChatGPT plan.*works in the wubl desktop app/.test(note ?? ''), note?.trim());
    await web.close();
  }

  // ======== 5. Desktop (fake bridge): sign in
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.exposeFunction('__bridge', (op, id, data) => {
    if (op === 'read') return files.get(id) ?? null;
    if (op === 'write') { writes.push({ id, data }); if (data === null) files.delete(id); else files.set(id, data); return null; }
    if (op === 'host') { bridgeOps.host++; return HOST; }
    if (op === 'listen') { bridgeOps.listen++; return 1455; }
    return null;
  });
  await page.exposeFunction('__authorize', (url) => { bridgeOps.opened++; return authorize(url); });
  await page.addInitScript(() => {
    // Like the main process's api(): only the plan's two calls, the body streamed back by id, Stop aborts.
    const inflight = new Map();
    window.__apiCalls = [];
    window.wublChatGPT = {
      api: async (req, onEvent) => {
        const ok = (req.path === '/v1/models' && req.method === 'GET' && req.body === undefined) || (req.path === '/v1/responses' && req.method === 'POST' && typeof req.body === 'string');
        if (!ok) throw new Error('Not an allowed OpenAI API request');
        window.__apiCalls.push(`${req.method} ${req.path}`);
        const ac = new AbortController();
        inflight.set(req.id, ac);
        const res = await fetch('https://api.openai.com' + req.path, { method: req.method, signal: ac.signal, headers: { Authorization: 'Bearer ' + req.token, Accept: req.body !== undefined ? 'text/event-stream' : 'application/json', ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(req.body !== undefined ? { body: req.body } : {}) });
        void (async () => {
          try {
            if (res.body) { const r = res.body.getReader(); for (;;) { const { done, value } = await r.read(); if (done) break; onEvent({ type: 'chunk', data: value }); } }
            onEvent({ type: 'end' });
          } catch (e) { onEvent({ type: 'error', message: ac.signal.aborted ? 'Aborted' : String(e) }); } finally { inflight.delete(req.id); }
        })();
        return { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? '' } };
      },
      apiAbort: async (id) => { inflight.get(id)?.abort(); inflight.delete(id); },
      host: () => window.__bridge('host'),
      read: (id) => window.__bridge('read', id),
      write: (id, data) => window.__bridge('write', id, data ?? null),
      listen: () => window.__bridge('listen'),
      open: (url) => window.__authorize(url),
      reopen: async () => {},
      cancel: async () => {},
      usage: async () => {},
    };
  });
  await page.route(`${ISSUER}/**`, routeAuth);
  await page.route(`${API}/**`, routeApi);
  await fresh(page);

  // The vault first: the sign-in is sealed with it.
  await page.locator('[data-connections]').click();
  check('5 desktop: no web note when the bridge is there', (await page.locator('[data-plan-web]').count()) === 0);
  await page.locator('[data-conn-page] [data-protect]').click();
  await page.locator('[data-pass1]').fill(PASS);
  await page.locator('[data-pass2]').fill(PASS);
  await page.locator('[data-encrypt]').click();
  await page.locator('[data-agent] textarea').waitFor({ timeout: 15000 });

  await page.locator('[data-connections]').click();
  await page.locator('[data-conn-page] [data-conn-new]').click();
  await page.locator('[data-provider]').selectOption('chatgpt-plan');
  check('5 sign-in: the form offers Continue with ChatGPT, no SAVE before signing in', (await page.locator('[data-chatgpt-signin]').count()) === 1 && (await page.locator('[data-save]').count()) === 0);
  await page.locator('[data-chatgpt-signin]').click();
  await page.locator('[data-plan-welcome]').waitFor({ timeout: 15000 }).then(() => check('5 sign-in: the welcome modal shows', true), async () => check('5 sign-in: the welcome modal shows', false, await page.locator('[data-plan-error]').textContent().catch(() => 'no error shown')));
  const a0 = oauth.authorizes[0] ?? {};
  check('5 authorize URL: dynamic_agent_client, wubl, host id, loopback, code, S256, plan scope, resource', oauth.authorizes.length === 1 && violations.length === 0, `client ${a0.client_id} · ${a0.redirect_uri}`);
  await page.locator('[data-plan-gotit]').click();
  await page.locator('[data-plan-welcome]').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  const account = await page.locator('[data-plan-account]').textContent().catch(() => '');
  const use = await page.locator('[data-plan-use]').textContent().catch(() => '');
  check('5 account: the email from the verified ID token, PLAN USE ALLOWED', account?.trim() === EMAIL && use?.trim() === 'ALLOWED', `${account} · ${use}`);
  await page.waitForFunction(() => document.querySelectorAll('[data-plan-model] option').length >= 2, null, { timeout: 5000 }).catch(() => {});
  const opts = await page.locator('[data-plan-model] option').evaluateAll((os) => os.map((o) => `${o.value}=${o.textContent}`));
  check('5 model select: GPT Test A and B, not the hidden one', opts.join('|') === 'gpt-test-a=GPT Test A|gpt-test-b=GPT Test B', opts.join(' | '));
  check('5 model: the first listed model is picked', (await page.locator('[data-plan-model]').inputValue()) === 'gpt-test-a');
  const welcomed = await page.evaluate(() => localStorage.getItem('wubl.chatgpt.welcomed'));
  check('5 GOT IT is remembered', welcomed === '1');

  const conn = await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.connections')).list.find((c) => c.provider === 'chatgpt-plan'));
  const sealedOk = writes.length > 0 && writes.every((w) => w.data === null || (w.data.v === 1 && typeof w.data.sealed?.iv === 'string' && typeof w.data.sealed?.ct === 'string' && Object.keys(w.data).length === 2));
  const leaked = () => { const all = JSON.stringify(writes) + JSON.stringify(Object.fromEntries(files)); return oauth.issued.filter((t) => all.includes(t)).length; };
  check('5 bridge file: every write is {v:1, sealed:{iv,ct}}, for this connection', sealedOk && writes.every((w) => w.id === conn?.id), `${writes.length} writes`);
  check('5 bridge file: no raw token in any write', leaked() === 0);
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  check('5 no token in localStorage; the account keeps client id, sub, email only', !oauth.issued.some((t) => storage.includes(t)) && conn?.account?.clientId === CLIENT && conn.account.sub === SUB && conn.account.signedIn === true && conn.account.planUse === true,
    JSON.stringify(conn?.account));
  check('5 bridge host() and listen() were used', bridgeOps.host === 1 && bridgeOps.listen === 1 && bridgeOps.opened === 1);
  await page.waitForTimeout(250);
  await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'real-1-connection.png') });

  // ======== 5. A turn on the plan
  await page.locator('[data-conn-form] .bk').click();
  await page.locator('[data-conn-page] .bk').click();
  await page.locator('[data-agent] textarea').waitFor({ timeout: 5000 });
  const row = () => page.locator('[data-plan-row]').textContent().catch(() => '');
  check('5 chat: the plan row says Using ChatGPT plan', /Using ChatGPT plan/.test((await row()) ?? ''), (await row())?.trim());
  const say = async (text) => { await page.locator('[data-agent] textarea').fill(text); await page.locator('[data-agent] textarea').press('Enter'); };
  const refreshBefore = oauth.refreshes;
  await say('How many tracks are there?');
  const done = await page.waitForFunction(() => /All good from here/.test([...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent ?? ''), null, { timeout: 20000 }).then(() => true, () => false);
  const [r1, r2] = api.requests;
  const in2 = r2?.body.input ?? [];
  const fc = in2.find((i) => i.type === 'function_call');
  const fco = in2.find((i) => i.type === 'function_call_output');
  check('5 turn: the tool call ran and the final text appears', done && api.requests.length === 2, `${api.requests.length} requests`);
  check('5 request 1: model, instructions, namespaced tools, one user message', r1?.body.model === 'gpt-test-a' && typeof r1.body.instructions === 'string' && r1.body.tools?.[0]?.type === 'namespace' && r1.body.tools[0].tools.some((t) => t.name === 'get_session') && r1.body.input.length === 1,
    `${r1?.body.model} · ${r1?.body.tools?.[0]?.tools?.length} tools`);
  let session = {};
  try { session = JSON.parse(fco?.output ?? '{}'); } catch {}
  check('5 request 2: the whole history (user message, function_call, its output)', in2[0]?.role === 'user' && /How many tracks/.test(in2[0]?.content?.[0]?.text ?? '') && fc?.name === 'get_session' && fc.namespace === 'wubl' && fco?.call_id === fc?.call_id && Array.isArray(session.tracks),
    in2.map((i) => i.type + (i.role ? `:${i.role}` : '')).join(', '));
  check('5 the short-lived access token was refreshed before each request (refresh token rotated)', oauth.refreshes - refreshBefore >= 2 && violations.length === 0, `${oauth.refreshes - refreshBefore} refreshes`);
  const reqs = await page.locator('[data-req]').allTextContents();
  check('5 usage meter shows each request', reqs.length >= 2 && reqs.every((r) => /↑1\.2k/.test(r)), reqs.slice(-2).join(' | '));
  check('5 still no raw token in the sealed file after refreshes', leaked() === 0);

  // ======== 6. Limit reached
  api.mode = 'limit';
  const before4 = api.requests.length;
  await say('one more please');
  const limitCard = await page.locator('[data-plan-card="limit"]').waitFor({ timeout: 10000 }).then(() => true, () => false);
  await page.waitForTimeout(2500); // long enough for any retry to have gone out
  check('6 limit: a data-plan-card="limit" card appears', limitCard);
  check('6 limit: not retried (exactly one request)', api.requests.length - before4 === 1, `${api.requests.length - before4} requests`);
  check('6 limit: the plan row says paused', /paused/.test((await row()) ?? ''), (await row())?.trim());
  await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'real-2-limit.png') });

  // ======== 7. Model not on the plan
  api.mode = 'model';
  const before5 = api.requests.length;
  await say('and again');
  const modelCard = await page.locator('[data-plan-card="model"]').waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('7 model: a data-plan-card="model" card appears', modelCard && api.requests.length - before5 === 1, `${api.requests.length - before5} requests`);
  check('7 model: sending again lifted the pause', /Using ChatGPT plan/.test((await row()) ?? ''), (await row())?.trim());

  // ======== 8. Session ended: the access token is past its time and the refresh is refused
  api.mode = 'normal';
  oauth.refreshFails = true;
  const before6 = api.requests.length;
  await say('still there?');
  const signinCard = await page.locator('[data-plan-card="signin"]').waitFor({ timeout: 10000 }).then(() => true, () => false);
  const conn6 = await page.evaluate(() => JSON.parse(localStorage.getItem('wubl.connections')).list.find((c) => c.provider === 'chatgpt-plan'));
  check('8 session ended: a data-plan-card="signin" card, no request sent', signinCard && api.requests.length === before6, `${api.requests.length - before6} requests`);
  check('8 session ended: tokens forgotten, the registration kept', !files.has(conn?.id) && conn6?.account?.signedIn === false && conn6.account.clientId === CLIENT);

  // ======== 9. Sign in again (the issued client id), then SIGN OUT
  oauth.refreshFails = false;
  await page.locator('[data-connections]').click();
  await page.locator(`[data-conn-card="${conn.name}"]`).dblclick();
  await page.locator('[data-chatgpt-signin]').click();
  await page.locator('[data-plan-account]').waitFor({ timeout: 15000 }).catch(() => {});
  const a1 = oauth.authorizes[1] ?? {};
  check('9 sign in again: issued client id, login_hint, no agent_name_hint', oauth.authorizes.length === 2 && a1.client_id === CLIENT && a1.login_hint === EMAIL && !('agent_name_hint' in a1) && violations.length === 0, `${a1.client_id} · ${a1.login_hint}`);
  check('9 no welcome modal the second time', (await page.locator('[data-plan-welcome]').count()) === 0);
  const fileBefore = files.has(conn.id);
  const refreshAtSignout = oauth.refresh;
  await page.locator('[data-plan-signout]').click();
  await page.locator('[data-plan-signedout]').waitFor({ timeout: 10000 }).catch(() => {});
  const out = await page.locator('[data-plan-signedout]').textContent().catch(() => '');
  const rv = oauth.revokes.at(-1) ?? {};
  check('9 sign out: revoke hit with the refresh token, token_type_hint=refresh_token, client_id=oaiapp_test', oauth.revokes.length === 1 && rv.token === refreshAtSignout && rv.token_type_hint === 'refresh_token' && rv.client_id === CLIENT,
    JSON.stringify({ ...rv, token: rv.token ? 'rt_…' : undefined }));
  check('9 sign out: data-plan-signedout confirms the revoke', /OpenAI confirmed/.test(out ?? ''), out?.trim());
  check('9 sign out: the bridge file is deleted', fileBefore && !files.has(conn.id) && writes.at(-1)?.data === null);
  check('9 sign out: the form offers Continue with ChatGPT again', (await page.locator('[data-chatgpt-signin]').count()) === 1);

  const apiCalls = await page.evaluate(() => window.__apiCalls);
  check('plan API calls went through the desktop bridge (models and replies)', apiCalls.includes('GET /v1/models') && apiCalls.includes('POST /v1/responses'), apiCalls.join(', '));
  check('mocks saw nothing they refuse', violations.length === 0, violations.join(' | '));
  const real = errors.filter((e) => !/favicon|ERR_|Failed to load resource/.test(e));
  check('no page errors', real.length === 0, real.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nall ChatGPT plan checks passed');
process.exit(failures ? 1 : 0);
