// Opt in from the repository root with node packages/nostr/test/benchmark.mjs [--relay]
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { lastValueFrom, take, tap, toArray } from 'rxjs';
import { WebSocketServer } from 'ws';
import { NostrClient } from '../src/client.ts';
import { Catalog } from '../src/catalog.ts';
import { item } from '../src/items.ts';
import { openNativeCatalog } from '../src/native.ts';
import { openWebCatalog } from '../src/web.ts';
import { kinds, warmupVerification } from '../src/wire.ts';

const authors = Array.from({ length: 8 }, () => generateSecretKey());
const events = Array.from({ length: 500 }, (_, i) => {
  const author = authors[i % authors.length];
  const title = 'Electric piano riff ' + i;
  const bpm = 90 + i % 30;
  const notes = Array.from({ length: 16 }, (_, n) => ({
    tick: n * 480, dur: 360, pitch: (i % 5 ? 57 : 60) + [0, 3, 7, 10][(n + i) % 4], vel: n % 4 ? 0.6 : 0.9,
  }));
  return finalizeEvent(item(getPublicKey(author), {
    type: 'clip', subtype: 'notes', d: 'riff-' + i, title, description: 'Two bars of arpeggiated minor seventh chords.',
    topics: ['lofi', 'piano'], license: 'CC0-1.0', external: ['wubl:device:poly'],
    facets: [i % 5 ? 'key:am' : 'key:cm', 'bpm:' + bpm, 'sig:4/4', 'bars:2'],
    clip: { format: 'wubl.clip/1', name: title, ppq: 960, lengthTicks: 7680, bpm, notes },
  }, 1700000000 + i), author);
});
const filters = [{ kinds: [kinds.clip], '#l': ['key:am'] }];
const matching = events.filter((_, i) => i % 5);
const expected = matching.map(e => e.id).reverse();
const ms = start => +(performance.now() - start).toFixed(3);
const id = entry => entry.event.id;

async function stream(db) {
  const ids = [];
  let first;
  const start = performance.now();
  await new Promise((resolve, reject) => db.stream(filters).subscribe({
    next(entry) {
      if (!ids.length) first = ms(start);
      ids.push(id(entry));
    },
    complete: resolve, error: reject,
  }));
  const all = ms(start);
  assert.deepEqual(ids, expected);
  return { first, all };
}

async function measure(db, cold) {
  const initial = cold ? await stream(db) : { first: 'n/a', all: 'n/a' };
  const warm = await stream(db);
  const start = performance.now();
  const matches = db.query(filters);
  const query = ms(start);
  assert.deepEqual(matches.map(id), expected);
  // Median of 21 warm single-coordinate reads, each for a different matching clip.
  const times = Array.from({ length: 21 }, (_, n) => {
    const i = 1 + n * 20;
    const lookup = [{ kinds: [kinds.clip], authors: [events[i].pubkey], '#d': ['riff-' + i], limit: 1 }];
    const start = performance.now();
    const result = db.query(lookup);
    const time = ms(start);
    assert.deepEqual(result.map(id), [events[i].id]);
    return time;
  });
  assert.deepEqual(db.query([{ kinds: [kinds.clip] }]).map(id), events.map(e => e.id).reverse());
  return {
    coldFirst: initial.first, coldAll: initial.all, warmFirst: warm.first, warmAll: warm.all,
    warmQuery: query, warmLookupMedian: times.sort((a, b) => a - b)[10],
  };
}

async function measureReopened(db) {
  try { return await measure(db, true); }
  finally { db.close(); }
}

const root = mkdtempSync(join(tmpdir(), 'wubl-catalog-'));
const path = join(root, 'catalog.sqlite');
const memory = new Catalog();
try {
  const seed = openNativeCatalog(path);
  try {
    for (const event of events) {
      assert.equal(seed.ingest(event)?.event.id, event.id);
      assert.equal(memory.ingest(event)?.event.id, event.id);
    }
  } finally { seed.close(); }
  const bytes = readFileSync(path);
  console.log(process.version, process.platform, process.arch, cpus()[0]?.model);
  const started = performance.now();
  assert.equal(await warmupVerification(), true);
  console.log('Signature verifier startup (ms)', ms(started), 'excluded from all stream timings.');
  console.log('500 signed clips, 400 matching, 8 authors,', bytes.length, 'SQLite bytes. All times in ms.');
  console.log('Cold streams start with an empty verification cache. Timings exclude opening SQLite and loading WASM.');
  console.table({
    native: await measureReopened(openNativeCatalog(path)),
    'sql.js in Node': await measureReopened(await openWebCatalog({ bytes })),
    memory: await measure(memory, false),
  });
} finally {
  memory.close();
  rmSync(root, { recursive: true, force: true });
}

// Deliver oldest-first, opposite to local catalogue order. One event in ten arrives twice.
async function measureRelay() {
  const servers = [0, 1].map(() => new WebSocketServer({ host: '127.0.0.1', port: 0 }));
  let client, first;
  const requested = new Set();
  try {
    await Promise.all(servers.map(server => once(server, 'listening')));
    const relays = servers.map(server => 'ws://127.0.0.1:' + server.address().port + '/');
    servers.forEach((server, index) => server.on('connection', socket => socket.once('message', async data => {
      const [op, sub] = JSON.parse(data.toString());
      if (op !== 'REQ') return;
      requested.add(index);
      if (index === 0) return; // Stay silent until the client unsubscribes.
      for (const [i, event] of matching.entries()) {
        const frame = JSON.stringify(['EVENT', sub, event]);
        socket.send(frame);
        if (i % 10 === 0) socket.send(frame);
        if (i % 32 === 0) await setImmediate(); // Give the client time on the same event loop.
      }
      socket.send(JSON.stringify(['EOSE', sub]));
    })));
    client = new NostrClient({ settings: { lookupRelays: [], relays } });
    const start = performance.now();
    const rows = await lastValueFrom(client.discover({ filters }).pipe(
      tap(() => { first ??= ms(start); }), take(matching.length), toArray(),
    ));
    const all = ms(start);
    assert.equal(requested.size, 2);
    assert.ok(rows.every((r, i) => r.type === 'insert' && r.row.slot === i && r.row.source === relays[1]));
    assert.deepEqual(rows.map(r => id(r.row.entry)), matching.map(e => e.id));
    assert.deepEqual(client.catalog.query(filters).map(id), expected);
    console.log('Applesauce loopback, one silent relay, 440 EVENT frames, 400 verified rows, including connection (ms)');
    console.table({ discover: { first, all } });
  } finally {
    client?.close();
    await Promise.all(servers.map(server => {
      for (const socket of server.clients) socket.terminate();
      return new Promise(resolve => server.close(resolve));
    }));
  }
}

if (process.argv.includes('--relay')) await measureRelay();
