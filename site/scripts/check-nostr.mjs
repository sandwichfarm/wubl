// Checks the nostr design pages (site/dev/nostr) mechanically: every JSON example parses; events built by the
// documented rules sign, verify, stay under the size limits and satisfy the file/x/inline/rid rules; every
// discovery recipe matches the events it claims to; release names and Usenet subjects round-trip; raw IPFS CIDs
// derive from sha256. Run by `pnpm --filter @wubl/site check`.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const wt = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '../..');
const nt = await import('nostr-tools');
const { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent, matchFilter } = nt;

let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗', msg); } };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const enc = (s) => Buffer.from(s, 'utf8');

// ---------------------------------------------------------------- 1. every JSON example parses
const dir = join(wt, 'site/dev/nostr');
let blocks = 0;
const examples = [];
for (const f of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
  const md = readFileSync(join(dir, f), 'utf8');
  for (const [, body] of md.matchAll(/```jsonc?\n([\s\S]*?)```/g)) {
    blocks++;
    // strip // comments outside strings
    const stripped = body.split('\n').map((line) => {
      let out = '', inStr = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"' && line[i - 1] !== '\\') inStr = !inStr;
        if (!inStr && c === '/' && line[i + 1] === '/') break;
        out += c;
      }
      return out;
    }).join('\n').trim();
    // bare … (outside strings) is schema notation for "more of the same": make it a string
    const deEllipsis = (t) => { let out = '', inStr = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === '"' && t[i - 1] !== '\\') inStr = !inStr; out += !inStr && c === '…' ? '"…"' : c; } return out; };
    const s2 = deEllipsis(stripped);
    const tryParse = (t) => { try { JSON.parse(t); return null; } catch (e) { return e.message; } };
    let err = s2.startsWith('{') && !s2.includes('\n{') ? tryParse(s2) : tryParse(`[${s2.replace(/,\s*$/, '')}]`);
    if (err && !s2.startsWith('{')) err = s2.split('\n').filter((l) => l.trim()).map((l) => tryParse(`[${l.trim().replace(/,\s*$/, '')}]`)).find(Boolean) ?? null;
    if (err && s2.startsWith('{')) err = s2.split('\n').filter((l) => l.trim()).map((l) => tryParse(l.trim())).find(Boolean) ?? null;
    ok(!err, `${f}: example does not parse as JSON (${err}):\n${body.slice(0, 160)}`);
    if (!err && s2.startsWith('{')) { try { const ev = JSON.parse(s2); if (typeof ev.kind === 'number' && Array.isArray(ev.tags)) examples.push([f, ev]); } catch {} }
  }
}

// ---------------------------------------------------------------- helpers implementing the spec
const rid = (kind, pubkey, d) => sha(enc(`${kind}:${pubkey}:${d}`)).slice(0, 12);
const fileTag = (f) => ['file', `x ${f.x}`, `size ${f.size}`, `m ${f.m}`, ...(f.path ? [`path ${f.path}`] : []), ...Object.entries(f.extra ?? {}).map(([k, v]) => `${k} ${v}`)];
const mkFile = (path, m, bytes, extra) => ({ path, m, bytes, x: sha(bytes), size: bytes.length, extra });
const parseFile = (t) => Object.fromEntries(t.slice(1).map((e) => { const i = e.indexOf(' '); return [e.slice(0, i), e.slice(i + 1)]; }));

function itemTags({ kind, pubkey, d, title, files = [], inline = [], type, extra = [], tTopics = [] }) {
  const tags = [['d', d], ['title', title]];
  for (const f of files) tags.push(fileTag(f));
  for (const x of [...new Set(files.map((f) => f.x))]) tags.push(['x', x]);
  for (const f of inline) tags.push(['inline', f.x, 'utf8', f.bytes.toString('utf8')]);
  tags.push(['L', 'wubl'], ['l', `rid:${rid(kind, pubkey, d)}`, 'wubl']);
  tags.push(['t', 'wubl'], ['t', `wubl-${type}`], ...tTopics.map((t) => ['t', t]));
  tags.push(...extra);
  tags.push(['alt', `wubl ${type}: ${title}`]);
  return tags;
}

// rules every item must satisfy (from files.md and reference.md)
function checkItem(ev, label) {
  ok(verifyEvent(ev), `${label}: signature`);
  const size = Buffer.byteLength(JSON.stringify(ev));
  ok(size < 64 * 1024, `${label}: event ${size} bytes >= 64 KiB`);
  const files = ev.tags.filter((t) => t[0] === 'file').map(parseFile);
  for (const f of files) ok(/^[0-9a-f]{64}$/.test(f.x) && /^\d+$/.test(f.size) && f.m, `${label}: file tag missing x/size/m`);
  const fx = new Set(files.map((f) => f.x));
  const xs = ev.tags.filter((t) => t[0] === 'x').map((t) => t[1]);
  ok(xs.length === fx.size && xs.every((x) => fx.has(x)), `${label}: x tags must equal distinct file x`);
  if (files.length > 1) ok(files.every((f) => f.path), `${label}: multi-file items need path on every file`);
  const paths = files.map((f) => f.path?.toLowerCase()).filter(Boolean);
  ok(new Set(paths).size === paths.length, `${label}: duplicate path`);
  for (const p of paths) ok(validPath(p), `${label}: bad path ${p}`);
  for (const t of ev.tags.filter((t) => t[0] === 'inline')) {
    const bytes = t[2] === 'base64' ? Buffer.from(t[3], 'base64') : enc(t[3]);
    ok(sha(bytes) === t[1] && fx.has(t[1]), `${label}: inline bytes hash/x mismatch`);
  }
  const [kind, d] = [ev.kind, ev.tags.find((t) => t[0] === 'd')[1]];
  if (kind >= 33570 && kind <= 33577) {
    ok(ev.tags.some((t) => t[0] === 'l' && t[1] === `rid:${rid(kind, ev.pubkey, d)}` && t[2] === 'wubl'), `${label}: rid label`);
    ok(ev.tags.some((t) => t[0] === 'alt'), `${label}: alt`);
    ok(/^[a-z0-9-]{1,64}$/.test(d), `${label}: d format`);
  }
}

function validPath(p) {
  if (p.startsWith('/') || p.endsWith('/')) return false;
  return p.split('/').every((s) => s && s !== '.' && s !== '..' && Buffer.byteLength(s) <= 255 && !/[<>:"\\|?*\x00-\x1f]/.test(s) && !/[. ]$/.test(s))
    && !/^(wubl-event\.json|.*\.nfo|.*\.par2)$/.test(p);
}

// ---------------------------------------------------------------- 2. build real events
const sk = generateSecretKey(); const pk = getPublicKey(sk);
const sk2 = generateSecretKey(); const pk2 = getPublicKey(sk2);
const now = Math.floor(Date.now() / 1000);
const sign = (kind, tags, content = '', key = sk) => finalizeEvent({ kind, tags, content, created_at: now }, key);
const R = 'wss://relay.example';

// interface hash
const params = [{ id: 'rate', min: 0, max: 10, unit: 'Hz' }, { id: 'depth', min: 0, max: 1 }, { id: 'mode', min: 0, max: 2, options: ['a', 'b', 'c'] }];
const iface = (ps) => sha(enc(JSON.stringify(ps.map((p) => [p.id, p.min, p.max, p.unit ?? '', p.options?.length ?? 0]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)))));
ok(iface(params) === iface([...params].reverse()), 'iface hash independent of order');
ok(iface(params) !== iface(params.map((p) => (p.id === 'rate' ? { ...p, max: 20 } : p))), 'iface hash changes with range');
ok(iface(params) === iface(params.map((p) => ({ ...p, default: 0.5, name: 'X' }))), 'iface ignores default/name');

// NIP-5D manifest (ships today) + listing + preset
const art = enc('<!doctype html><title>wobble</title>');
const manifest = sign(35129, [['d', 'wobble'], ['x', sha(art)], ['t', 'wubl'], ['t', 'wubl-effect'], ['server', 'https://blossom.example']], 'Tape wobble');
const listing = sign(33570, itemTags({ kind: 33570, pubkey: pk, d: 'wobble', title: 'Wobble', type: 'module', tTopics: ['wubl-effect', 'tape'],
  extra: [['impl', 'nip5d', `35129:${pk}:wobble`, R], ['a', `35129:${pk}:wobble`, R, 'impl'], ['params', iface(params)], ['protocol', '0.6'], ['l', 'role:effect', 'wubl'], ['license', 'MIT']] }), 'Tape wow');
const presetJson = enc(JSON.stringify({ format: 'wubl.preset/1', module: `33570:${pk}:wobble`, params: { depth: 0.42, rate: 0.8 } }));
const pf = mkFile('preset.json', 'application/vnd.wubl.preset+json', presetJson);
const preset = sign(33571, itemTags({ kind: 33571, pubkey: pk2, d: 'warm-wow', title: 'WARM WOW', type: 'preset', files: [pf], inline: [pf], tTopics: ['keys'],
  extra: [['a', `33570:${pk}:wobble`, R, 'module'], ['a', `35129:${pk}:wobble`, R, 'module'], ['params', iface(params)], ['l', 'role:effect', 'wubl']] }), 'warm', sk2);
const bundledPreset = sign(33571, itemTags({ kind: 33571, pubkey: pk2, d: 'fat-saw', title: 'FAT SAW', type: 'preset', files: [pf], inline: [pf],
  extra: [['i', 'wubl:device:poly'], ['k', 'wubl:device'], ['params', iface(params)], ['l', 'role:instrument', 'wubl']] }), '', sk2);

// sample, composition, stems, clip, pack, asset
const pcmBytes = Buffer.alloc(4096, 1); const flac = Buffer.alloc(2048, 7);
const sampleF = mkFile('felt-chord-am9.flac', 'audio/flac', flac, { role: 'sample', pcm: sha(pcmBytes), dur: '4.0', rate: '48000', ch: '2' });
const sample = sign(33575, itemTags({ kind: 33575, pubkey: pk, d: 'felt-chord-am9', title: 'Felt chord Am9', type: 'sample', files: [sampleF], tTopics: ['piano'],
  extra: [['l', 'type:one-shot', 'wubl'], ['l', 'key:am', 'wubl'], ['l', 'license:cc-by-4.0', 'wubl'], ['root', '57'], ['license', 'CC-BY-4.0']] }));
const proj = mkFile('project.json', 'application/vnd.wubl.project+json', enc('{"format":"wubl.project/1"}'), { role: 'project' });
const sInSong = mkFile(`samples/${sha(pcmBytes)}.flac`, 'audio/flac', flac, { role: 'sample', pcm: sha(pcmBytes) });
const comp = sign(33572, itemTags({ kind: 33572, pubkey: pk, d: 'late-tram-home', title: 'Late Tram Home', type: 'song', files: [proj, sInSong], tTopics: ['lofi'],
  extra: [['a', `33570:${pk}:wobble`, R, 'module'], ['a', `33575:${pk}:felt-chord-am9`, R, 'sample'], ['i', 'wubl:device:drums'], ['k', 'wubl:device'],
    ['l', 'bpm:84', 'wubl'], ['l', 'key:am', 'wubl'], ['l', 'sig:4/4', 'wubl'], ['license', 'CC-BY-SA-4.0'], ['duration', '92']] }));
const stems = sign(33573, itemTags({ kind: 33573, pubkey: pk, d: 'late-tram-home-stems', title: 'Late Tram Home (stems)', type: 'stems',
  files: ['drums', 'bass', 'keys'].map((p, i) => mkFile(`stems/0${i + 1}-${p}.flac`, 'audio/flac', Buffer.alloc(100 + i, i), { role: 'stem', part: p, dur: '92.3' })),
  extra: [['a', `33572:${pk}:late-tram-home`, R, 'source'], ['l', 'bpm:84', 'wubl'], ['l', 'key:am', 'wubl'],
    ['via', 'bittorrent', 'magnet:?xt=urn:btmh:1220' + 'ab'.repeat(32) + '&dn=x'], ['via', 'usenet', `blossom:${'9f'.repeat(32)}.nzb?xs=blossom.example&sz=48211`, 'group alt.binaries.sounds.flac']] }));
const clipJson = enc(JSON.stringify({ format: 'wubl.clip/1', ppq: 960, name: 'Tram bass A', lengthTicks: 7680, notes: [{ tick: 0, dur: 900, pitch: 45, vel: 0.8 }] }));
const midi = Buffer.from('4d546864000000060000000103c0', 'hex');
const cf = mkFile('clip.json', 'application/vnd.wubl.clip+json', clipJson); const mf = mkFile('clip.mid', 'audio/midi', midi, { role: 'midi' });
const clipTags = itemTags({ kind: 33574, pubkey: pk, d: 'tram-bass-a', title: 'Tram bass A', type: 'clip', files: [cf, mf], inline: [cf], tTopics: ['bass'],
  extra: [['i', 'wubl:device:poly'], ['k', 'wubl:device'], ['a', `33572:${pk}:late-tram-home`, R, 'source'], ['l', 'bpm:84', 'wubl'], ['l', 'key:am', 'wubl'], ['l', 'bars:2', 'wubl'], ['l', 'type:notes', 'wubl']] });
clipTags.push(['inline', mf.x, 'base64', midi.toString('base64')]);
const clip = sign(33574, clipTags);
const packFiles = Array.from({ length: 24 }, (_, i) => mkFile(`kick/kick-${String(i + 1).padStart(2, '0')}.flac`, 'audio/flac', Buffer.alloc(50 + i, i), { role: 'sample', pcm: sha(Buffer.alloc(9, i)), dur: '0.6' }));
const pack = sign(33576, itemTags({ kind: 33576, pubkey: pk, d: 'dusty-kit', title: 'Dusty kit', type: 'pack', files: packFiles,
  extra: [['a', `33575:${pk}:felt-chord-am9`, R, 'member'], ['l', 'type:drum-kit', 'wubl'], ['l', 'license:cc0-1.0', 'wubl'], ['license', 'CC0-1.0']] }));
// worst case: 150 file tags must fit in 64 KiB (reference.md limit)
const big = Array.from({ length: 150 }, (_, i) => mkFile(`samples/one-shot-number-${String(i).padStart(3, '0')}-long-name.flac`, 'audio/flac', Buffer.from([i, i >> 8, 1]), { role: 'sample', pcm: sha(Buffer.from([i, 2])), dur: '0.512', rate: '48000', ch: '2', bits: '24' }));
const bigPack = sign(33576, itemTags({ kind: 33576, pubkey: pk, d: 'big-pack', title: 'Big pack', type: 'pack', files: big, extra: [['l', 'type:sample-pack', 'wubl']] }));
const asset = sign(33577, itemTags({ kind: 33577, pubkey: pk, d: 'wood-room', title: 'Wood room', type: 'asset', files: [mkFile('wood-room.wav', 'audio/wav', Buffer.alloc(77, 3), { dur: '0.6' })],
  extra: [['l', 'type:impulse-response', 'wubl']], tTopics: ['reverb'] }));
const track = sign(36787, [['d', 'late-tram-home'], ['title', 'Late Tram Home'], ['artist', 'Sandwich'], ['url', `https://blossom.example/${sha(flac)}.mp3`], ['x', sha(flac)], ['m', 'audio/mpeg'], ['size', String(flac.length)],
  ['duration', '183'], ['t', 'music'], ['t', 'wubl'], ['a', `33572:${pk}:late-tram-home`, R, 'source'], ['L', 'wubl'], ['l', `rid:${rid(36787, pk, 'late-tram-home')}`, 'wubl'], ['alt', 'Music track: Late Tram Home by Sandwich']]);
const avail = sign(33578, [['d', 'bittorrent:1220' + 'ab'.repeat(32)], ['via', 'bittorrent', 'magnet:?xt=urn:btmh:1220' + 'ab'.repeat(32)], ...stems.tags.filter((t) => t[0] === 'x'),
  ['a', `33573:${pk}:late-tram-home-stems`, R], ['alt', 'Availability: 3 files over bittorrent']], 'seeding', sk2);
const availSample = sign(33578, [['d', `blossom:${rid(33575, pk, 'felt-chord-am9')}`], ['server', 'https://mirror.example'], ['x', sampleF.x], ['a', `33575:${pk}:felt-chord-am9`, R], ['alt', 'Availability: 1 file on Blossom']], '', sk2);

const all = { manifest, listing, preset, bundledPreset, sample, comp, stems, clip, pack, bigPack, asset, track, avail, availSample };
for (const [k, ev] of Object.entries(all)) if (ev.kind !== 35129 && ev.kind !== 36787 && ev.kind !== 33578) checkItem(ev, k);
ok(Buffer.byteLength(JSON.stringify(bigPack)) < 64 * 1024, `150-file pack is ${Buffer.byteLength(JSON.stringify(bigPack))} bytes`);

// ---------------------------------------------------------------- 3. discovery filters (discovery.md recipes) match what they claim
const evs = Object.values(all);
const q = (f) => evs.filter((e) => matchFilter(f, e));
const has = (f, ...want) => { const got = q(f); for (const w of want) ok(got.includes(w), `filter ${JSON.stringify(f).slice(0, 120)} should match ${Object.keys(all).find((k) => all[k] === w)}`); return got; };
const not = (f, ...bad) => { const got = q(f); for (const b of bad) ok(!got.includes(b), `filter ${JSON.stringify(f).slice(0, 100)} should not match ${Object.keys(all).find((k) => all[k] === b)}`); };
const ITEM_KINDS = [33570, 33571, 33572, 33573, 33574, 33575, 33576, 33577, 36787];
has({ kinds: ITEM_KINDS, authors: [pk] }, listing, comp, stems, clip, sample, pack, asset, track);
has({ kinds: [33570, 35129], '#t': ['wubl'] }, listing, manifest);
has({ kinds: [35129], '#t': ['wubl-effect'] }, manifest);
has({ kinds: [33570], '#l': ['role:effect'] }, listing);
has({ kinds: [33570], '#a': [`35129:${pk}:wobble`] }, listing);
has({ kinds: [33571], '#a': [`33570:${pk}:wobble`, `35129:${pk}:wobble`] }, preset);
not({ kinds: [33571], '#a': [`33570:${pk}:wobble`] }, bundledPreset);
has({ kinds: [33571], '#i': ['wubl:device:poly'] }, bundledPreset);
has({ kinds: [33571], '#l': ['role:effect'] }, preset);
has({ kinds: [33575], '#l': ['key:am'] }, sample);
has({ kinds: [33573, 33574, 33572, 36787], '#a': [`33572:${pk}:late-tram-home`] }, stems, clip, track);
not({ kinds: [33573, 33574, 33572, 36787], '#a': [`33572:${pk}:late-tram-home`] }, comp);
has({ kinds: [33578], '#x': [stems.tags.find((t) => t[0] === 'x')[1]] }, avail);
has({ kinds: [33578], '#a': [`33573:${pk}:late-tram-home-stems`] }, avail);
has({ kinds: [33578], '#x': [sampleF.x] }, availSample);
has({ kinds: [33572, 33575, 33576], '#x': [sampleF.x] }, sample, comp);
has({ kinds: ITEM_KINDS, '#l': [`rid:${rid(33573, pk, 'late-tram-home-stems')}`] }, stems);
has({ kinds: [36787], '#t': ['wubl'] }, track);
has({ kinds: [36787], '#a': [`33572:${pk}:late-tram-home`] }, track);
has({ kinds: [33576], '#l': ['type:drum-kit'] }, pack);
has({ kinds: [33577], '#l': ['type:impulse-response'] }, asset);
has({ kinds: [33572], '#a': [`33570:${pk}:wobble`] }, comp);       // songs that use a module
has({ kinds: [33572], '#i': ['wubl:device:drums'] }, comp);
// AND across facets is not one NIP-01 filter: #l with two values is OR
const orHits = q({ kinds: [33575, 33572], '#l': ['bpm:84', 'key:am'] });
ok(orHits.includes(sample) && orHits.includes(comp), '#l values are OR (documented)');
// rid: a hit is verified by recomputing
for (const e of [stems, comp, sample]) { const d = e.tags.find((t) => t[0] === 'd')[1]; ok(e.tags.some((t) => t[1] === `rid:${rid(e.kind, e.pubkey, d)}`), 'rid recompute'); }

// social events reference correctly
const reaction = sign(7, [['a', `33572:${pk}:late-tram-home`, R], ['e', comp.id, R, pk], ['p', pk], ['k', '33572']], '+', sk2);
const comment = sign(1111, [['A', `33572:${pk}:late-tram-home`, R], ['K', '33572'], ['P', pk], ['a', `33572:${pk}:late-tram-home`, R], ['e', comp.id, R, pk], ['k', '33572'], ['p', pk], ['position', '38.5'], ['tick', '61440']], 'nice', sk2);
const report = sign(1984, [['x', sha(art), 'malware'], ['e', manifest.id, 'malware'], ['p', pk]], 'bad', sk2);
evs.push(reaction, comment, report); all.reaction = reaction; all.comment = comment; all.report = report;
has({ kinds: [7, 16, 1111, 9735], '#a': [`33572:${pk}:late-tram-home`] }, reaction, comment);
has({ kinds: [1984], '#x': [sha(art)] }, report);

// ---------------------------------------------------------------- 4. release names round-trip
const TYPES = ['MODULE', 'PRESET', 'SONG', 'STEMS', 'CLIP', 'SAMPLE', 'PACK', 'ASSET', 'TRACK', 'ALBUM'];
const KEYS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'].flatMap((k) => [k, k + 'm']);
const FACET = new RegExp(`^(\\d{1,3}BPM|${KEYS.map((k) => k.replace('#', '\\#')).join('|')}|FLAC|WAV|AIFF|OGG|MP3|MIDI|HTML|\\d{1,2}BIT|\\d{2,3}KHZ)$`);
const word = (s) => {
  let w = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[ -]/g, '.').replace(/[^A-Za-z0-9._+]/g, '').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
  return (w || 'Untitled').slice(0, 48).replace(/\.$/, '');
};
function formatName({ artist, title, type, facets = [], rid }) { return [word(artist), word(title), type, ...facets, 'WUBL', rid].join('-'); }
function parseName(n) {
  const f = n.split('-');
  if (f.length < 5 || f.at(-2) !== 'WUBL' || !/^[0-9a-f]{12}$/.test(f.at(-1))) return null;
  const [artist, title, type] = f; const facets = f.slice(3, -2);
  if (!TYPES.includes(type) || !facets.every((x) => FACET.test(x))) return null;
  if (![artist, title].every((w) => /^[A-Za-z0-9._+]{1,48}$/.test(w))) return null;
  if (Buffer.byteLength(n) > 200) return null;
  return { artist, title, type, facets, rid: f.at(-1) };
}
const cases = [
  { artist: 'Sandwich', title: 'Late Tram Home', type: 'STEMS', facets: ['84BPM', 'Am', 'FLAC', '24BIT', '48KHZ'], rid: '3f2a9c01d4e7' },
  { artist: 'Björk-ish & Co', title: 'Ünïcode — dash - title!!', type: 'TRACK', facets: ['MP3'], rid: 'abcdefabcdef' },
  { artist: '', title: '...', type: 'PACK', facets: [], rid: '000000000000' },
  { artist: 'a'.repeat(80), title: 'b'.repeat(80), type: 'SONG', facets: ['120BPM', 'C#m'], rid: '0123456789ab' },
];
for (const c of cases) {
  const n = formatName(c); const p = parseName(n);
  ok(p && p.rid === c.rid && p.type === c.type && JSON.stringify(p.facets) === JSON.stringify(c.facets) && p.artist === word(c.artist) && p.title === word(c.title), `release name round-trip: ${n}`);
}
for (const n of readFileSync(join(dir, 'naming.md'), 'utf8').match(/^[A-Za-z0-9._+]+-[A-Za-z0-9._+-]+-WUBL-[0-9a-f]{12}$/gm) ?? []) ok(parseName(n), `naming.md example parses: ${n}`);
for (const f of readdirSync(dir).filter((f) => f.endsWith('.md'))) for (const [n] of readFileSync(join(dir, f), 'utf8').matchAll(/[A-Za-z0-9._+]+-[A-Za-z0-9._+]+-[A-Z]+(?:-[A-Za-z0-9#]+)*-WUBL-[0-9a-f]{12}/g)) ok(parseName(n), `${f}: release name in text parses: ${n}`);
ok(!parseName('Some-Movie-2026-1080p-GROUP'), 'non-wubl name rejected');
ok(!parseName('A-B-STEMS-84BPM-WUBL-XYZ'), 'bad rid rejected');
// usenet subject
const subj = (n, i, c, file, p, ps) => `${n} [${i}/${c}] - "${file}" yEnc (${p}/${ps})`;
const re = /^(\S+) \[(\d+)\/(\d+)\] - "([^"\/]+)" yEnc \((\d+)\/(\d+)\)$/;
const s = subj(formatName(cases[0]), 3, 9, '01-drums.flac', 1, 42);
const m = re.exec(s); ok(m && parseName(m[1]) && m[4] === '01-drums.flac', `usenet subject parses: ${s}`);

// ---------------------------------------------------------------- 4b. the documented example events follow the rules
const TYPE_OF = { 33570: 'module', 33571: 'preset', 33572: 'song', 33573: 'stems', 33574: 'clip', 33575: 'sample', 33576: 'pack', 33577: 'asset' };
const MARKERS = new Set(['module', 'sample', 'preset', 'source', 'remix', 'fork', 'member', 'prev', 'impl', 'repo']);
const tagv = (ev, n) => ev.tags.filter((t) => t[0] === n);
let exCount = 0;
for (const [f, ev] of examples) {
  const L = `${f} example kind ${ev.kind}`;
  if (ev.kind === 33572 && !ev.tags.some((t) => t[0] === 'title')) {
    exCount++;
    ok(ev.content === '' && ev.tags.every((t) => ['d', 'via', 'server', 'alt'].includes(t[0])) && ev.tags.some((t) => t[1] === 'hashtree' && t.includes('enc rnd-v1')), `${L}: unlisted song has a readable tag or no encrypted tree`);
    continue;
  }
  const has1 = (n) => ok(tagv(ev, n).length >= 1, `${L}: needs ${n}`);
  if (TYPE_OF[ev.kind]) {
    exCount++;
    for (const n of ['d', 'title', 'alt']) has1(n);
    ok(tagv(ev, 'L').some((t) => t[1] === 'wubl'), `${L}: L wubl`);
    ok(tagv(ev, 'l').some((t) => /^rid:[0-9a-f]{12}$/.test(t[1]) && t[2] === 'wubl'), `${L}: l rid`);
    const ts = tagv(ev, 't').map((t) => t[1]);
    ok(ts.includes('wubl') && ts.includes(`wubl-${TYPE_OF[ev.kind]}`), `${L}: t wubl and wubl-${TYPE_OF[ev.kind]}`);
    if (ev.kind === 33570) { const role = tagv(ev, 'l').find((t) => t[1].startsWith('role:'))?.[1].slice(5); ok(role && ts.includes(`wubl-${role}`), `${L}: t wubl-<role>`); }
    const lic = tagv(ev, 'license')[0]?.[1];
    if (lic) ok(tagv(ev, 'l').some((t) => t[1] === `license:${lic.toLowerCase()}`), `${L}: license tag without l license:${lic.toLowerCase()}`);
    const files = tagv(ev, 'file').map(parseFile);
    for (const fl of files) ok(fl.x && fl.size && fl.m, `${L}: file tag needs x, size, m`);
    const fx = new Set(files.map((fl) => fl.x)); const xs = tagv(ev, 'x').map((t) => t[1]);
    ok(xs.length === fx.size && xs.every((x) => fx.has(x)), `${L}: x tags must equal the file tags' x`);
    if (files.length > 1) ok(files.every((fl) => fl.path), `${L}: every file needs a path`);
    for (const fl of files) if (fl.path) ok(validPath(fl.path.toLowerCase()), `${L}: bad path ${fl.path}`);
    for (const t of tagv(ev, 'inline')) ok(fx.has(t[1]) && ['utf8', 'base64'].includes(t[2]), `${L}: inline must name a file x and an encoding`);
    for (const t of [...tagv(ev, 'a'), ...tagv(ev, 'e')]) if (t[3]) ok(MARKERS.has(t[3]), `${L}: unknown marker ${t[3]}`);
    for (const t of tagv(ev, 'l')) ok(t[2] === 'wubl' && /^[a-z]+:/.test(t[1]), `${L}: l tags are <facet>:<value> in wubl`);
  } else if (ev.kind === 36787) {
    exCount++;
    for (const n of ['d', 'title', 'artist', 'url', 'duration', 'alt', 'x', 'm', 'size']) has1(n);
    ok(/^\d+$/.test(tagv(ev, 'duration')[0]?.[1] ?? ''), `${L}: duration in whole seconds`);
    ok(tagv(ev, 't').some((t) => t[1] === 'music') && tagv(ev, 't').some((t) => t[1] === 'wubl'), `${L}: t music and wubl`);
    ok(tagv(ev, 'l').some((t) => t[1].startsWith('rid:')), `${L}: rid`);
  } else if (ev.kind === 34139) {
    exCount++;
    for (const n of ['d', 'title', 'alt']) has1(n);
    ok(tagv(ev, 't').some((t) => ['album', 'playlist'].includes(t[1])), `${L}: t album or playlist`);
    ok(tagv(ev, 'l').some((t) => t[1].startsWith('rid:')), `${L}: rid`);
  } else if (ev.kind === 33578) {
    exCount++;
    ok(/^(bittorrent|ipfs|usenet|blossom|https):/.test(tagv(ev, 'd')[0]?.[1] ?? ''), `${L}: d is <transport>:<id>`);
    ok(tagv(ev, 'x').length >= 1 && (tagv(ev, 'via').length + tagv(ev, 'server').length) >= 1 && tagv(ev, 'alt').length === 1, `${L}: x, via/server, alt`);
  }
}
ok(exCount >= 11, `expected at least 11 documented example events, found ${exCount}`);

// ---------------------------------------------------------------- 4c. hashtree locators, big songs and unlisted songs
const HT_KEYS = new Set(['v', 'files', 'bytes', 'enc']);
/** Why a `via hashtree` tag is invalid, or null (files.md#hashtree). */
function treeProblem(t) {
  if (!/^blossom:[0-9a-f]{64}\.bdir$/.test(t[2] ?? '')) return 'locator';
  const p = new Map();
  for (const e of t.slice(3)) { const i = e.indexOf(' '), k = e.slice(0, i); if (i < 1 || p.has(k)) return 'entry'; if (HT_KEYS.has(k)) p.set(k, e.slice(i + 1)); }
  if (p.get('v') !== '1') return 'version';
  if (p.has('enc') && p.get('enc') !== 'rnd-v1') return 'encryption';
  if (p.has('enc') && (p.has('files') || p.has('bytes'))) return 'encrypted tree gives counts';
  for (const k of ['files', 'bytes']) if (p.has(k) && !/^[1-9]\d*$/.test(p.get(k))) return k;
  if (Number(p.get('files') ?? 1) > 4096) return 'files';
  return null;
}
const treeOf = (ev) => ev.tags.filter((t) => t[0] === 'via' && t[1] === 'hashtree');
/** Why an unlisted song is invalid, or null (works.md#unlisted-songs). */
function unlistedProblem(ev) {
  if (ev.kind !== 33572 || ev.content !== '') return 'kind or content';
  if (!ev.tags.every((t) => ['d', 'via', 'server', 'alt'].includes(t[0]))) return 'readable tag';
  const tree = treeOf(ev), one = (n) => ev.tags.filter((t) => t[0] === n);
  if (tree.length !== 1 || one('via').length !== 1 || !tree[0].includes('enc rnd-v1')) return 'tree';
  if (treeProblem(tree[0])) return treeProblem(tree[0]);
  if (one('d').length !== 1 || !/^[0-9a-f]{32}$/.test(one('d')[0][1])) return 'd';
  if (one('alt').length !== 1 || one('alt')[0][1] !== 'An unlisted song. It opens with its link.') return 'alt';
  return null;
}
/** A public song may list only project.json when a tree carries the rest (works.md#big-songs). */
function bigSongProblem(ev) {
  const t = treeOf(ev), files = ev.tags.filter((x) => x[0] === 'file').map(parseFile);
  if (t.length !== 1 || treeProblem(t[0]) || t[0].some((e) => e.startsWith('enc '))) return 'tree';
  return files.length === 1 && files[0].path === 'project.json' && files[0].role === 'project' ? null : 'project.json';
}
/** The link: everything in the fragment, nothing a browser would send. */
function linkProblem(s) {
  let u; try { u = new URL(s); } catch { return 'url'; }
  if (u.search || /[0-9a-f]{66}/.test(u.pathname)) return 'key or id outside the fragment';
  const p = new URLSearchParams(u.hash.slice(1));
  let a; try { a = nt.nip19.decode(p.get('unlisted') ?? ''); } catch { return 'naddr'; }
  if (a.type !== 'naddr' || a.data.kind !== 33572) return 'naddr';
  if (!p.has('k')) return 'missing key';
  return /^02[0-9a-f]{64}$/.test(p.get('k')) ? null : 'key';
}
const htRoot = `blossom:${'a1'.repeat(32)}.bdir`;
for (const t of [[htRoot, 'v 1'], [htRoot, 'v 1', 'files 212', 'bytes 734003200'], [htRoot, 'v 1', 'enc rnd-v1'], [htRoot, 'v 1', 'later thing']])
  ok(treeProblem(['via', 'hashtree', ...t]) === null, `hashtree tag should be valid: ${t}`);
for (const [why, ...t] of [['locator', 'htree://x', 'v 1'], ['locator', htRoot.replace('.bdir', ''), 'v 1'], ['locator', `${htRoot}?k=02${'ab'.repeat(32)}`, 'v 1'], ['version', htRoot], ['version', htRoot, 'v 2'],
  ['entry', htRoot, 'v 1', 'v 1'], ['encryption', htRoot, 'v 1', 'enc chk-v1'], ['encrypted tree gives counts', htRoot, 'v 1', 'enc rnd-v1', 'files 3'], ['files', htRoot, 'v 1', 'files 4097'], ['files', htRoot, 'v 1', 'files 0'], ['bytes', htRoot, 'v 1', 'bytes -1']])
  ok(treeProblem(['via', 'hashtree', ...t]) === why, `hashtree tag should fail (${why}): ${t}`);

const bigSong = sign(33572, itemTags({ kind: 33572, pubkey: pk, d: 'big-song', title: 'Big song', type: 'song', files: [proj], extra: [['via', 'hashtree', htRoot, 'v 1', 'files 212', 'bytes 734003200']] }));
checkItem(bigSong, 'big song'); ok(bigSongProblem(bigSong) === null, 'big song: project.json and a tree');
ok(bigSongProblem(comp) === 'tree', 'a song with no tree is not a big song');
ok(bigSongProblem(sign(33572, itemTags({ kind: 33572, pubkey: pk, d: 'b', title: 'B', type: 'song', files: [sInSong], extra: [['via', 'hashtree', htRoot, 'v 1']] }))) === 'project.json', 'big song without project.json fails');

const unlistedTags = [['d', '0f'.repeat(16)], ['via', 'hashtree', htRoot, 'v 1', 'enc rnd-v1'], ['server', 'https://blossom.example'], ['alt', 'An unlisted song. It opens with its link.']];
const unlisted = sign(33572, unlistedTags);
ok(unlistedProblem(unlisted) === null, 'unlisted song is valid');
for (const bad of [['title', 'Late Tram Home'], ['x', proj.x], fileTag(proj), ['t', 'wubl'], ['L', 'wubl'], ['a', `33575:${pk}:kick`], ['i', 'wubl:device:drums'], ['inline', proj.x, 'utf8', '{}']])
  ok(unlistedProblem(sign(33572, [...unlistedTags, bad])) === 'readable tag', `unlisted song with ${bad[0]} fails`);
ok(unlistedProblem(sign(33572, unlistedTags, 'a note')) === 'kind or content', 'unlisted song with content fails');
ok(unlistedProblem(sign(33572, unlistedTags.map((t) => t[0] === 'd' ? ['d', 'late-tram-home'] : t))) === 'd', 'unlisted song with a readable d fails');
ok(unlistedProblem(sign(33572, unlistedTags.map((t) => t[0] === 'via' ? t.slice(0, 4) : t))) === 'tree', 'unlisted song without encryption fails');
for (const f of [{ '#t': ['wubl'] }, { '#t': ['wubl-song'] }, { '#L': ['wubl'] }, { '#l': ['type:song'] }]) ok(!matchFilter({ kinds: [33572], ...f }, unlisted), 'an unlisted song matches no label filter');

const naddr = nt.nip19.naddrEncode({ kind: 33572, pubkey: pk, identifier: '0f'.repeat(16), relays: [R] }), k = '02' + 'cd'.repeat(32), app = 'https://wubl.one/app/';
ok(linkProblem(`${app}#unlisted=${naddr}&k=${k}`) === null, 'unlisted link is valid');
for (const [why, l] of [['missing key', `${app}#unlisted=${naddr}`], ['key', `${app}#unlisted=${naddr}&k=${k.slice(2)}`], ['key', `${app}#unlisted=${naddr}&k=01${k.slice(2)}`], ['naddr', `${app}#unlisted=nope&k=${k}`],
  ['key or id outside the fragment', `${app}?k=${k}#unlisted=${naddr}`], ['key or id outside the fragment', `${app}${k}#unlisted=${naddr}`]]) ok(linkProblem(l) === why, `unlisted link should fail (${why})`);

// ---------------------------------------------------------------- 5. IPFS derivable CID for raw single-block files
const b32 = (buf) => { const A = 'abcdefghijklmnopqrstuvwxyz234567'; let bits = 0, val = 0, out = ''; for (const by of buf) { val = (val << 8) | by; bits += 8; while (bits >= 5) { out += A[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += A[(val << (5 - bits)) & 31]; return out; };
const cidRaw = (hex) => 'b' + b32(Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), Buffer.from(hex, 'hex')]));
const helloCid = cidRaw(sha(enc('hello world')));
ok(helloCid.startsWith('bafkrei'), `raw CID prefix: ${helloCid}`);
// known value: `ipfs add --cid-version 1 --raw-leaves` of "hello world" (no newline)
ok(helloCid === 'bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e', `raw CID of "hello world": ${helloCid}`);

console.log(`nostr design check: ${passes} checks passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
