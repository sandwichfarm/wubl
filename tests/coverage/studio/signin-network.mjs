// All relay traffic stays in Playwright. The phone can pair and read a request,
// but deliberately never signs or opens another window.
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import * as nip44 from 'nostr-tools/nip44';
import { verifyEvent } from 'nostr-tools/pure';
import { person } from '../../e2e/fixtures/profile-world.mjs';
import { answer } from '../../e2e/fixtures/relay-world.mjs';

export const device = person('Studio device');
export const phone = person('Studio phone');
export const sealed = person('Studio vault');
const people = [device, phone, sealed];
export const directory = 'wss://directory.signin.test/';
export const files = 'https://files.signin.test';
export const pairing = 'wss://phone.signin.test';
export const preference = 'wubl:nostr:sigport:pairing-relays:v1:remote';
const now = () => Math.floor(Date.now() / 1000);
const sessions = new WeakMap();
export const network = page => sessions.get(page);

function records(owner) {
  const created_at = now() - 60;
  return [
    owner.sign({ created_at, kind: 0, content: JSON.stringify({ name: owner.name }) }),
    owner.sign({ created_at, kind: 10002, tags: [['r', directory]] }),
    owner.sign({ created_at, kind: 10063, tags: [['server', files]] }),
  ];
}

function handset(deliver) {
  const transport = person('Studio pairing');
  const pending = new EventEmitter();
  const reply = (client, id, result) => deliver(transport.sign({
    kind: 24133, created_at: now(), tags: [['p', client]],
    content: nip44.encrypt(JSON.stringify({ id, result }), nip44.getConversationKey(transport.sk, client)),
  }));
  const responses = { get_public_key: phone.pk, ping: 'pong', connect: 'ack', switch_relays: 'null' };
  const requests = [];
  return {
    pair(uri) {
      const link = new URL(uri);
      reply(link.host, 'pair', link.searchParams.get('secret'));
    },
    receive(event) {
      if (!event.tags.some(([tag, pubkey]) => tag === 'p' && pubkey === transport.pk)) return;
      const key = nip44.getConversationKey(transport.sk, event.pubkey);
      const request = JSON.parse(nip44.decrypt(event.content, key));
      if (request.method === 'sign_event') {
        requests.push(request);
        pending.emit('sign');
      } else if (Object.hasOwn(responses, request.method)) {
        reply(event.pubkey, request.id, responses[request.method]);
      }
    },
    async request(index) {
      const signal = AbortSignal.timeout(10_000);
      while (!requests[index]) await once(pending, 'sign', { signal });
      return requests[index];
    },
  };
}

function relay() {
  const events = people.flatMap(records);
  const subscribers = new Set();
  let outage = true;
  const published = [];
  const uploadPermits = [];
  const signer = handset(event => {
    events.push(event);
    for (const listener of subscribers) listener(event);
  });
  function connect(socket) {
    if (outage && new URL(socket.url()).origin === pairing) {
      outage = false;
      return socket.close({ code: 1011, reason: 'Pairing temporarily unavailable' });
    }
    const subscriptions = new Map();
    const send = (...data) => socket.send(JSON.stringify(data));
    const notify = event => {
      for (const [id, filters] of subscriptions) {
        if (answer([event], filters).length) send('EVENT', id, event);
      }
    };
    subscribers.add(notify);
    socket.onClose(() => { subscribers.delete(notify); });
    socket.onMessage(raw => {
      const [verb, id, ...filters] = JSON.parse(String(raw));
      if (verb === 'REQ') {
        subscriptions.set(id, filters);
        for (const event of answer(events, filters)) send('EVENT', id, event);
        send('EOSE', id);
      } else if (verb === 'CLOSE') subscriptions.delete(id);
      else if (verb === 'EVENT') {
        send('OK', id.id, true, '');
        if (id.kind === 24133) signer.receive(id);
        else published.push(id);
      }
    });
  }
  return { connect, signer, published, uploadPermits };
}

async function upload(route, permits) {
  const request = route.request();
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'HEAD, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  if (request.method() !== 'PUT') return route.fulfill({ status: 404, headers });
  const bytes = request.postDataBuffer();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const auth = request.headers().authorization.replace(/^Nostr /, '');
  const permit = JSON.parse(Buffer.from(auth, 'base64url').toString('utf8'));
  permits.push(permit);
  if (permit.kind !== 24242 || !verifyEvent(permit) || !permit.tags.some(([tag, hash]) => tag === 'x' && hash === sha256)) {
    return route.fulfill({ status: 403, headers });
  }
  const json = { url: files + '/' + sha256, sha256, size: bytes.length, type: request.headers()['content-type'], uploaded: now() };
  return route.fulfill({ headers, json });
}

export async function configure(page) {
  // The account's relay subscriptions create timers at start-up. Their clock
  // must be the one used later to simulate an unanswered request.
  await page.clock.install();
  const world = relay();
  sessions.set(page, world);
  // WebSocket routes do not see worker connections. Exercise the Studio's
  // supported main-thread fallback, where every socket is intercepted.
  await page.route(/\/assets\/social\.worker-[^/]+\.js$/, route => route.abort());
  await page.routeWebSocket(/^wss:\/\/(?:directory|phone|second)\.signin\.test\/?$/, world.connect);
  await page.route(files + '/**', route => upload(route, world.uploadPermits));
  await page.addInitScript(({ owners, directory, preference, pairing }) => {
    if (window !== window.top) return;
    let clipboard = '';
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) { clipboard = text; },
      async readText() { return clipboard; },
    } });
    if (sessionStorage.getItem('signin-fixtures')) return;
    sessionStorage.setItem('signin-fixtures', 'ready');
    localStorage.setItem(preference, JSON.stringify([pairing]));
    const values = { lookupRelays: [], relays: [directory], searchRelays: [], privateRelays: [] };
    for (const owner of owners) localStorage.setItem('wubl:nostr:settings:' + owner, JSON.stringify({ version: 1, values }));
  }, { owners: people.map(owner => owner.pk), directory, preference, pairing });
}
