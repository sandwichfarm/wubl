// A Nostr network the size of an active account's, on 127.0.0.1, for tests/bench/social/bench.mjs: the owner follows
// `follows` people, each of whom follows `contacts` others (a normal contact list is 20 to 60 KB of JSON), and they and
// part of the second hop publish wubl items on their own write relays. Deterministic keys, lists and contents.
// Runs in its own process, so answering requests never competes with the code being measured for a thread:
//   node world.mjs '{"base":25400}'   prints one JSON line when every relay listens.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { answer, prng } from '../../e2e/fixtures/relay-world.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');
const { item, kinds } = await import(join(root, 'packages/nostr/src/index.ts'));

const o = { base: 25400, relays: 24, follows: 300, pool: 2500, contacts: 300, makers: 400, seed: 7, ...JSON.parse(process.argv[2] ?? '{}') };
const rand = prng(o.seed), int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1)), now = Math.floor(Date.now() / 1000);
const stores = Array.from({ length: o.relays }, (_, i) => ({ url: `ws://127.0.0.1:${o.base + i}/`, events: [] }));
const boot = stores.slice(0, 2), others = stores.slice(2);
const person = (name) => {
  const sk = new Uint8Array(createHash('sha256').update(`${o.seed}:${name}`).digest());
  return { name, sk, pk: getPublicKey(sk), sign: (e) => finalizeEvent({ content: '', tags: [], created_at: now - int(3600, 90000), ...e }, sk) };
};
const owner = person('tester'), pool = Array.from({ length: o.pool }, (_, i) => person(`person ${i}`)), follows = pool.slice(0, o.follows);
const put = (rs, e) => { for (const r of rs) r.events.push(e); };
const some = (n) => { const s = new Set(); while (s.size < n) s.add(pool[Math.floor(rand() ** 1.6 * pool.length)]); return [...s]; };
put(boot, owner.sign({ kind: 3, tags: follows.map((p) => ['p', p.pk]) }));
put(boot, owner.sign({ kind: 10002, tags: [['r', boot[0].url]] }));
put(boot, owner.sign({ kind: 0, content: JSON.stringify({ name: 'tester' }) }));
const blossom = `http://127.0.0.1:${o.base + o.relays}`;
put(boot, owner.sign({ kind: 10063, tags: [['server', blossom]] }));
const makers = [];
for (const [i, p] of pool.entries()) {
  p.writes = [others[Math.floor(rand() ** 2 * others.length)], others[Math.floor(rand() * others.length)]];
  if (i < o.follows) put(boot, p.sign({ kind: 3, tags: some(o.contacts).map((x) => ['p', x.pk]) }));
  if (i < 1200) {
    put(boot, p.sign({ kind: 10002, tags: p.writes.map((r) => ['r', r.url]) }));
    put(boot, p.sign({ kind: 0, content: JSON.stringify({ name: p.name, about: 'x'.repeat(int(50, 400)) }) }));
  }
  if (i % Math.ceil(1200 / o.makers) === 0 && i < 1200) makers.push(p);
}
for (const [n, p] of makers.entries()) for (let i = 0; i < 3; i++) {
  const d = `${p.name.replace(' ', '-')}-${i}`, title = `${p.name.toUpperCase()} NO ${i}`;
  const spec = i % 2 ? { type: 'module', d, title, role: 'effect', description: 'an effect', implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${p.pk}:${d}` }] }
    : { type: 'preset', d, title, role: 'effect', params: 'c'.repeat(64), preset: { format: 'wubl.preset/1', module: 'wubl:device:fx-tape', params: { drive: 0.4 } } };
  const { pubkey, ...u } = item(p.pk, spec, now - int(60, 900000));
  put(n % 4 ? p.writes : [...p.writes, boot[i % 2]], p.sign(u));
}
await Promise.all(stores.map((r, i) => new Promise((ok, no) => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: o.base + i });
  wss.on('listening', ok); wss.on('error', no);
  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      const [verb, id, ...filters] = m;
      if (verb === 'EVENT') r.events.push(id);
      if (verb === 'EVENT') return ws.send(JSON.stringify(['OK', id.id, true, '']));
      if (verb !== 'REQ') return;
      // A round trip like a real relay's, so answers arrive spread out rather than all in one burst.
      setTimeout(() => {
        if (ws.readyState !== 1) return;
        for (const e of answer(r.events, filters)) ws.send(JSON.stringify(['EVENT', id, e]));
        ws.send(JSON.stringify(['EOSE', id]));
      }, 30 + (i * 37) % 170);
    });
  });
})));
// A Blossom server in memory, for publishing a song and opening what it holds.
const blobs = new Map(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
await new Promise((ok) => createServer((q, a) => {
  const sha = q.url.slice(1, 65), send = (n, b) => { a.writeHead(n, cors); a.end(b); };
  if (q.method === 'OPTIONS') return send(204);
  if (q.method !== 'PUT') return send(blobs.has(sha) ? 200 : 404, q.method === 'GET' ? blobs.get(sha) : undefined);
  const parts = []; q.on('data', (d) => parts.push(d)); q.on('end', () => {
    const body = Buffer.concat(parts), x = createHash('sha256').update(body).digest('hex'); blobs.set(x, body);
    send(200, JSON.stringify({ url: `${blossom}/${x}`, sha256: x, size: body.length, type: q.headers['content-type'], uploaded: now }));
  });
}).listen(o.base + o.relays, '127.0.0.1', ok));
console.log(JSON.stringify({ ready: true, owner: { pk: owner.pk, sk: Buffer.from(owner.sk).toString('hex') }, boot: boot.map((r) => r.url), relays: o.relays,
  follows: o.follows, contacts: o.contacts, items: makers.length * 3, events: new Set(stores.flatMap((r) => r.events.map((e) => e.id))).size }));
process.on('disconnect', () => process.exit());
