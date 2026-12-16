// Sign in with ChatGPT (ChatGPT plan usage), the main process's part. Three things the page cannot do itself:
//
// - keep this install's host id (`ext_agent_host_id`): made once, before the first sign-in, and never changed;
// - keep each connection's sign-in in a file only this user can read (0600, written atomically). What is written
//   is already sealed by the page's key vault: this side never sees a token in the clear;
// - receive the OAuth reply: listen on 127.0.0.1 (port 1455, else any free one) at /auth/callback, open the system
//   browser at OpenAI's authorize URL, and hand the callback's query back to the page.
//
// https://developers.openai.com/siwc/token-sharing-open-source
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, chmodSync } = require('node:fs');
const { join } = require('node:path');

const AUTHORIZE = 'https://auth.openai.com/api/accounts/authorize';
const USAGE = 'https://chatgpt.com/settings/usage';
const PORT = 1455;
const PATH = '/auth/callback';
const TIMEOUT_MS = 10 * 60_000;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const CLOSE_PAGE = '<!doctype html><meta charset="utf-8"><title>wubl</title><body style="font:16px system-ui;background:#0a0a0c;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p>Signed in. You can close this tab and go back to wubl.</p>';

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** `dir`: where the files go (the app's profile folder, `chatgpt/` inside it). `openExternal`: the system browser. */
/** `fetch`: Electron's net.fetch in the app (Chromium's network stack: system proxy and certificates); Node's in tests. */
function chatgptHost(dir, { openExternal, port = PORT, timeoutMs = TIMEOUT_MS, fetch: fetchImpl = globalThis.fetch } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let pending = null;

  function hostId() {
    const file = join(dir, 'host.json');
    try {
      const id = JSON.parse(readFileSync(file, 'utf8')).id;
      if (typeof id === 'string' && /^urn:uuid:[0-9a-f-]{36}$/.test(id)) return id;
    } catch { /* none yet */ }
    const id = `urn:uuid:${randomUUID()}`;
    writeAtomic(file, JSON.stringify({ id }));
    return id;
  }

  const fileOf = (id) => {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid connection id');
    return join(dir, `${id}.json`);
  };
  function read(id) {
    try { return JSON.parse(readFileSync(fileOf(id), 'utf8')); } catch (e) { if (e.message === 'Invalid connection id') throw e; return null; }
  }
  function write(id, data) {
    const file = fileOf(id);
    if (data === null) { rmSync(file, { force: true }); return; }
    const text = JSON.stringify(data);
    if (text.length > 64 * 1024) throw new Error('Sign-in record too large');
    writeAtomic(file, text);
  }

  function cancel(why = 'Sign-in cancelled') {
    const p = pending;
    pending = null;
    if (!p) return;
    clearTimeout(p.timer);
    p.server.close();
    p.reject(new Error(why));
  }

  /** Start the callback listener; resolves to the port, which goes into the redirect URI. Cancels any earlier attempt. */
  function listen() {
    cancel('Another sign-in started');
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== PATH || !pending || pending.server !== server) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(CLOSE_PAGE);
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        server.close();
        const keep = ['code', 'state', 'client_id', 'scope', 'error', 'error_description'];
        p.resolve(Object.fromEntries(keep.filter((k) => u.searchParams.has(k)).map((k) => [k, u.searchParams.get(k)])));
      });
      let settle = { resolve: () => {}, reject: () => {} };
      const waiting = new Promise((res, rej) => { settle = { resolve: res, reject: rej }; });
      waiting.catch(() => {});
      const ready = () => {
        pending = { server, ...settle, waiting, timer: setTimeout(() => cancel('Sign-in timed out'), timeoutMs) };
        resolve(server.address().port);
      };
      server.once('error', (e) => {
        if (e.code !== 'EADDRINUSE' || port === 0) { reject(e); return; }
        // 1455 is taken: only the port may vary in the redirect URI. The first listen's `ready` is still waiting
        // for 'listening': passing it again would run it twice and leave a second, never-cleared timeout.
        server.listen(0, '127.0.0.1');
      });
      server.listen(port, '127.0.0.1', ready);
    });
  }

  /** Open the browser at OpenAI's authorize URL (only that one) and wait for the callback's query. */
  async function open(url) {
    if (typeof url !== 'string' || !url.startsWith(`${AUTHORIZE}?`) || url.length > 8192) throw new Error('Not an OpenAI sign-in URL');
    if (!pending) throw new Error('No sign-in is waiting');
    const waiting = pending.waiting;
    await openExternal(url);
    return waiting;
  }

  /** OPEN AGAIN: the same URL, without waiting again. */
  async function reopen(url) {
    if (typeof url !== 'string' || !url.startsWith(`${AUTHORIZE}?`) || url.length > 8192) throw new Error('Not an OpenAI sign-in URL');
    if (!pending) throw new Error('No sign-in is waiting');
    await openExternal(url);
  }

  /**
   * OpenAI's sign-in endpoints (token, revoke, keys, discovery), called from here: auth.openai.com does not send the
   * CORS header the page would need to read its keys. Only https://auth.openai.com/, GET or POST, a form body.
   */
  /** Why a request failed, from the error underneath ('fetch failed' alone hides it), plus a hint when it looks blocked. */
  function describe(e) {
    const why = e && e.cause ? (e.cause.code || e.cause.message || String(e.cause)) : (e && e.message) || String(e);
    // A refused or dropped socket on a reachable host is usually a firewall or VPN rule for this app.
    const blocked = /ERR_INVALID_HANDLE|ERR_NETWORK_ACCESS_DENIED|ERR_CONNECTION_(REFUSED|TIMED_OUT)|EBADF|ETIMEDOUT|EHOSTUNREACH|ECONNREFUSED/.test(why);
    return `${why}${blocked ? '. Check that a firewall or VPN lets Wubl reach auth.openai.com and api.openai.com.' : ''}`;
  }

  async function auth(req) {
    const { url, method = 'GET', body } = req ?? {};
    if (typeof url !== 'string' || !url.startsWith('https://auth.openai.com/') || url.length > 2048) throw new Error('Not an OpenAI sign-in endpoint');
    if (method !== 'GET' && method !== 'POST') throw new Error('Invalid method');
    if (body !== undefined && (typeof body !== 'string' || body.length > 16384)) throw new Error('Invalid body');
    let res;
    try {
      res = await fetchImpl(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      ...(body !== undefined ? { body } : {}),
      });
    } catch (e) {
      throw new Error(`OpenAI sign-in request failed: ${describe(e)}`);
    }
    return { status: res.status, body: await res.text() };
  }

  /** Plan requests in flight, by the page's request id: Stop aborts one. */
  const inflight = new Map();

  /**
   * The two ChatGPT plan API calls, made from here: the page's own fetch of api.openai.com is refused (net::ERR_FAILED)
   * once a real plan token is sent. Only GET /v1/models and POST /v1/responses (a JSON body). Resolves with the status and
   * a few headers once they arrive; the body follows as `emit(id, { type: 'chunk', data })`, then `end` or `error`.
   */
  async function api(req, emit) {
    const { id, path, method, token, body } = req ?? {};
    if (typeof id !== 'string' || !id || id.length > 64 || inflight.has(id)) throw new Error('Invalid request id');
    const allowed = (path === '/v1/models' && method === 'GET' && body === undefined)
      || (path === '/v1/responses' && method === 'POST' && typeof body === 'string' && body.length <= 8_000_000);
    if (!allowed) throw new Error('Not an allowed OpenAI API request');
    if (typeof token !== 'string' || !token || token.length > 16384 || /[\r\n]/.test(token)) throw new Error('Invalid token');
    const ctl = new AbortController();
    inflight.set(id, ctl);
    // The reply's headers must arrive within a minute; the stream after that runs until it ends or the page stops it.
    const late = setTimeout(() => ctl.abort(new Error('OpenAI did not answer within a minute')), 60_000);
    let res;
    try {
      res = await fetchImpl(`https://api.openai.com${path}`, {
        method, redirect: 'error', signal: ctl.signal,
        headers: { Authorization: `Bearer ${token}`, Accept: path === '/v1/responses' ? 'text/event-stream' : 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body } : {}),
      });
    } catch (e) {
      inflight.delete(id);
      throw new Error(ctl.signal.aborted && !(ctl.signal.reason instanceof Error) ? 'Aborted' : `OpenAI request failed: ${describe(ctl.signal.reason instanceof Error ? ctl.signal.reason : e)}`);
    } finally {
      clearTimeout(late);
    }
    const headers = {};
    for (const k of ['content-type', 'retry-after', 'x-request-id']) { const v = res.headers.get(k); if (v) headers[k] = v; }
    void (async () => {
      try {
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            emit(id, { type: 'chunk', data: value });
          }
        }
        emit(id, { type: 'end' });
      } catch (e) {
        emit(id, { type: 'error', message: ctl.signal.aborted ? 'Aborted' : `OpenAI reply was cut off: ${describe(e)}` });
      } finally {
        inflight.delete(id);
      }
    })();
    return { status: res.status, headers };
  }

  /** Stop one plan request (the page aborted it). */
  function abortApi(id) {
    const ctl = inflight.get(id);
    if (ctl) { ctl.abort(); inflight.delete(id); }
  }

  /** Manage usage: ChatGPT's usage settings, the only other page this opens. */
  const usage = () => openExternal(USAGE);

  return { hostId, read, write, listen, open, reopen, cancel, usage, auth, api, abortApi, close: () => { for (const c of inflight.values()) c.abort(); inflight.clear(); return cancel('Closing'); } };
}

module.exports = { chatgptHost, AUTHORIZE, USAGE, CALLBACK_PATH: PATH };
