// A small Nostr world on 127.0.0.1 for tests/e2e/profile.mjs: two relays that take writes, the owner "sandwich", "mira"
// (no picture, no article) and "ghost" (no kind 0 at all). `boot` is the relay in settings and holds the lists and
// songs; `home` is everyone's write relay (10002) and alone holds the notes and articles, so PROFILE has to follow the
// relay list to find them.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { answer } from './relay-world.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { WebSocketServer } = createRequire(join(root, 'packages/nostr/package.json'))('ws');

/**
 * A relay that answers every REQ (then keeps it open for new events) and stores every EVENT it is sent. `publish`
 * stores an event and sends it to the open subscriptions it matches, as if someone had just sent it.
 */
export async function relay(name, port) {
  const r = { name, url: `ws://127.0.0.1:${port}/`, events: [], reqs: 0, subs: new Set() };
  r.store = (...events) => { r.events.push(...events); };
  r.publish = (e) => {
    r.store(e);
    for (const s of r.subs) if (answer([e], s.filters).length) s.ws.send(JSON.stringify(['EVENT', s.id, e]));
  };
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  await new Promise((ok, no) => { wss.once('listening', ok); wss.once('error', (e) => no(new Error(`profile world: ${name} cannot listen on ${port} (${e.code}); set WUBL_RELAY_BASE`))); });
  wss.on('connection', (ws) => {
    const mine = new Map();
    ws.on('error', () => { /* a page that goes away mid-message: the close below cleans up */ });
    ws.on('close', () => { for (const s of mine.values()) r.subs.delete(s); });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(String(raw)); } catch { return; }
      const [verb, id, ...filters] = msg;
      if (verb === 'CLOSE') { r.subs.delete(mine.get(id)); mine.delete(id); return; }
      if (verb === 'EVENT') {
        ws.send(JSON.stringify(['OK', id.id, true, '']));
        r.publish(id);
        return;
      }
      if (verb !== 'REQ') return;
      r.reqs++;
      for (const e of answer(r.events, filters)) ws.send(JSON.stringify(['EVENT', id, e]));
      ws.send(JSON.stringify(['EOSE', id]));
      const s = { ws, id, filters };
      mine.set(id, s); r.subs.add(s);
    });
  });
  r.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return r;
}

/** A project.json reference: PROFILE lists songs, it never fetches their files. */
const projectFile = (d) => ({ x: createHash('sha256').update(d).digest('hex'), size: 2, m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' });

export const person = (name) => {
  const sk = new Uint8Array(createHash('sha256').update(`profile-world:${name}`).digest()), pk = getPublicKey(sk);
  return { name, sk, pk, sign: (e) => finalizeEvent({ tags: [], content: '', ...e, pubkey: pk }, sk) };
};

/** `item` comes from @wubl/nostr, so the songs are ones the studio itself could have signed. */
export async function profileWorld({ item, base = 24480 }) {
  const boot = await relay('boot', base), home = await relay('home', base + 1);
  const now = Math.floor(Date.now() / 1000), ago = (s) => now - s;
  const owner = person('sandwich'), mira = person('mira'), ghost = person('ghost'), x = person('x'), y = person('y');
  const relays = (p) => p.sign({ kind: 10002, created_at: ago(9000), tags: [['r', home.url], ['r', boot.url, 'read']] });
  const song = (p, d, title, at) => { const { pubkey, ...u } = item(p.pk, { type: 'song', d, title, description: `a song by ${p.name}`, files: [projectFile(d)] }, ago(at)); return p.sign(u); };

  const follows = owner.sign({ kind: 3, created_at: ago(8000), content: '{"wss://example.invalid":{"read":true,"write":true}}',
    tags: [['p', x.pk, home.url, 'xavier'], ['p', y.pk], ['t', 'music'], ['p', ghost.pk]] });
  const ownerSong = song(owner, 'late-tram', 'LATE TRAM HOME', 7000);
  const miraSongs = [song(mira, 'mira-fog', 'FOG OVER THE YARD', 6000), song(mira, 'mira-glass', 'GLASS', 5000)];
  boot.store(
    owner.sign({ kind: 0, created_at: ago(9000), content: JSON.stringify({ name: 'sandwich', about: 'makes small loud songs.\nlives near the tram line.', website: 'https://example.com/sandwich', nip05: 'sandwich@example.com' }) }),
    relays(owner), follows, ownerSong,
    mira.sign({ kind: 0, created_at: ago(9000), content: JSON.stringify({ name: 'mira', about: 'field recordings and slow synths' }) }),
    relays(mira), ...miraSongs, relays(ghost),
  );
  const note = owner.sign({ kind: 1, created_at: ago(3000), content: 'Finished the tram song. Mixing tomorrow.' });
  const reply = owner.sign({ kind: 1, created_at: ago(1000), content: 'thanks! (a reply, never shown)', tags: [['e', note.id, home.url, 'root']] });
  const article = owner.sign({ kind: 30023, created_at: ago(4000), content: '# How I record trams\n\nWith a cheap recorder and patience.',
    tags: [['d', 'trams'], ['title', 'How I record trams'], ['summary', 'A cheap recorder and patience.'], ['published_at', String(ago(4000))]] });
  const miraNote = mira.sign({ kind: 1, created_at: ago(2000), content: 'Out recording fog horns at dawn.' });
  home.store(note, reply, article, miraNote, relays(owner), relays(mira));

  /** The owner's kind 3 events on either relay, newest first. */
  const contacts = () => [...new Map([...boot.events, ...home.events].filter((e) => e.kind === 3 && e.pubkey === owner.pk).map((e) => [e.id, e])).values()]
    .sort((a, b) => b.created_at - a.created_at);
  return { boot, home, owner, mira, ghost, follows, note, reply, article, miraNote, ownerSong, miraSongs, contacts, close: () => { boot.close(); home.close(); } };
}
