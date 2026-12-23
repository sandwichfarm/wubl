// Use the real Social worker and its private relay port. A Playwright WebSocket
// route alone cannot see sockets created from a worker.
import { encodeWav } from '../../../packages/engine/src/wav.ts';
import { npubEncode } from 'nostr-tools/nip19';
import { file, hash, item, kinds, track } from '../../../packages/nostr/src/index.ts';
import { DEVICE_RUNTIME } from '../../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../../apps/studio/src/module-source.ts';
import { FUZZSAW } from '../../e2e/fixtures/modules.mjs';
import { person } from '../../e2e/fixtures/profile-world.mjs';
import { answer } from '../../e2e/fixtures/relay-world.mjs';

const origin = 'https://catalogue.invalid';
const artist = person('Pine');
const listener = person('Listener');
export const npub = npubEncode(artist.pk);
const coordinate = (kind, d) => [kind, artist.pk, d].join(':');
const manifest = coordinate(kinds.manifest, 'fuzzsaw');
const html = Buffer.from(wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME));
const digest = hash(html);
export const wav = Buffer.from(encodeWav(new Float32Array(3 * 48000 * 2), 48000, 's16'));
const brokenWav = wav.subarray(0, 20);
const waveHash = hash(wav);
const audio = { x: waveHash, size: wav.length, m: 'audio/wav', url: origin + '/' + waveHash + '.wav' };
const invoice = 'lnbc5000000p1' + 'qz'.repeat(48); // Display-only fixture with no payment destination.

function catalogue() {
  const events = [];
  const now = Math.floor(Date.now() / 1000) - 60;
  const ghost = person('Silent listener');
  events.push(listener.sign({ kind: kinds.follows, tags: [['p', ghost.pk]], created_at: now }));
  const sign = record => events.push(artist.sign({ created_at: now, ...record }));
  const add = spec => {
    sign(item(artist.pk, spec, now - events.length));
    return coordinate(kinds[spec.type], spec.d);
  };
  sign({ kind: kinds.profile, content: JSON.stringify({ name: artist.name, lud16: 'pine@catalogue.invalid' }) });
  sign({ kind: kinds.relays, tags: [['r', 'wss://catalogue.invalid/']] });
  sign({ kind: kinds.manifest, content: 'A saw with a low-pass filter',
    tags: [['d', 'fuzzsaw'], ['title', 'FUZZSAW'], ['x', digest], ['server', origin]] });
  const instrument = add({ type: 'module', d: 'fuzzsaw', title: 'FUZZSAW', role: 'instrument',
    implementations: [{ format: 'nip5d', ref: manifest }] });
  const preset = (d, title, params) => add({ type: 'preset', d, title, params: hash('cutoff,level'), role: 'instrument',
    preset: { format: 'wubl.preset/1', module: manifest, params } });
  const warm = preset('warm', 'Cedar', { cutoff: 560, level: 2 });
  preset('ancient', 'Older model', { resonance: 0.4 });
  const song = (d, title) => add({ type: 'song', title, d, files: [
    file(Buffer.from('{}'), { path: 'project.json', role: 'project', m: 'application/vnd.wubl.project+json', urls: [origin + '/' + d] }),
  ] });
  const broken = song('empty', 'Empty crossing');
  song('second', 'Second crossing');
  const nested = add({ type: 'pack', subtype: 'mixed', d: 'inside', title: 'Inside',
    members: [coordinate(kinds.pack, 'outside'), broken, coordinate(kinds.track, 'mix')] });
  add({ type: 'pack', subtype: 'mixed', d: 'outside', title: 'Outside', members: [instrument, warm, nested] });
  add({ type: 'pack', subtype: 'mixed', d: 'missing', title: 'Unlisted members',
    members: [coordinate(kinds.sample, 'absent')] });
  sign(track(artist.pk, { d: 'mix', title: 'Crossing mix', artist: artist.name, duration: 3, format: 'wav',
    client: 'wubl', access_mode: 'free', audio, links: [{ target: broken, marker: 'source' }] }, now - events.length));
  for (const [d, title, bytes] of [['demo', 'Night bus', wav], ['broken', 'Truncated demo', brokenWav]]) {
    add({ type: 'sample', subtype: 'loop', d, title, files: [file(bytes, {
      m: 'audio/wav', path: d + '.wav', role: 'sample', dur: 3, urls: [origin + '/' + d + '.wav'],
    })] });
  }
  return events;
}

function installPort(owner) {
  if (window !== window.top) return;
  window.wublRelay = true;
  localStorage.setItem('wubl:nostr:settings:' + owner, JSON.stringify({ version: 1, values: {
    lookupRelays: [], relays: ['wss://catalogue.invalid/', 'wss://refusal.invalid/'],
  } }));
  window.nostr = { async getPublicKey() { return owner; }, signEvent: event => window.fixtureSign(event) };
  let copied = '';
  Object.defineProperty(navigator, 'clipboard', { value: {
    async writeText(text) { copied = text; }, async readText() { return copied; },
  } });
  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.type !== 'wubl.relay.attach') return;
    const [port, lifetime] = event.ports;
    lifetime.onmessage = () => { port.close(); lifetime.close(); };
    const plans = new Map();
    port.onmessage = async ({ data }) => {
      if (data?.op === 'plan') {
        plans.set(data.ticket, data.url);
        port.postMessage({ ticket: data.ticket, route: 'native' });
      }
      if (data?.op !== 'start') return;
      const { id, method } = data;
      const url = plans.get(data.ticket);
      plans.delete(data.ticket);
      const values = await window.relayFixture(method, url);
      const lines = values.map(value => JSON.stringify({ id, value }));
      lines.push(JSON.stringify(method.live ? { id, value: 'EOSE' } : { id, status: 'done' }));
      port.postMessage(lines.join('\n') + '\n');
    };
  });
}

export async function configure(page) {
  const events = catalogue();
  await page.exposeFunction('fixtureSign', event => {
    if (event.kind !== kinds.clip) throw Error('Only the selected inline clip may be signed');
    return listener.sign(event);
  });
  await page.exposeFunction('relayFixture', (method, url) => {
    if (method.op === 'publish') {
      if (url === 'wss://catalogue.invalid/') return [{ ok: true, message: '' }];
      if (url === 'wss://refusal.invalid/') return [{ ok: false, message: 'blocked: offline test' }];
      throw Error('Unexpected destination');
    }
    const hits = answer(events, method.filters);
    return method.op === 'count' ? [{ count: hits.length, approximate: false }] : hits;
  });
  await page.addInitScript(installPort, listener.pk);
  await page.routeWebSocket(/^wss?:/, socket => socket.onMessage(raw => {
    const [op, id, ...filters] = JSON.parse(String(raw));
    if (op !== 'REQ') return;
    for (const event of answer(events, filters)) socket.send(JSON.stringify(['EVENT', id, event]));
    socket.send(JSON.stringify(['EOSE', id]));
  }));
  const headers = { 'Access-Control-Allow-Origin': '*' };
  const assets = new Map([
    ['/' + digest, html], ['/' + audio.x + '.wav', wav], ['/demo.wav', wav], ['/broken.wav', brokenWav],
    ['/empty', Buffer.from('{}')], ['/second', Buffer.from('{}')],
  ]);
  await page.route(origin + '/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/.well-known/lnurlp/pine') return route.fulfill({ headers, json: {
      tag: 'payRequest', callback: origin + '/invoice', minSendable: 1000, maxSendable: 100000000,
      metadata: JSON.stringify([['text/plain', 'Pine']]), allowsNostr: true, nostrPubkey: artist.pk,
    } });
    if (pathname === '/invoice') return route.fulfill({ headers, json: { pr: invoice } });
    return assets.has(pathname) ? route.fulfill({ headers, body: assets.get(pathname) }) : route.fallback();
  });
}

// Simulate one rejected RPC at the worker boundary. All other reads and the
// retry use the real session, including signature checks and preview caching.
export async function rejectSocialCall(page, operation, message, suffix = '') {
  await page.evaluate(({ operation, message, suffix }) => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.t !== 'call' || data.op !== operation || (suffix && !data.args[0].endsWith(suffix))) {
        return post.call(this, data, ...rest);
      }
      Worker.prototype.postMessage = post;
      const error = { name: 'NetworkError', message };
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
        data: { t: 'done', id: data.id, error },
      })));
    };
  }, { operation, message, suffix });
}
