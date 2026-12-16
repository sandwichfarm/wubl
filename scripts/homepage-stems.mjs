// Renders the homepage's music with wubl itself: eight bars of the demo song (LIFT 2, bars 57–64) through the
// studio's own stem export, grouped into five layers, made seamless as loops and encoded as MP3 into
// apps/web/public/stems. Run it again when the demo song or its modules change; the files are committed.
//
//   pnpm build && node scripts/homepage-stems.mjs      (needs lame on PATH; never opens a visible window)
//
// Each file is the loop with half a second of wrap-around on both sides, so a decoder's encoder-delay offset
// only shifts the phase (the same for every stem) and never puts a gap in the loop. The page loops
// [PAD, PAD + LOOP) seconds. LOOP and PAD are written to apps/web/public/stems/stems.json.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/web/public/stems');
const PORT = process.env.WUBL_PORT ?? '4391';
const SR = 48000, BPM = 88, FIRST_BAR = 56, BARS = 8, TAIL = 4, TICKS_PER_BAR = 3840;
const LOOP = Math.round(BARS * 4 * 60 / BPM * SR), PAD = SR / 2;
// Demo-song track order: DRUMS BASS KEYS PIANO PAD ARP LEAD DUST (apps/studio/src/demo.ts).
const GROUPS = { air: [4, 7], drums: [0], bass: [1], keys: [2, 3], lead: [5, 6] };

if (spawnSync('lame', ['--version']).status !== 0) { console.error('lame is not on PATH'); process.exit(1); }
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: 'ignore' });
try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url);
  await page.evaluate(() => new Promise((done) => { localStorage.clear(); const q = indexedDB.deleteDatabase('wubl'); q.onsuccess = q.onerror = () => done(); setTimeout(done, 5000); }));
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 8 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 60000 });
  console.log('studio ready; rendering bars', FIRST_BAR + 1, 'to', FIRST_BAR + BARS);
  const tracks = [...new Set(Object.values(GROUPS).flat())].sort((a, b) => a - b);
  await page.evaluate(async ({ what, tail, tracks }) => {
    window.__stems = await window.__wubl.studio.exportStems(what, tail, tracks);
  }, { what: { startTick: FIRST_BAR * TICKS_PER_BAR, endTick: (FIRST_BAR + BARS) * TICKS_PER_BAR }, tail: TAIL, tracks });
  const pcm = {};
  for (const [n, t] of tracks.entries()) {
    const b64 = await page.evaluate(async (n) => { const buf = new Uint8Array(await window.__stems[n].arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); }, n);
    pcm[t] = readWav(Buffer.from(b64, 'base64'));
  }
  await browser.close();

  mkdirSync(out, { recursive: true });
  for (const [name, members] of Object.entries(GROUPS)) {
    const len = pcm[members[0]].length / 2;
    const sum = new Float32Array(len * 2);
    for (const t of members) { const p = pcm[t]; for (let i = 0; i < sum.length; i++) sum[i] += p[i] / 32768; }
    // Fold everything past the loop (the tail) back onto its start: the loop then rings into itself.
    const loop = new Float32Array(LOOP * 2);
    for (let f = 0; f < len; f++) { const at = (f % LOOP) * 2; loop[at] += sum[f * 2]; loop[at + 1] += sum[f * 2 + 1]; }
    const padded = new Float32Array((LOOP + 2 * PAD) * 2);
    for (let f = 0; f < LOOP + 2 * PAD; f++) { const src = ((f - PAD) % LOOP + LOOP) % LOOP; padded[f * 2] = loop[src * 2]; padded[f * 2 + 1] = loop[src * 2 + 1]; }
    let peak = 0; for (const v of padded) peak = Math.max(peak, Math.abs(v));
    const wav = join(out, `${name}.wav`);
    writeFileSync(wav, writeWav(padded));
    const r = spawnSync('lame', ['--quiet', '-b', '112', '-q', '2', wav, join(out, `${name}.mp3`)]);
    if (r.status !== 0) throw new Error(`lame failed for ${name}`);
    spawnSync('rm', ['-f', wav]);
    console.log(`${name}: tracks ${members.join('+')}, peak ${peak.toFixed(3)}`);
  }
  writeFileSync(join(out, 'stems.json'), JSON.stringify({ song: 'late tram home', bars: [FIRST_BAR + 1, FIRST_BAR + BARS], bpm: BPM, sampleRate: SR, loop: LOOP / SR, pad: PAD / SR, layers: Object.keys(GROUPS) }, null, 2) + '\n');
} finally {
  server.kill();
}

function readWav(buf) {
  let p = 12, fmt = null;
  while (p < buf.length) {
    const id = buf.toString('ascii', p, p + 4), size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: buf.readUInt16LE(p + 10), bits: buf.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16) throw new Error('expected 16-bit WAV');
      const n = size / 2, s = new Int16Array(n);
      for (let i = 0; i < n; i++) s[i] = buf.readInt16LE(p + 8 + i * 2);
      if (fmt.ch === 2) return s;
      const st = new Int16Array(n * 2); for (let i = 0; i < n; i++) { st[i * 2] = s[i]; st[i * 2 + 1] = s[i]; } return st;
    }
    p += 8 + size + (size & 1);
  }
  throw new Error('no data chunk');
}

function writeWav(f32) {
  const data = Buffer.alloc(f32.length * 2);
  for (let i = 0; i < f32.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
