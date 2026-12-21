// A small Nostr world on 127.0.0.1 for tests/e2e/feed.mjs. Two relays (profile-world.mjs's): `boot` is the relay in
// settings, `home` everyone's write relay; both hold everything. One HTTP server holds the audio (each file's URL is
// its sha256, as strict tracks require) and fakes nadia's lightning address (LUD-16 pay endpoint and its callback,
// with CORS, since the session's worker fetches it cross-origin). No real invoice exists: `pay()` publishes the
// receipt the provider would, signed with the key its pay endpoint names.
//
// The owner "sandwich" follows nadia, joe, kai and mira. nadia published HARBOUR LIGHTS: a song (33572), its mix
// (36787, a real WAV with a waveform hint) and its single (34139), with timed comments, reactions and a zap receipt on
// the mix. joe has a song and mix of his own and comments on other people's things; kai a module and a preset; mira
// a sample.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { person, relay } from './profile-world.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { album, comment, file, hash, item, kinds, reaction, track, zapRequest } = await import(join(root, 'packages/nostr/src/index.ts'));
const { encodeWav } = await import(join(root, 'packages/engine/src/wav.ts'));
const { waveform, waveformTag } = await import(join(root, 'apps/studio/src/nostr/preview-hints.ts'));

const RATE = 48000;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': '*' };
/** Where each timed comment on HARBOUR LIGHTS sits, in seconds of its 30 s mix: far enough apart that one chip shows at a time. */
export const TIMED = [
  { who: 'mira', at: 2, text: 'love how it opens, like a door left ajar' },
  { who: 'joe', at: 9.5, text: 'that bass drop… every time' },
  { who: 'kai', at: 17, text: 'the hats here sound like rain on a tin roof' },
  { who: 'mira', at: 24, text: 'ending is perfect, the way the tape slows down and the harbour noise comes back in under it' },
];

/** Stereo pulses at `bpm`, louder and softer by section, so the waveform has a shape. */
function music(seconds, bpm, shape) {
  const frames = seconds * RATE, pcm = new Float32Array(2 * frames), step = Math.round(RATE * 30 / bpm);
  const hz = [110, 164.8, 220, 196, 146.8, 220, 261.6, 196];
  for (let i = 0; i < frames; i++) {
    const n = Math.floor(i / step), t = (i % step) / RATE, s = i / frames;
    const gain = shape(s) * (n % 4 === 0 ? 1 : 0.55) * Math.exp(-t * 6);
    const phase = 2 * Math.PI * hz[n % hz.length] * t;
    pcm[2 * i] = pcm[2 * i + 1] = gain * (0.7 * Math.sin(phase) + 0.25 * Math.sin(2.01 * phase));
  }
  return pcm;
}
const harbourShape = (s) => 0.25 + 0.75 * Math.abs(Math.sin(s * Math.PI * 2.2)) * (s < 0.3 ? s / 0.3 : 1);
const tramShape = (s) => 0.3 + 0.6 * (Math.floor(s * 8) % 2 ? 1 : 0.4);

/** Audio files and nadia's pay endpoint on one loopback origin. `lnurl.hits` counts every pay-endpoint request. */
async function httpServer(provider) {
  const blobs = new Map(), lnurl = { hits: [], callbacks: [] };
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (u.pathname.startsWith('/.well-known/lnurlp/') || u.pathname.startsWith('/lnurlp/')) return payEndpoint(u, res, lnurl, provider, origin);
    const blob = blobs.get(u.pathname.slice(1).split('.')[0]);
    res.writeHead(blob ? 200 : 404, { ...CORS, ...(blob ? { 'Content-Length': blob.length, 'Content-Type': 'audio/wav' } : {}) });
    res.end(req.method === 'GET' && blob ? blob : undefined);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const upload = (bytes) => { const x = hash(bytes); blobs.set(x, bytes); return { x, size: bytes.length, url: `${origin}/${x}.wav` }; };
  return { origin, host: origin.slice('http://'.length), lnurl, upload, close: () => { server.closeAllConnections(); server.close(); } };
}

/** An invoice-looking string: what a QR and a `lightning:` link may carry. It pays nothing. */
const fakeInvoice = (msat, n) => `lnbc${msat}p1p${'qz'.repeat(48)}x${n}`;

function payEndpoint(u, res, lnurl, provider, origin) {
  lnurl.hits.push(u.pathname + u.search);
  const json = (body) => { res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (u.pathname === '/.well-known/lnurlp/nadia') {
    return json({ tag: 'payRequest', callback: `${origin}/lnurlp/nadia/callback`, minSendable: 1000, maxSendable: 100_000_000,
      metadata: JSON.stringify([['text/plain', 'zap nadia']]), allowsNostr: true, nostrPubkey: provider.pk });
  }
  if (u.pathname !== '/lnurlp/nadia/callback') return json({ status: 'ERROR', reason: 'no such address' });
  const amount = Number(u.searchParams.get('amount')), request = u.searchParams.get('nostr') ?? '';
  const pr = fakeInvoice(amount, lnurl.callbacks.length);
  lnurl.callbacks.push({ amount, request, lnurl: u.searchParams.get('lnurl'), pr });
  return json({ pr, routes: [] });
}

/** NIP-57 receipt for a zap request (its JSON exactly as sent), from the provider: what a wallet service publishes once paid. */
function receipt(provider, requestJson, invoice, at) {
  const request = JSON.parse(requestJson);
  const copied = request.tags.filter((t) => ['p', 'a', 'e', 'k'].includes(t[0])).map((t) => t.slice(0, 2));
  return provider.sign({ kind: kinds.receipt, created_at: at, tags: [...copied, ['P', request.pubkey], ['bolt11', invoice], ['description', requestJson]] });
}

export async function feedWorld({ base = 24490 } = {}) {
  const boot = await relay('boot', base), home = await relay('home', base + 1);
  const provider = person('nadia-wallet-provider');
  const http = await httpServer(provider);
  const now = Math.floor(Date.now() / 1000), ago = (s) => now - s;
  const [owner, nadia, joe, kai, mira] = ['sandwich', 'nadia', 'joe', 'kai', 'mira'].map(person);
  const people = { nadia, joe, kai, mira };
  const both = (...es) => { boot.store(...es); home.store(...es); return es; };
  const profile = (p, extra = {}) => p.sign({ kind: kinds.profile, created_at: ago(90000), content: JSON.stringify({ name: p.name, ...extra }) });
  const relays = (p) => p.sign({ kind: kinds.relays, created_at: ago(90000), tags: [['r', home.url], ['r', boot.url]] });
  for (const p of [owner, nadia, joe, kai, mira]) both(relays(p));
  both(profile(owner), profile(nadia, { about: 'harbour songs', lud16: `nadia@${http.host}` }), profile(joe), profile(kai), profile(mira),
    owner.sign({ kind: kinds.follows, created_at: ago(80000), tags: [nadia, joe, kai, mira].map((p) => ['p', p.pk]) }));

  const songAndMix = (p, o) => {
    const pcm = music(o.seconds, o.bpm, o.shape), audio = http.upload(encodeWav(pcm, RATE, 's16'));
    const project = file(JSON.stringify({ name: o.title }), { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' });
    const facets = [`bpm:${o.bpm}`, `key:${o.key}`, 'tracks:6'];
    const song = p.sign(item(p.pk, { type: 'song', d: o.d, title: o.title, description: `a song by ${p.name}`, license: 'CC-BY-4.0', facets, files: [project] }, ago(o.at)));
    const mix = track(p.pk, { d: o.d, title: o.title, artist: p.name, duration: o.seconds, album: o.title, client: 'wubl', access_mode: 'free',
      audio: { x: audio.x, size: audio.size, m: 'audio/wav', url: audio.url }, format: 'wav', facets,
      links: [{ target: `${kinds.song}:${p.pk}:${o.d}`, marker: 'source' }, { target: `${kinds.album}:${p.pk}:${o.d}-single` }] }, ago(o.at));
    mix.tags.push(waveformTag(audio.x, waveform(pcm)));
    const single = album(p.pk, { d: `${o.d}-single`, title: o.title, artist: p.name, tracks: [`${kinds.track}:${p.pk}:${o.d}`], releaseType: 'single' }, ago(o.at));
    return { song, mix: p.sign(mix), single: p.sign(single) };
  };
  const harbour = songAndMix(nadia, { d: 'harbour', title: 'HARBOUR LIGHTS', bpm: 84, key: 'fm', seconds: 30, shape: harbourShape, at: 5400 });
  const tram = songAndMix(joe, { d: 'night-tram', title: 'NIGHT TRAM', bpm: 120, key: 'am', seconds: 20, shape: tramShape, at: 9000 });
  both(...Object.values(harbour), ...Object.values(tram));

  const others = {
    module: kai.sign(item(kai.pk, { type: 'module', d: 'glass-keys', title: 'Glass Keys', role: 'instrument',
      implementations: [{ format: 'nip5d', ref: `${kinds.manifest}:${kai.pk}:glass-keys` }] }, ago(7000))),
    preset: kai.sign(item(kai.pk, { type: 'preset', d: 'ember-pad', title: 'Ember Pad', role: 'instrument', params: 'c'.repeat(64),
      preset: { format: 'wubl.preset/1', module: 'wubl:device:poly', params: { attack: 0.4 } } }, ago(6500))),
    sample: (() => {
      const bytes = encodeWav(music(2, 120, () => 1), RATE, 's16'), up = http.upload(bytes);
      const f = { ...file(bytes, { m: 'audio/wav', role: 'sample', path: 'pocket.wav', dur: 2, frames: 2 * RATE, rate: RATE, ch: 2 }), urls: [up.url] };
      return mira.sign(item(mira.pk, { type: 'sample', subtype: 'loop', d: 'pocket', title: 'Pocket Percussion', files: [f], facets: ['bpm:120'] }, ago(6000)));
    })(),
  };
  both(...Object.values(others));

  // What people said and gave: timed comments, reactions and a zap receipt on the mix, and joe's comments elsewhere.
  const timed = TIMED.map((c, i) => people[c.who].sign(comment(people[c.who].pk, harbour.mix, c.text, { relay: home.url, position: c.at }, ago(4800 - i * 600))));
  const elsewhere = [
    joe.sign(comment(joe.pk, others.preset, 'this pad is all over my new track', { relay: home.url }, ago(1500))),
    joe.sign(comment(joe.pk, others.sample, 'tight loop', { relay: home.url }, ago(1200))),
  ];
  const reactions = [joe, kai, mira].map((p, i) => p.sign(reaction(p.pk, harbour.mix, '+', home.url, ago(4000 - i * 100))));
  const joeZap = joe.sign(zapRequest(joe.pk, harbour.mix, { amountMsat: 2_100_000, relays: [boot.url] }, ago(3605)));
  both(...timed, ...elsewhere, ...reactions, receipt(provider, JSON.stringify(joeZap), fakeInvoice(2_100_000, 'seed'), ago(3600)));

  /** The wallet service saw the last invoice paid: its receipt goes to both relays and every open subscription. */
  const pay = () => {
    const last = http.lnurl.callbacks.at(-1);
    if (!last) throw new Error('feed world: no invoice was asked for');
    const r = receipt(provider, last.request, last.pr, Math.floor(Date.now() / 1000));
    boot.publish(r); home.publish(r);
    return r;
  };
  /** Events the account published, on either relay, newest first. */
  const published = (kind) => [...new Map([...boot.events, ...home.events].filter((e) => e.kind === kind && e.pubkey === owner.pk).map((e) => [e.id, e])).values()]
    .sort((a, b) => b.created_at - a.created_at);
  const close = () => { boot.close(); home.close(); http.close(); };
  return { boot, home, owner, nadia, joe, kai, mira, provider, harbour, tram, others, timed, lnurl: http.lnurl, pay, published, close };
}

