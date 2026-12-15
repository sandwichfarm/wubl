const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, rmSync, readFileSync, statSync, existsSync, readdirSync } = require('node:fs');
const { request, createServer } = require('node:http');
const { chatgptHost, AUTHORIZE, USAGE, CALLBACK_PATH } = require('../chatgpt.cjs');

const URL_OK = `${AUTHORIZE}?client_id=dynamic_agent_client&state=s1`;

function get(url) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET' }, res => {
      let text = ''; res.on('data', c => (text += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end();
  });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const mode = file => statSync(file).mode & 0o777;

function setup(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wubl chatgpt '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const opened = [];
  const host = chatgptHost(join(dir, 'chatgpt'), { openExternal: async url => { opened.push(url); }, port: 0, ...opts });
  t.after(() => host.close());
  return { dir: join(dir, 'chatgpt'), host, opened };
}

test('host id: a urn:uuid made once and kept', t => {
  const { dir, host } = setup(t);
  const id = host.hostId();
  assert.match(id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.equal(host.hostId(), id);
  assert.equal(chatgptHost(dir, { openExternal: async () => {} }).hostId(), id, 'a new host on the same folder reads the same id');
  if (process.platform !== 'win32') assert.equal(mode(join(dir, 'host.json')), 0o600);
});

test('read and write: 0600 files, bad ids refused, null deletes', t => {
  const { dir, host } = setup(t);
  assert.equal(host.read('c1'), null);
  host.write('c1', { sealed: 'abc' });
  assert.deepEqual(host.read('c1'), { sealed: 'abc' });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'c1.json'), 'utf8')), { sealed: 'abc' });
  if (process.platform !== 'win32') assert.equal(mode(join(dir, 'c1.json')), 0o600);
  assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('.tmp')), [], 'no temp files left behind');
  for (const bad of ['../x', 'a/b', '', 'a.b', 'x'.repeat(65), 42, null]) {
    assert.throws(() => host.read(bad), /Invalid connection id/);
    assert.throws(() => host.write(bad, {}), /Invalid connection id/);
  }
  assert.throws(() => host.write('big', { s: 'x'.repeat(70 * 1024) }), /too large/);
  host.write('c1', null);
  assert.equal(existsSync(join(dir, 'c1.json')), false);
  assert.equal(host.read('c1'), null);
  host.write('c1', null);
});

test('listen and open: only the authorize URL; the callback query comes back', async t => {
  const { host, opened } = setup(t);
  await assert.rejects(host.open(URL_OK), /No sign-in is waiting/);
  const port = await host.listen();
  assert.ok(port > 0);
  for (const bad of ['https://evil.example/', `https://auth.openai.com/api/accounts/authorize`, `${URL_OK}${'x'.repeat(9000)}`, 42]) {
    await assert.rejects(host.open(bad), /Not an OpenAI sign-in URL/);
    await assert.rejects(host.reopen(bad), /Not an OpenAI sign-in URL/);
  }
  assert.deepEqual(opened, []);
  const reply = host.open(URL_OK);
  await host.reopen(URL_OK);
  assert.deepEqual(opened, [URL_OK, URL_OK]);
  assert.equal((await get(`http://127.0.0.1:${port}/other?code=x`)).status, 404);
  const res = await get(`http://127.0.0.1:${port}${CALLBACK_PATH}?code=c1&state=s1&client_id=oaiapp_1&extra=drop`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.match(res.text, /Signed in/);
  assert.deepEqual(await reply, { code: 'c1', state: 's1', client_id: 'oaiapp_1' });
  await assert.rejects(host.open(URL_OK), /No sign-in is waiting/, 'one callback per attempt');
});

test('listen falls back to another port when the chosen one is busy', async t => {
  const busy = createServer();
  await new Promise(r => busy.listen(0, '127.0.0.1', r));
  t.after(() => busy.close());
  const taken = busy.address().port;
  const { host } = setup(t, { port: taken });
  const port = await host.listen();
  assert.notEqual(port, taken);
  const reply = host.open(URL_OK);
  await get(`http://127.0.0.1:${port}${CALLBACK_PATH}?code=c&state=s`);
  assert.deepEqual(await reply, { code: 'c', state: 's' });
});

test('after a fallback listen, no stray timeout cancels a later sign-in', async t => {
  const busy = createServer();
  await new Promise(r => busy.listen(0, '127.0.0.1', r));
  t.after(() => busy.close());
  const { host } = setup(t, { port: busy.address().port, timeoutMs: 400 });
  // t=0: a first attempt, finished at once.
  let port = await host.listen();
  let reply = host.open(URL_OK);
  await get(`http://127.0.0.1:${port}${CALLBACK_PATH}?code=c1&state=s1`);
  await reply;
  // t=200: a second attempt; its own timeout is at 600. A leftover timer from the first would fire at 400.
  await wait(200);
  port = await host.listen();
  reply = host.open(URL_OK);
  await wait(300);
  await get(`http://127.0.0.1:${port}${CALLBACK_PATH}?code=c2&state=s2`);
  assert.deepEqual(await reply, { code: 'c2', state: 's2' });
});

test('cancel and timeout reject the waiting sign-in; a new listen cancels the old one', async t => {
  const { host } = setup(t, { timeoutMs: 100 });
  await host.listen();
  let reply = host.open(URL_OK);
  host.cancel();
  await assert.rejects(reply, /Sign-in cancelled/);

  const first = await host.listen();
  reply = host.open(URL_OK);
  const second = await host.listen();
  await assert.rejects(reply, /Another sign-in started/);
  await assert.rejects(get(`http://127.0.0.1:${first}${CALLBACK_PATH}?code=c&state=s`), /ECONNREFUSED|ECONNRESET|socket hang up/);

  reply = host.open(URL_OK);
  await assert.rejects(reply, /Sign-in timed out/);
  await assert.rejects(get(`http://127.0.0.1:${second}${CALLBACK_PATH}?code=c&state=s`), /ECONNREFUSED|ECONNRESET|socket hang up/);
});

test('usage opens ChatGPT usage settings', async t => {
  const { host, opened } = setup(t);
  await host.usage();
  assert.equal(USAGE, 'https://chatgpt.com/settings/usage');
  assert.deepEqual(opened, [USAGE]);
});

test('auth: only OpenAI sign-in endpoints, GET or POST with a string body', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wubl-chatgpt-auth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = chatgptHost(dir, { openExternal: async () => {}, fetch: (...x) => globalThis.fetch(...x) });
  await assert.rejects(host.auth({ url: 'https://api.openai.com/v1/models' }), /Not an OpenAI sign-in endpoint/);
  await assert.rejects(host.auth({ url: 'https://auth.openai.com.evil.test/x' }), /Not an OpenAI sign-in endpoint/);
  await assert.rejects(host.auth({ url: 'https://auth.openai.com/x', method: 'DELETE' }), /Invalid method/);
  await assert.rejects(host.auth({ url: 'https://auth.openai.com/x', method: 'POST', body: { a: 1 } }), /Invalid body/);
  const real = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response('{"ok":1}', { status: 200 }); };
  t.after(() => { globalThis.fetch = real; });
  const r = await host.auth({ url: 'https://auth.openai.com/api/accounts/oauth/token', method: 'POST', body: 'grant_type=refresh_token' });
  assert.deepEqual(r, { status: 200, body: '{"ok":1}' });
  assert.equal(seen.init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(seen.init.redirect, 'error');
  globalThis.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  await assert.rejects(host.auth({ url: 'https://auth.openai.com/x' }), /OpenAI sign-in request failed: ENOTFOUND$/);
  // Electron's net.fetch has no cause: the Chromium error is the message.
  globalThis.fetch = async () => { throw new Error('net::ERR_INVALID_HANDLE'); };
  await assert.rejects(host.auth({ url: 'https://auth.openai.com/x' }), /request failed: net::ERR_INVALID_HANDLE\. Check that a firewall or VPN lets Wubl reach/);
});
