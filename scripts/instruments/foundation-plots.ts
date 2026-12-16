/**
 * The phase 0a figures, rendered headless from the library itself into docs/instruments/foundation:
 *   node scripts/instruments/run.mjs scripts/instruments/foundation-plots.ts
 * - identity-traits.png      per-key tuning traits of five identities of one model, and a related section
 * - organic-vs-noise.png     OrganicModulator against white noise (and two section members sharing intention)
 * - modal-strike.png/.mp3  the struck-bar fixture (ModalBank + Exciter.strike): a spectrogram and its sound
 * - velocity-character.png   the verification kit's loudness-matched comparison of velocities 0.2, 0.5, 0.9
 */
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { AcousticIdentity, OrganicModulator } from '../../packages/device/src/index.ts';
import { Noise } from '../../packages/device/src/dsp.ts';
import { BANDS, CHARACTER_WINDOWS, checkVelocityCharacter } from '../../packages/device/src/verify.ts';
import { string, struck } from '../../packages/device/test/fixtures/instruments.ts';
import { renderDemo, spectrogram, toMp3, writeWav } from './lib.ts';

// run.mjs sets argv[1] to this source file (import.meta.url is the bundle in node_modules/.cache).
const root = join(dirname(process.argv[1]!), '../..');
const OUT = join(root, 'docs/instruments/foundation');
mkdirSync(OUT, { recursive: true });

// Reference palette (light): text inks and the first three categorical slots.
const INK = '#191919'; const INK2 = '#666666'; const GRID = '#e6e6e6'; const S = ['#257de0', '#f47230', '#00b894'];
const W = 1200;

type Series = { name: string; color: string; xs: ArrayLike<number>; ys: ArrayLike<number>; width?: number };
function panel(o: { x: number; y: number; w: number; h: number; title: string; xlabel: string; ylabel: string; xr: [number, number]; yr: [number, number]; series: Series[]; xticks: number[]; yticks: number[]; fmtx?: (v: number) => string; logx?: boolean; labels?: boolean }): string {
  const X = (v: number) => o.x + ((o.logx ? Math.log(v / o.xr[0]) / Math.log(o.xr[1] / o.xr[0]) : (v - o.xr[0]) / (o.xr[1] - o.xr[0])) * o.w);
  const Y = (v: number) => o.y + o.h - ((v - o.yr[0]) / (o.yr[1] - o.yr[0])) * o.h;
  let s = `<text x="${o.x}" y="${o.y - 14}" font-size="15" font-weight="600" fill="${INK}">${o.title}</text>`;
  for (const t of o.yticks) s += `<line x1="${o.x}" x2="${o.x + o.w}" y1="${Y(t)}" y2="${Y(t)}" stroke="${GRID}"/><text x="${o.x - 8}" y="${Y(t) + 4}" font-size="11" text-anchor="end" fill="${INK2}">${t}</text>`;
  for (const t of o.xticks) s += `<text x="${X(t)}" y="${o.y + o.h + 16}" font-size="11" text-anchor="middle" fill="${INK2}">${o.fmtx ? o.fmtx(t) : t}</text>`;
  s += `<line x1="${o.x}" x2="${o.x + o.w}" y1="${o.y + o.h}" y2="${o.y + o.h}" stroke="${INK2}"/>`;
  s += `<text x="${o.x + o.w / 2}" y="${o.y + o.h + 34}" font-size="12" text-anchor="middle" fill="${INK2}">${o.xlabel}</text>`;
  s += `<text transform="translate(${o.x - 44} ${o.y + o.h / 2}) rotate(-90)" font-size="12" text-anchor="middle" fill="${INK2}">${o.ylabel}</text>`;
  for (const se of o.series) {
    let d = '';
    for (let i = 0; i < se.xs.length; i++) { const y = Math.max(o.yr[0], Math.min(o.yr[1], se.ys[i]!)); d += `${i ? 'L' : 'M'}${X(se.xs[i]!).toFixed(1)},${Y(y).toFixed(1)}`; }
    s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="${se.width ?? 2}" stroke-linejoin="round"/>`;
    if (o.labels !== false) { const i = se.xs.length - 1; s += `<text x="${X(se.xs[i]!) + 6}" y="${Y(Math.max(o.yr[0], Math.min(o.yr[1], se.ys[i]!))) + 4}" font-size="12" fill="${INK}">${se.name}</text>`; }
  }
  return s;
}
/** A legend row (identity is never colour alone: names beside each swatch). */
const legend = (x: number, y: number, items: { name: string; color: string }[]) => items.map((it, k) => `<line x1="${x + k * 170}" x2="${x + 28 + k * 170}" y1="${y}" y2="${y}" stroke="${it.color}" stroke-width="3"/><text x="${x + 36 + k * 170}" y="${y + 4}" font-size="12" fill="${INK}">${it.name}</text>`).join('');
const svg = (h: number, body: string, caption: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" font-family="-apple-system, Helvetica, Arial, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>${body}<text x="24" y="${h - 14}" font-size="11" fill="${INK2}">${caption}</text></svg>`;

const figures: [string, string][] = [];

// 1. Identity traits.
{
  const keys = Array.from({ length: 88 }, (_, i) => 21 + i);
  const ids = [42, 43, 44];
  const series = ids.map((seed, k) => { const id = new AcousticIdentity(seed, 'grand'); return { name: `identity ${seed}`, color: S[k]!, xs: keys, ys: keys.map((n) => id.spread('tuning', n, 1.5)) }; });
  const section = new AcousticIdentity(7, 'violin');
  const players = [0, 1, 2].map((i) => section.member(i, 0.6));
  const ps = players.map((p, k) => ({ name: `player ${k + 1}`, color: S[k]!, xs: keys, ys: keys.map((n) => p.spread('tuning', n, 1.5)) }));
  const body = panel({ x: 80, y: 60, w: 1000, h: 230, title: 'Three identities of one model: per-key tuning tendency (unrelated instruments)', xlabel: 'MIDI key', ylabel: 'cents', xr: [21, 108], yr: [-4, 4], xticks: [21, 36, 48, 60, 72, 84, 96, 108], yticks: [-4, -2, 0, 2, 4], series, labels: false }) + legend(700, 46, series)
    + panel({ x: 80, y: 380, w: 1000, h: 230, title: 'Three members of one section (kinship 0.6): related, still individual', xlabel: 'MIDI key', ylabel: 'cents', xr: [21, 108], yr: [-4, 4], xticks: [21, 36, 48, 60, 72, 84, 96, 108], yticks: [-4, -2, 0, 2, 4], series: ps, labels: false }) + legend(700, 366, ps);
  figures.push(['identity-traits.png', svg(680, body, 'AcousticIdentity.spread("tuning", key, 1.5): a pure hash of (model, identity, domain, key). Same numbers in every session, at any block size.')]);
}

// 2. OrganicModulator against white noise.
{
  const sr = 48000; const n = sr * 4; const step = 240;
  const xs: number[] = []; const org: number[] = []; const wn: number[] = []; const a: number[] = []; const b: number[] = [];
  const m = new OrganicModulator(sr, { seed: 3, rate: 5, octaves: 3 });
  const p1 = new OrganicModulator(sr, { seed: 11, rate: 2, octaves: 3, shared: 0.6, sharedSeed: 99 });
  const p2 = new OrganicModulator(sr, { seed: 12, rate: 2, octaves: 3, shared: 0.6, sharedSeed: 99 });
  const nz = new Noise(5);
  for (let i = 0; i < n; i++) {
    const v = m.next(); const w = nz.next() * 0.35; const u = p1.next(); const z = p2.next();
    if (i % step === 0) { xs.push(i / sr); org.push(v); wn.push(w); a.push(u); b.push(z); }
  }
  const body = panel({ x: 80, y: 60, w: 1000, h: 220, title: 'OrganicModulator (smooth, correlated) against white noise (independent every sample)', xlabel: 'seconds', ylabel: 'value', xr: [0, 4], yr: [-1, 1], xticks: [0, 1, 2, 3, 4], yticks: [-1, -0.5, 0, 0.5, 1], labels: false, series: [{ name: 'white noise', color: '#bdbdbd', xs, ys: wn, width: 1 }, { name: 'organic', color: S[0]!, xs, ys: org }] }) + legend(780, 46, [{ name: 'organic', color: S[0]! }, { name: 'white noise', color: '#bdbdbd' }])
    + panel({ x: 80, y: 370, w: 1000, h: 220, title: 'Two players of a section: 60% shared intention, 40% their own', xlabel: 'seconds', ylabel: 'value', xr: [0, 4], yr: [-1, 1], xticks: [0, 1, 2, 3, 4], yticks: [-1, -0.5, 0, 0.5, 1], labels: false, series: [{ name: 'player 1', color: S[0]!, xs, ys: a }, { name: 'player 2', color: S[1]!, xs, ys: b }] }) + legend(780, 356, [{ name: 'player 1', color: S[0]! }, { name: 'player 2', color: S[1]! }]);
  figures.push(['organic-vs-noise.png', svg(660, body, 'White noise shown at 1 value per 5 ms (sampled from the stream); the organic curves are continuous. Seeded, seekable, block-size independent.')]);
}

// 4. Velocity character (the kit's own numbers).
{
  const r = checkVelocityCharacter(string, { note: 50 });
  const chars = r.characters ?? [];
  const xs = BANDS.slice();
  let top = -Infinity; for (const c of chars) for (const w of [0, 3]) for (const v of c.character.cells[w]!) top = Math.max(top, v);
  const hi = Math.ceil(top / 10) * 10 + 5; const lo = hi - 105;
  const yt = Array.from({ length: 6 }, (_, i) => hi - 5 - i * 20);
  const win = (w: number, title: string, x: number) => panel({ x, y: 60, w: 470, h: 300, title, xlabel: 'third-octave band, Hz', ylabel: 'relative dB (loudness-matched)', xr: [50, 16000], yr: [lo, hi], logx: true, xticks: [50, 200, 1000, 4000, 16000], fmtx: (v) => (v >= 1000 ? `${v / 1000}k` : `${v}`), yticks: yt, labels: false,
    series: chars.map((c, k) => ({ name: `velocity ${c.velocity}`, color: S[k]!, xs, ys: c.character.cells[w]! })) });
  const legend = chars.map((c, k) => `<line x1="${80 + k * 190}" x2="${108 + k * 190}" y1="${432}" y2="${432}" stroke="${S[k]}" stroke-width="3"/><text x="${116 + k * 190}" y="${436}" font-size="12" fill="${INK}">velocity ${c.velocity}</text>`).join('');
  const m = r.metrics ?? {};
  const nums = `<text x="80" y="470" font-size="12" fill="${INK}">Loudness-matched distance (spectral and temporal, dB): 0.2↔0.5 ${m['total 0.2-0.5']?.toFixed(1)}, 0.5↔0.9 ${m['total 0.5-0.9']?.toFixed(1)}, 0.2↔0.9 ${m['total 0.2-0.9']?.toFixed(1)} (kit threshold 1.0). Check: ${r.ok ? 'pass' : 'FAIL'}.</text>`;
  const [a0, a1] = CHARACTER_WINDOWS[0]!; const [b0, b1] = CHARACTER_WINDOWS[3]!;
  const body = win(0, `Attack (${a0 * 1000}–${a1 * 1000} ms)`, 80) + win(3, `Body (${b0 * 1000}–${b1 * 1000} ms)`, 650) + legend + nums;
  figures.push(['velocity-character.png', svg(510, body, 'checkVelocityCharacter on the reference string fixture (D3): each note normalised to the same RMS, then compared per window and band. Bands below −90 dB are drawn at the floor.')]);
}

// 3. ModalBank strike: spectrogram and sound.
{
  const demo = { name: 'modal-strike', seconds: 9, set: { hardness: 0.55 }, notes: [
    [0.2, 69, 0.25, 0.1], [1.4, 69, 0.55, 0.1], [2.6, 69, 0.95, 0.1], // one bar, three velocities
    [4.2, 57, 0.7, 0.1], [4.3, 64, 0.6, 0.1], [4.4, 69, 0.6, 0.1], [4.5, 72, 0.65, 0.1], // a rolled chord
    [6.0, 81, 0.7, 0.1], [6.12, 81, 0.7, 0.1], [6.24, 81, 0.7, 0.1], [6.36, 81, 0.7, 0.1], // repeated strikes on a ringing bar
  ] as const };
  const wav = join(OUT, 'modal-strike.wav');
  writeWav(wav, renderDemo(struck, demo));
  spectrogram(wav, join(OUT, 'modal-strike.png'), { width: 1200, height: 420 });
  toMp3(wav, join(OUT, 'modal-strike.mp3'));
  rmSync(wav);
}

const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ deviceScaleFactor: 2 });
for (const [name, s] of figures) {
  await page.setContent(`<html><body style="margin:0">${s}</body></html>`);
  await page.locator('svg').screenshot({ path: join(OUT, name) });
  console.log(name);
}
await browser.close();
