// A synthetic Nostr network on 127.0.0.1 for tests/e2e/discovery-world.mjs: NIP-01 relays (ws) and the people who
// publish on them. Everything comes from one seed and fixed ports, so keys, relay lists and event contents are the same
// on every run (timestamps follow the clock). Relays answer each filter with its own limit, newest first.
//
// Relays: `flooded` and `quiet` are the bootstrap relays in settings; `lookup` holds the kind 10002 of a few people and
// nothing else has it; 40 others, r0 the most popular to r39 the least. Four of those misbehave: REFUSES drops every
// connection before the handshake, SILENT takes a REQ and never answers, SLOW waits 3 s before every answer, DROPS cuts
// its first connection at its first REQ and is healthy afterwards.
//
// An author is unreachable exactly when every one of their write relays is REFUSES or SILENT.
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');
const REFUSES = 4, SILENT = 7, SLOW = 10, DROPS = 13, OTHERS = 40, OWNER = [36, 38];
const FOLLOWS = 60, SECOND = 150, FLOOD = 130, SELECTION = 20;

export function prng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const sha = (s) => createHash('sha256').update(s).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
const must = (ok, why) => { if (!ok) throw new Error(`relay world: ${why}`); };

const matches = (f, e) => (!f.ids || f.ids.includes(e.id)) && (!f.authors || f.authors.includes(e.pubkey)) && (!f.kinds || f.kinds.includes(e.kind))
  && (f.since === undefined || e.created_at >= f.since) && (f.until === undefined || e.created_at <= f.until)
  && Object.entries(f).every(([k, vals]) => !/^#[a-zA-Z]$/.test(k) || e.tags.some((t) => t[0] === k.slice(1) && vals.includes(t[1])));
const newest = (a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1);
/** NIP-01: every filter is answered up to its own limit, newest first; an event two filters match is sent once. */
export const answer = (events, filters) => [...new Set(filters.flatMap((f) => events.filter((e) => matches(f, e)).sort(newest).slice(0, f.limit ?? 500)))].sort(newest);

async function relay(name, port, sockets, mode = 'healthy') {
  const r = { name, mode, url: `ws://127.0.0.1:${port}/`, events: [], reqs: 0, asked: [], connections: 0, open: 0, subs: new Set() };
  r.store = (...events) => { r.events.push(...events); };
  /** Store, and push to open subscriptions whose filters match (their `since` included), as a relay does. */
  r.publish = (e) => { r.store(e); let n = 0; for (const s of r.subs) if (s.filters.some((f) => matches(f, e))) { s.ws.send(JSON.stringify(['EVENT', s.id, e])); n++; } return n; };
  /** Open, caught-up subscriptions to `kind` from anyone. */
  r.liveGlobal = (kind) => [...r.subs].filter((s) => s.eose && s.filters.some((f) => !f.authors && !f.ids && !Object.keys(f).some((k) => k === '#a' || k === '#i') && f.kinds?.includes(kind)));
  const bound = (s) => new Promise((ok, no) => { s.once('listening', ok); s.once('error', (e) => no(new Error(`relay world: ${name} cannot listen on 127.0.0.1:${port} (${e.code}); set WUBL_RELAY_BASE`))); });
  if (mode === 'refuses') {
    // The port stays ours, so nothing else can answer on it: every connection dies before the handshake.
    const s = createServer((c) => { r.connections++; c.on('error', () => {}); c.destroy(); });
    s.listen(port, '127.0.0.1'); await bound(s);
    r.close = () => s.close();
    return r;
  }
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  await bound(wss);
  let dropped = false;
  wss.on('connection', (ws) => {
    r.connections++; r.open++; sockets.open++; sockets.accepted++;
    const mine = new Map();
    sockets.all.set(ws, { name, asking: mine });
    if (sockets.open > sockets.peak) {
      const all = [...sockets.all.values()];
      sockets.peak = sockets.open;
      // The newest socket has not sent its request yet; `relays` below `open` means two sockets to one relay.
      sockets.atPeak = { idle: all.filter((s) => !s.asking.size).length - 1, relays: new Set(all.map((s) => s.name)).size };
    }
    const end = (id) => { const s = mine.get(id); if (s) { r.subs.delete(s); mine.delete(id); } };
    ws.on('error', () => {});
    ws.on('close', () => { r.open--; sockets.open--; sockets.all.delete(ws); for (const id of [...mine.keys()]) end(id); });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      const [verb, id, ...filters] = msg;
      if (verb === 'CLOSE') return end(id);
      if (verb === 'COUNT') return ws.send(JSON.stringify(['CLOSED', id, 'unsupported: COUNT']));
      if (verb === 'EVENT') return ws.send(JSON.stringify(['OK', id.id, false, 'blocked: read only']));
      if (verb !== 'REQ') return;
      r.reqs++;
      r.asked.push({ at: Date.now(), id, filters });
      if (mode === 'drops' && !dropped) { dropped = true; return ws.terminate(); }
      end(id);
      const s = { ws, id, filters, eose: false };
      mine.set(id, s);
      if (mode === 'silent') return;
      const reply = () => {
        if (mine.get(id) !== s || ws.readyState !== 1) return;
        for (const e of answer(r.events, filters)) ws.send(JSON.stringify(['EVENT', id, e]));
        ws.send(JSON.stringify(['EOSE', id]));
        s.eose = true; r.subs.add(s);
      };
      if (mode === 'slow') setTimeout(reply, 3000); else reply();
    });
  });
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}

/** `item` and `kinds` come from @wubl/nostr, so the seeded listings are ones the studio itself could have signed. */
export async function relayWorld({ item, kinds, seed = 20261218, base = 24400 }) {
  const rand = prng(seed), pick = (xs) => xs[Math.floor(rand() * xs.length)], int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const started = now(), ago = (lo, hi) => started - int(lo, hi);
  const sockets = { open: 0, peak: 0, accepted: 0, atPeak: { idle: 0, relays: 0 }, all: new Map() };
  const modes = { [REFUSES]: 'refuses', [SILENT]: 'silent', [SLOW]: 'slow', [DROPS]: 'drops' };
  const relays = [];
  const close = () => { for (const r of relays) r.close(); };
  try {
    for (const name of ['flooded', 'quiet', 'lookup']) relays.push(await relay(name, base + relays.length, sockets));
    for (let i = 0; i < OTHERS; i++) relays.push(await relay(modes[i] ? `r${i} (${modes[i]})` : `r${i}`, base + relays.length, sockets, modes[i]));
  } catch (e) { close(); throw e; }
  const [flooded, quiet, lookup, ...others] = relays;
  const boot = [flooded, quiet];

  // ---- people
  const first = 'Mira Odo Tess Juno Kai Lena Pavel Ines Rui Sana Theo Vera Wim Yara Zeno Arlo Bea Cleo Dara Emil'.split(' ');
  const last = 'Vale Finch Moss Quill Reed Stark Thorn Usher Voss Wren Ash Birch Crane Dune Ember Frost'.split(' ');
  const names = first.flatMap((a) => last.map((b) => `${a} ${b}`));
  for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
  const person = (name, extra = {}) => {
    const sk = new Uint8Array(createHash('sha256').update(`${seed}:${name}`).digest()), pk = getPublicKey(sk);
    return { name, sk, pk, writes: [], items: [], ...extra, sign: (e) => finalizeEvent({ ...e, pubkey: pk }, sk) };
  };
  const work = (p, n, created) => {
    const role = 'effect', word = ['WARM', 'VERB', 'DUST', 'HAZE'][int(0, 3)], d = `${p.name.toLowerCase().replace(' ', '-')}-${n}`;
    const title = `${p.name.toUpperCase()} ${word}`;
    const spec = rand() < 0.5
      ? { type: 'module', d, title, role, description: `an effect by ${p.name}`, implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${p.pk}:${d}` }] }
      : { type: 'preset', d, title, role, params: 'c'.repeat(64), preset: { format: 'wubl.preset/1', module: 'wubl:device:fx-tape', params: { drive: 0.4 } } };
    const { pubkey, ...u } = item(p.pk, spec, created);
    const event = p.sign(u);
    p.items.push({ key: `${event.kind}:${p.pk}:${d}`, title, event });
    return p.items.at(-1);
  };
  const healthy = (i) => i !== REFUSES && i !== SILENT;
  const weights = others.map((_, i) => 1 / (i + 1));
  const weighted = (allowed = () => true) => { for (;;) { let x = rand() * weights.reduce((a, b) => a + b, 0); const i = weights.findIndex((w) => (x -= w) <= 0); if (i >= 0 && allowed(i)) return i; } };
  const many = () => { const n = int(2, 4), s = new Set([weighted(healthy)]); while (s.size < n) s.add(weighted()); return [...s]; };
  const beside = (bad) => [bad, weighted(healthy)]; // the dead relay is listed first
  const unpopular = others.map((_, i) => i).filter((i) => i > DROPS && !OWNER.includes(i));
  let turn = 0;
  const single = () => [unpopular[turn++ % unpopular.length]];
  // [bucket, how many, their write relays]
  const people = (hop, plan) => plan.flatMap(([bucket, n, writes]) => Array.from({ length: n }, () => {
    const at = writes?.() ?? null;
    return person(names.pop(), { hop, bucket, writes: at ? at.map((i) => others[i]) : [pick(boot)], listed: !!at, reachable: !at || at.some(healthy) });
  }));
  const unreachable = (xs) => { let i = 0; return () => xs[i++]; };
  const follows = people(1, [
    ['one unpopular relay', unpopular.length, single], ['no relay list', 6], ['list only on the lookup relay', 4, single],
    ['unreachable', 3, unreachable([[REFUSES], [SILENT], [REFUSES, SILENT]])],
    ['refusing relay + another', 2, () => beside(REFUSES)], ['silent relay + another', 2, () => beside(SILENT)],
    ['only the slow relay', 1, () => [SLOW]], ['only the dropping relay', 1, () => [DROPS]],
    ['several relays', FOLLOWS - unpopular.length - 19, many],
  ]);
  const second = people(2, [
    ['one unpopular relay', 40, single], ['no relay list', 12], ['list only on the lookup relay', 4, single],
    ['unreachable', 4, unreachable([[REFUSES], [SILENT], [REFUSES], [SILENT]])],
    ['refusing relay + another', 6, () => beside(REFUSES)], ['silent relay + another', 6, () => beside(SILENT)],
    ['only the slow relay', 1, () => [SLOW]], ['only the dropping relay', 1, () => [DROPS]],
    ['several relays', SECOND - 74, many],
  ]);
  // Nobody the owner knows: only GLOBAL can show these.
  const strangers = Array.from({ length: 8 }, (_, i) => person(names.pop(), { hop: 0, bucket: i < 5 ? 'stranger behind the flood' : 'stranger', writes: [i < 5 ? flooded : quiet], listed: false, reachable: true }));
  const owner = person('tester', { hop: 0, bucket: 'owner', writes: OWNER.map((i) => others[i]), listed: true, reachable: true });

  // ---- events: directory (kinds 0, 3, 10002) on the bootstrap relays, everybody's work only on their own write relays
  const everyone = [owner, ...follows, ...second, ...strangers];
  for (const p of everyone) {
    const profile = p.sign({ kind: 0, created_at: ago(90000, 99000), tags: [], content: JSON.stringify({ name: p.name }) });
    for (const r of boot) r.store(profile);
    if (p.listed) {
      const list = p.sign({ kind: 10002, created_at: ago(90000, 99000), tags: p.writes.map((r) => ['r', r.url, 'write']), content: '' });
      for (const r of p.bucket === 'list only on the lookup relay' ? [lookup] : rand() < 0.7 ? boot : [pick(boot)]) r.store(list);
    }
    const it = work(p, 1, ago(4000, 86000));
    for (const r of p.writes) r.store(it.event);
  }
  const contacts = new Map(follows.map((p) => [p, new Set([owner, pick(follows), pick(follows)])]));
  for (const p of second) for (let n = int(1, 3); n > 0; n--) contacts.get(pick(follows)).add(p);
  const contactList = (p, xs) => { const e = p.sign({ kind: 3, created_at: ago(90000, 99000), tags: [...xs].filter((x) => x !== p).map((x) => ['p', x.pk]), content: '' }); for (const r of boot) r.store(e); };
  contactList(owner, follows);
  for (const [p, xs] of contacts) contactList(p, xs);
  // Other apps' NIP-5D manifests, all newer than any wubl item: well formed, but not tagged wubl.
  const apps = Array.from({ length: 10 }, (_, i) => person(`app ${i}`));
  for (let i = 0; i < FLOOD; i++) flooded.store(apps[i % 10].sign({ kind: kinds.manifest, created_at: ago(60, 1800), content: `Some other napplet, number ${i}.`,
    tags: [['d', `napplet-${i}`], ['x', sha(`napplet ${i}`)], ['title', `Napplet ${i}`], ['t', 'game']] }));

  // ---- the world is what it claims to be
  const reachable = (xs) => xs.filter((p) => p.reachable);
  const soleRelays = (xs) => new Set(reachable(xs).filter((p) => p.listed && p.writes.length === 1).map((p) => p.writes[0]));
  const isWubl = (e) => e.kind >= kinds.module && e.kind <= kinds.asset;
  must(follows.length === FOLLOWS && second.length === SECOND, 'wrong number of people');
  must(new Set(everyone.map((p) => p.pk)).size === everyone.length, 'two people share a key');
  must(second.every((p) => [...contacts.values()].some((xs) => xs.has(p))), 'someone in the second hop is followed by nobody');
  must(soleRelays(follows).size > SELECTION, `${SELECTION} relays could cover every follow`);
  must(relays.every((r) => r.events.filter(isWubl).length < 80), 'a relay holds so many wubl items that a limit of 100 could hide one');
  must(flooded.events.filter((e) => e.kind === kinds.manifest).length > 100, 'the flood is too small');
  const globalItems = [...owner.items, ...everyone.filter((p) => p.writes.some((r) => boot.includes(r))).flatMap((p) => p.items)];

  return {
    owner, follows, second, strangers, relays, others, flooded, quiet, lookup, boot, sockets, close, reachable,
    unreachable: [...follows, ...second].filter((p) => !p.reachable),
    soleRelays: { follows: soleRelays(follows).size, network: soleRelays([...follows, ...second]).size },
    globalItems,
    /** One more item each for every followed author with a relay list to themselves, on their own write relays only. */
    moreFromFollows: () => follows.filter((p) => p.reachable && p.writes.length === 1 && p.listed).map((p) => { const it = work(p, 2, now()); for (const r of p.writes) r.publish(it.event); return { ...it, person: p }; }),
    /** A stranger's item signed `seconds` ago that reaches a relay only now. `push` returns how many live subscriptions got it. */
    late: (name, seconds) => { const p = person(name, { bucket: 'late' }); const it = work(p, 1, now() - seconds); return { ...it, person: p, push: (r) => r.publish(it.event) }; },
  };
}
