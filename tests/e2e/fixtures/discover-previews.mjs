// One loopback relay and one file origin. Actual signed items and WAVs, including old listings with no hints.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { file, hash, item, kinds, parseEvent } from '../../../packages/nostr/src/index.ts';
import { encodeWav } from '../../../packages/engine/src/wav.ts';
import { activityTag, waveform, waveformTag } from '../../../apps/studio/src/nostr/preview-hints.ts';
import { answer } from './relay-world.mjs';

const { WebSocketServer } = createRequire(new URL('../../../packages/nostr/package.json', import.meta.url))('ws');
const rate = 48000;
const bar = 3840;
const melody = [62, 65, 69, 72, 76, 72, 69, 65, 60, 64, 67, 71, 74, 71, 67, 64];
const chords = [[53, 57, 60, 64], [50, 57, 60, 65], [48, 55, 59, 64], [46, 53, 57, 62]];
const note = (tick, dur, pitch, vel = 0.7) => ({ tick, dur, pitch, vel });
const drums = Array.from({ length: 32 }, (_, i) => [
  note(240 * i, 130, 38, i % 2 ? 0.35 : 0.75),
  ...([0, 5, 10, 11].includes(i % 16) ? [note(240 * i, 210, 36)] : []),
  ...(i % 8 === 4 ? [note(240 * i, 200, 37)] : []),
]).flat();

// Eighth-note pulses of a repeating motif. Each recording has a distinct envelope and duration.
const groove = [1, 0.18, 0.35, 0.55, 0.8, 0.24, 0.74, 0, 1, 0.44, 0.23, 0.86, 0.38, 0.55, 0.75, 0.31];
function sound(hits, bpm, decay) {
  const step = Math.round(rate * 30 / bpm), pcm = new Float32Array(2 * step * hits.length);
  const hz = [146.8, 220, 349.2, 293.7, 329.6, 220, 196, 220];
  for (let i = 0; i < pcm.length / 2; i++) {
    const n = Math.floor(i / step), t = (i % step) / rate;
    const gain = hits[n] * Math.exp(-t * decay * (1 + (n * 7 % 13) / 10));
    const phase = 2 * Math.PI * hz[n % hz.length] * t;
    pcm[2 * i] = pcm[2 * i + 1] = gain * (0.78 * Math.sin(phase) + 0.2 * Math.sin(2.016 * phase));
  }
  return pcm;
}

export async function previewCatalogue(starter) {
  const events = [], blobs = new Map(), gets = [];
  const server = createServer((req, res) => {
    const blob = blobs.get(req.url);
    if (req.method === 'GET') gets.push(req.url.slice(1));
    res.writeHead(blob ? 200 : 404, { 'Access-Control-Allow-Origin': '*', 'Content-Length': blob?.length ?? 0 });
    res.end(blob);
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => ws.on('message', (raw) => {
    const [verb, id, ...filters] = JSON.parse(String(raw));
    if (verb !== 'REQ') return;
    for (const e of answer(events, filters)) ws.send(JSON.stringify(['EVENT', id, e]));
    ws.send(JSON.stringify(['EOSE', id]));
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const close = () => { for (const c of wss.clients) c.terminate(); wss.close(); server.close(); };
  try {
    return { ...catalogue(starter, host, events, blobs), gets, close };
  } catch (error) {
    close();
    throw error;
  }
}

function catalogue(starter, host, events, blobs) {
  const relay = 'ws://' + host + '/';
  const keys = {};
  const now = Math.floor(Date.now() / 1000);
  const [owner, ...artists] = ['Listener', 'Mira Vale', 'Koa Reed', 'Lou Ash', 'Vera Birch', 'Emil Ma'].map((name) => {
    const key = generateSecretKey();
    const sign = (e) => events.push(finalizeEvent({ created_at: now - 60, tags: [], content: '', ...e }, key));
    sign({ kind: kinds.profile, content: JSON.stringify({ name }) });
    sign({ kind: kinds.relays, tags: [['r', relay]] });
    return { pk: getPublicKey(key), sign };
  });
  owner.sign({ kind: kinds.follows, tags: artists.map(({ pk }) => ['p', pk]) });
  function upload(d, bytes, attrs) {
    blobs.set('/' + d, bytes);
    return file(bytes, { urls: ['http://' + host + '/' + d], ...attrs });
  }
  function record(d, title, spec, hint) {
    const i = Object.keys(keys).length;
    const artist = artists[i % artists.length];
    const event = item(artist.pk, { d, title, ...spec }, now - (i + 1) ** 2 * 360);
    if (hint) event.tags.push(hint);
    artist.sign(event);
    keys[d] = parseEvent(events.at(-1)).key;
  }
  function song(d, title, bpm, bars) {
    const end = bars * bar;
    const spans = [
      [[0, 12], [15, 29]], [[4, 17], [20, 32]], [[0, 7], [9, 14], [18, 28]], [[6, 12], [15, 23], [25, 30]],
    ];
    if (bars < 64) spans.reverse();
    const lanes = starter.tracks.map((t, i) => t.slots.some(Boolean) ? spans[i % spans.length].map(([a, b]) => ({
      id: 'r' + i + '-' + a, slot: t.slots.findIndex(Boolean), startTick: end * a / 32, lengthTicks: end * (b - a) / 32, offsetTicks: 0,
    })) : []);
    const project = { ...starter, name: title, bpm, arrangement: { lanes, markers: [], loop: { startTick: 0, endTick: end, on: false } } };
    const clips = project.tracks.flatMap((t) => t.slots).filter(Boolean).length;
    const modules = project.tracks.flatMap((t) => [t.instrument, ...t.effects]).filter(Boolean);
    record(d, title, { type: 'song', duration: Math.round(bars * 240 / bpm), license: 'CC-BY-4.0',
      facets: ['bpm:' + bpm, 'sig:4/4', 'key:dm', 'bars:' + bars, 'tracks:' + project.tracks.length, 'clips:' + clips],
      external: modules.map((m) => 'wubl:device:' + m.kind),
      files: [upload(d, Buffer.from(JSON.stringify(project)), { m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' })],
    }, activityTag(project, end));
  }
  function notes(d, title, pitches, bpm, subtype = 'notes') {
    record(d, title, { type: 'clip', subtype, facets: ['bpm:' + bpm, 'sig:4/4'], clip: {
      id: d, name: title, lengthTicks: 2 * bar, notes: pitches.map((x, i) => typeof x === 'number' ? note(i * 480, 390, x) : x),
    } });
  }
  function audio(d, title, hits, bpm, decay, mode = 'published') {
    const pcm = sound(hits, bpm, decay), frames = pcm.length / 2;
    // An ordinary 16-bit WAV exercises decodeAudioData and the transfer back to the worker.
    const f = upload(d, encodeWav(pcm, rate, mode === 'old' ? 's16' : 'f32'), {
      m: 'audio/wav', role: 'sample', path: d + '.wav', dur: frames / rate, frames, rate, ch: 2,
      pcm: mode === 'old' ? undefined : hash(new Uint8Array(pcm.buffer)),
    });
    const kind = mode === 'clip' ? { type: 'clip', subtype: 'audio', clip: {
      id: d, name: title, lengthTicks: bar, notes: [], audio: { sample: 'sha256:' + f.pcm, start: rate, frames: 2 * rate, gain: 0 },
    } } : { type: 'sample', subtype: 'loop' };
    record(d, title, { ...kind, files: [f], facets: ['bpm:' + bpm] }, mode === 'old' ? undefined : waveformTag(f.x, waveform(pcm)));
  }
  song('river', 'Where the River Widens', 96, 64);
  notes('glass', 'Glasshouse Arpeggio', melody, 120);
  audio('pocket', 'Pocket Percussion', groove, 120, 12);
  notes('felt', 'Felt Piano Changes', chords.flatMap((c, i) => c.map((pitch) => note(i * 1920, 1720, pitch))), 82);
  notes('brush', 'Brush Turnaround', drums, 108, 'drums');
  audio('tape', 'Tape Echoes', [1, 0.76, 0.58, 0.43, 0.32, 0.26, 0.18, 0.13], 96, 7, 'old');
  audio('bells', 'Porcelain Bells', [...groove].reverse(), 120, 4, 'clip');
  song('garden', 'Garden After Dark', 118, 48);
  notes('bass', 'Low Tide Bass', [38, 38, 50, 45, 43, 41, 38, 36, 34, 34, 46, 41, 36, 38, 41, 45], 110);
  audio('dusk', 'Dusk Marimba', [0.2, 0.55, 0.9, 0.65, 0, 0.83, 0.44, 0.19], 90, 12);
  record('glasskeys', 'Glass Keys', { type: 'module', role: 'instrument', implementations: [{ format: 'nip5d', ref: kinds.manifest + ':' + artists[0].pk + ':glasskeys' }] });
  notes('chorale', 'Quiet Chorale', chords.flatMap((c, i) => c.slice(1).map((pitch) => note(i * 1920 + 240, 1380, pitch - 5))), 74);
  audio('rain', 'Amber Tape Wash', [0.23, 0.6, 0.81, 1, 0.9, 0.81, 0.6, 0.23], 80, 2);
  record('ember', 'Ember Pad', { type: 'preset', role: 'instrument', params: 'c'.repeat(64), preset: { format: 'wubl.preset/1', module: 'wubl:device:poly', params: { attack: 0.4 } } });
  notes('skip', 'Side Street Shuffle', drums.filter((n) => n.tick % 720), 126, 'drums');
  record('loops', 'Night Bus Loops', { type: 'pack', subtype: 'sample-pack', members: [keys.pocket, keys.dusk, keys.rain] });
  notes('dew', 'Dewdrops', melody.map((n, k) => n + (k % 3) * 2), 95);
  notes('sync', 'Pickup', melody.map((n, k) => note(k * 480 + 120, 310, n - 7)), 82);
  audio('far', 'Far Shore', [1, 0.2, 0.7, 0.4], 80, 16, 'old'); // Inside the virtual list's overscan, outside the visible viewport.
  return { owner: owner.pk, relay, keys };
}
