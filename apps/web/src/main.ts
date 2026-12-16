import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Sound, type Layer } from './sound.ts';

declare const __FACTS__: { version: string; modules: number; instruments: number; effects: number; actions: number; tools: number };
const FACTS = __FACTS__;

gsap.registerPlugin(ScrollTrigger);

const NAMES = ['RING', 'PLAY', 'ARRANGE', 'SOUND', 'MIX', 'ENGINE', 'AGENT', 'BUILD', 'OPEN'] as const;
const C = ['#3D7BFF', '#1FD18A', '#F4F4F4', '#FF6B1A'] as const; // Q W E R
const PINK = '#FF4D9D', PURPLE = '#A970FF', CYAN = '#22D3EE', YELLOW = '#FFD23F', GROUND = '#0A0A0C', LINE = '#2A2A32', MUTED = '#9A9AA6';
const NS = 'http://www.w3.org/2000/svg';
type P = [number, number];
type Attrs = Record<string, string | number>;

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element, text?: string): SVGElementTagNameMap[K] {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, String(attrs[k]));
  if (text !== undefined) n.textContent = text;
  parent?.appendChild(n);
  return n;
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function seeded(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function bez(p0: P, p1: P, p2: P, p3: P, u: number): P {
  const v = 1 - u;
  return [v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0], v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1]];
}
function smooth(p: P[]): string {
  let d = `M${p[0]![0].toFixed(1)} ${p[0]![1].toFixed(1)}`;
  for (let k = 0; k < p.length - 1; k++) {
    const a = p[k - 1] ?? p[k]!, b = p[k]!, c = p[k + 1]!, e = p[k + 2] ?? c;
    d += `C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)} ${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)} ${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)}`;
  }
  return d;
}

// ---------------------------------------------------------------- sound, download, status
const sound = new Sound();
const soundBtn = $<HTMLButtonElement>('#sound');
soundBtn.hidden = false;
soundBtn.addEventListener('click', async () => {
  soundBtn.disabled = true;
  try {
    const on = await sound.toggle();
    soundBtn.setAttribute('aria-pressed', String(on));
    soundBtn.querySelector('b')!.textContent = on ? 'ON' : 'OFF';
  } catch {
    soundBtn.querySelector('b')!.textContent = 'UNAVAILABLE';
  }
  soundBtn.disabled = false;
});

(() => {
  const ua = navigator.userAgent;
  const os = /Mac/.test(ua) && !/iPhone|iPad/.test(ua) ? ['MACOS', 'wubl-macos-arm64.zip'] : /Windows/.test(ua) ? ['WINDOWS', 'wubl-windows-x64.zip'] : /Linux/.test(ua) && !/Android/.test(ua) ? ['LINUX', 'wubl-linux-x64.tar.gz'] : null;
  if (!os) return;
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.cta .dl')) {
    a.href = `https://github.com/sandwichfarm/wubl/releases/latest/download/${os[1]}`;
    a.textContent = `DOWNLOAD FOR ${os[0]}`;
  }
})();

const status = $('.status'), posEl = $('#pos'), scnEl = $('#scn'), queuedEl = $('#queued'), machineEl = $('#machine');
const machineText = machineEl.textContent ?? '';
let scene = 0;
const loadT = performance.now() / 1000;
function clock(): number { return sound.time() ?? performance.now() / 1000 - loadT; }
function updateStatus(time: number): void {
  const bars = time / sound.bar;
  const beat = Math.floor((bars % 1) * 4) + 1;
  posEl.textContent = sound.on && sound.meta ? `${sound.meta.bars[0] + (Math.floor(bars) % 8)}.${beat}` : `${(Math.floor(bars) % 64) + 1}.${beat}`;
  scnEl.textContent = NAMES[scene]!;
  queuedEl.textContent = sound.on && sound.wanted !== sound.active && sound.active >= 0 ? `· ${NAMES[sound.wanted]} QUEUED` : '';
  status.classList.toggle('lit', scene === 5);
  machineEl.textContent = scene === 5
    ? (sound.on && sound.ctx ? `${Math.round(sound.ctx.sampleRate / 100) / 10} KHZ · LATENCY ${Math.round(sound.latency())} MS` : 'AUDIO CLOCK · SOUND OFF')
    : machineText;
}
function setScene(s: number): void {
  if (s === scene) return;
  scene = s;
  sound.want(s);
}

// ---------------------------------------------------------------- reduced motion: the plain reading order
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (reduce) {
  document.documentElement.classList.add('static');
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) setScene(Number((e.target as HTMLElement).dataset.scene)); }, { rootMargin: '-45% 0px -45% 0px' });
  document.querySelectorAll('.scene').forEach((s) => io.observe(s));
  const tick = () => { updateStatus(clock()); requestAnimationFrame(tick); };
  tick();
} else {
  stage();
}

// ---------------------------------------------------------------- the stage
function stage(): void {
  const svg = $<SVGSVGElement>('#art');
  const defs = el('defs', {}, svg);
  const layer = (name: string) => el('g', { id: name }, svg);
  const time0 = clock();
  void time0;

  // Layout of the 1600 × 900 artboard. The words sit on the left; the art lives right of x≈680.
  const CX = 1110, CY = 440, R = 250;
  const encX = (i: number) => 830 + i * 150, ENC_Y = 770;
  const colX = (i: number) => 830 + i * 150, rowY = (s: number) => 150 + s * 74, CW = 130, CH = 58;
  const laneY = (i: number) => 214 + i * 108, barX = (b: number) => 690 + b * 54;
  const hexX = (i: number) => 770 + i * 172, HEX_Y = 430, HR = 64;
  const NODE_X = 740, nodeY = (i: number) => 236 + i * 112, MASTER: P = [1376, 404];
  const RULER_Y = 470;

  // The body: four strands in the encoder colours that every scene reshapes.
  const S = { k: 0, crash: -1 };
  const N = 56;
  const hexPt = (cx: number, cy: number, r: number, u: number): P => {
    const v = (u * 0.94 + 0.03) * 6, e = Math.floor(v), f = v - e;
    const a0 = -Math.PI / 2 + (e * Math.PI) / 3, a1 = a0 + Math.PI / 3;
    return [lerp(cx + r * Math.cos(a0), cx + r * Math.cos(a1), f), lerp(cy + r * Math.sin(a0), cy + r * Math.sin(a1), f)];
  };
  const BRACE: [P, P, P, P][] = [
    [[748, 216], [700, 216], [728, 440], [684, 440]], [[684, 440], [728, 440], [700, 664], [748, 664]],
    [[1236, 216], [1284, 216], [1256, 440], [1300, 440]], [[1300, 440], [1256, 440], [1284, 664], [1236, 664]],
  ];
  const ringPt = (cx: number, cy: number, r0: number, i: number, u: number, t: number, br: number): P => {
    const th = -Math.PI / 2 + (i + 0.05 + u * 0.9) * (Math.PI / 2);
    const r = r0 + (9 + 16 * br) * Math.sin(th * 7 + t * 1.3 + i);
    return [cx + r * Math.cos(th), cy + r * Math.sin(th)];
  };
  const STATES: ((i: number, u: number, t: number, br: number) => P)[] = [
    (i, u, t, br) => ringPt(CX, CY, R, i, u, t, br),
    (i, u, t) => { const a = 0.75 * Math.PI + u * 1.5 * Math.PI, r = 46 + 2 * Math.sin(t * 2 + i); return [encX(i) + r * Math.cos(a), ENC_Y + r * Math.sin(a)]; },
    (i, u, t) => { const env = Math.sin(u * Math.PI); return [barX(0) + u * 864, laneY(i) + 70 + env * (4 + 3 * Math.sin(t * 4 + i)) * Math.sin(u * 96 + t * 8 + i)]; },
    (i, u) => hexPt(hexX(i), HEX_Y, HR, u),
    (i, u, t) => { const [x, y] = bez([NODE_X + 16, nodeY(i)], [1060, nodeY(i)], [1150, MASTER[1]], [MASTER[0] - 26, MASTER[1]], u); return [x, y + 4 * Math.sin(u * 50 - t * 10) * Math.sin(u * Math.PI)]; },
    (i, u) => [690 + u * 864, RULER_Y + 62 + (i - 1.5) * 2.5],
    (i, u) => [700 + u * [290, 380, 420, 250][i]!, 262 + i * 72 + 14],
    (i, u) => bez(...BRACE[i]!, u),
    (i, u, t, br) => ringPt(1210, 440, 215, i, u, t, br),
  ];
  const WIDTH = [18, 9, 3, 5, 3, 2, 3, 7, 16];
  const body = layer('body');
  const strands = C.map((c) => el('path', { stroke: c, fill: 'none', 'stroke-linecap': 'round' }, body));

  // ---------------- PLAY: slots, clips, encoders
  const playG = layer('play');
  playG.setAttribute('opacity', '0');
  for (let i = 0; i < 4; i++) for (let s = 0; s < 4; s++) el('rect', { x: colX(i) - CW / 2, y: rowY(s), width: CW, height: CH, fill: 'none', stroke: LINE, 'stroke-width': 2 }, playG);
  for (let s = 0; s < 4; s++) el('path', { d: `M${colX(3) + CW / 2 + 28} ${rowY(s) + 18} l18 11 l-18 11z`, fill: s === 0 ? C[3] : 'none', stroke: s === 0 ? C[3] : MUTED, 'stroke-width': 2 }, playG);
  el('text', { x: colX(3) + CW / 2 + 22, y: rowY(0) - 14, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12 }, playG, 'SCENE');
  const needles = C.map((c, i) => el('line', { x1: encX(i), y1: ENC_Y, stroke: c, 'stroke-width': 4, 'stroke-linecap': 'round' }, playG));
  C.forEach((c, i) => el('text', { x: encX(i), y: ENC_Y + 76, fill: c, 'font-family': 'JetBrains Mono', 'font-weight': 700, 'font-size': 16, 'text-anchor': 'middle' }, playG, 'QWER'[i]));

  // clips: [track, scene row, timeline bar, length in bars]
  const CL: [number, number, number, number][] = [[0, 0, 0, 4], [0, 1, 4, 4], [0, 2, 8, 8], [1, 0, 0, 8], [1, 2, 8, 8], [2, 1, 4, 4], [2, 3, 12, 4], [3, 0, 0, 2], [3, 1, 2, 6], [3, 3, 8, 8]];
  const rnd = seeded(7);
  const clipsG = layer('clips');
  const clips = CL.map(([t, s, b, w], n) => {
    const cp = el('clipPath', { id: `cp${n}` }, defs);
    const cr = el('rect', { x: 0, y: 0, width: CW, height: CH }, cp);
    const g = el('g', { opacity: 0 }, clipsG);
    const r = el('rect', { fill: C[t]!, width: CW, height: CH }, g);
    const notes = el('g', { fill: GROUND, opacity: 0.42, 'clip-path': `url(#cp${n})` }, g);
    for (let rep = 0; rep < 8; rep++) for (let k = 0; k < 8; k++) {
      const v = (Math.sin((n + 1) * (k + 3) * 1.7) + 1) / 2;
      if (v > 0.32) el('rect', { x: rep * CW + 8 + k * 15.5, y: 9 + Math.round(v * 5) * 6, width: t === 1 ? 20 : 9, height: 5 }, notes);
    }
    const pr = el('rect', { fill: GROUND, opacity: 0.4, y: CH - 6, height: 6, width: 0 }, g);
    const a = rnd() * Math.PI * 2;
    return { t, s, b, w, g, r, cr, pr, playing: s === 0, x: CX + Math.cos(a) * 1500 - CW / 2, y: CY + Math.sin(a) * 1000, W: CW, rot: (rnd() - 0.5) * 220, sc: 0.4, op: 1 };
  });

  // ---------------- ARRANGE: ruler, loop brace, tempo automation, playhead
  const arrG = layer('arrange');
  arrG.setAttribute('opacity', '0');
  el('line', { x1: barX(0), x2: barX(16), y1: 182, y2: 182, stroke: '#22222A', 'stroke-width': 2 }, arrG);
  for (let b = 0; b <= 16; b++) {
    el('line', { x1: barX(b), x2: barX(b), y1: 172, y2: b % 4 ? 178 : 182, stroke: LINE, 'stroke-width': 2 }, arrG);
    if (b % 4 === 0 && b < 16) el('text', { x: barX(b) + 4, y: 166, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 13 }, arrG, String(b + 1));
  }
  const brace = el('path', { d: `M${barX(4)} 200 v-14 H${barX(12)} v14`, fill: 'none', stroke: '#F4F4F4', 'stroke-width': 3, pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 }, arrG);
  const autoPts: string[] = [];
  for (let b = 0; b <= 16; b += 0.25) autoPts.push(`${barX(b).toFixed(1)},${(690 - (b < 4 ? 0 : b < 8 ? (b - 4) * 9 : 36) - (b >= 12 ? 18 : 0)).toFixed(1)}`);
  const auto = el('polyline', { points: autoPts.join(' '), fill: 'none', stroke: YELLOW, 'stroke-width': 3, pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 }, arrG);
  el('text', { x: barX(0), y: 712, fill: YELLOW, 'font-family': 'JetBrains Mono', 'font-size': 12 }, arrG, 'TEMPO  88 → 92 → JUMP 96');
  const recDot = el('text', { x: barX(0), y: 140, fill: PINK, 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700 }, arrG, '● ARMED: LAUNCHES BECOME REGIONS');
  const head = el('line', { y1: 188, y2: 650, stroke: '#F4F4F4', 'stroke-width': 2 }, arrG);

  // ---------------- SOUND: the modules you are hearing, sealed in tiles
  const MODS: { name: string; layer: Layer }[] = [{ name: 'DRUMS', layer: 'drums' }, { name: 'POLY', layer: 'bass' }, { name: 'KEYS', layer: 'keys' }, { name: 'DUST', layer: 'air' }];
  const sndG = layer('sound');
  sndG.setAttribute('opacity', '0');
  const glyphs = MODS.map((m, i) => {
    const g = el('g', { transform: `translate(${hexX(i)} ${HEX_Y})` }, sndG);
    const inner = el('g', {}, g);
    if (i === 0) for (let k = 0; k < 8; k++) el('rect', { x: -30 + (k % 4) * 16, y: -16 + Math.floor(k / 4) * 18, width: 11, height: 11, fill: k % 3 ? 'none' : C[0], stroke: C[0], 'stroke-width': 2 }, inner);
    if (i === 1) for (let k = 0; k < 3; k++) el('path', { d: `M-30 ${-12 + k * 12} l15 -8 v16 l15 -8 v16 l15 -8 v16 l15 -8`, fill: 'none', stroke: C[1], 'stroke-width': 1.6, opacity: 1 - k * 0.3 }, inner);
    if (i === 2) { for (let k = 0; k < 6; k++) el('rect', { x: -30 + k * 10, y: -18, width: 9, height: 36, fill: C[2] }, inner); for (const k of [0, 1, 3, 4]) el('rect', { x: -23 + k * 10, y: -18, width: 6, height: 21, fill: GROUND }, inner); }
    if (i === 3) for (let k = 0; k < 14; k++) el('circle', { cx: Math.round(Math.sin(k * 7.1) * 28), cy: Math.round(Math.cos(k * 3.3) * 22), r: k % 4 ? 1.8 : 3.2, fill: C[3] }, inner);
    const label = el('text', { y: HR + 34, fill: C[i]!, 'font-family': 'JetBrains Mono', 'font-size': 14, 'font-weight': 700, 'text-anchor': 'middle' }, g, m.name);
    const hit = el('polygon', { points: Array.from({ length: 6 }, (_, k) => { const a = -Math.PI / 2 + (k * Math.PI) / 3; return `${(HR * Math.cos(a)).toFixed(1)},${(HR * Math.sin(a)).toFixed(1)}`; }).join(' '), fill: 'transparent', style: 'cursor:pointer;pointer-events:all' }, g);
    hit.addEventListener('pointerenter', () => sound.solo(m.layer));
    hit.addEventListener('pointerleave', () => sound.solo(null));
    if (i < 3) el('line', { x1: HR * 0.87, x2: 172 - HR * 0.87, y1: 0, y2: 0, stroke: '#F4F4F4', 'stroke-width': 2 }, g);
    return { g, inner, label, name: m.name };
  });
  el('text', { x: hexX(0) - HR, y: HEX_Y - HR - 70, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 13 }, sndG, 'THE MODULES YOU ARE HEARING · HOVER ONE TO SOLO IT');
  const loadField = el('g', { opacity: 0 }, sndG);
  el('rect', { x: hexX(0) - HR, y: 640, width: 520, height: 44, fill: 'none', stroke: LINE, 'stroke-width': 2 }, loadField);
  const loadText = el('text', { x: hexX(0) - HR + 16, y: 668, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 15 }, loadField, '');
  el('text', { x: hexX(0) - HR + 536, y: 668, fill: C[3], 'font-family': 'JetBrains Mono', 'font-size': 15, 'font-weight': 700 }, loadField, 'LOAD ✓');
  const LOAD_ADDR = 'naddr1q…your-module';
  const newHex = el('g', { opacity: 0 }, sndG);
  el('polygon', { points: Array.from({ length: 6 }, (_, k) => { const a = -Math.PI / 2 + (k * Math.PI) / 3; return `${(48 * Math.cos(a)).toFixed(1)},${(48 * Math.sin(a)).toFixed(1)}`; }).join(' '), fill: 'none', stroke: PINK, 'stroke-width': 4 }, newHex);
  el('text', { y: 82, fill: PINK, 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700, 'text-anchor': 'middle' }, newHex, 'LOADED');
  const NEW = { x: 1900, y: 660, rot: 120, sc: 0.4 };
  const count = el('text', { x: hexX(0) - HR, y: 590, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 15 }, sndG, `${FACTS.modules} MODULES IN THE BOX · ${FACTS.instruments} INSTRUMENTS · ${FACTS.effects} EFFECTS`);
  void count;

  // ---------------- MIX: nodes, returns, master, faders, the send
  const mixG = layer('mix');
  mixG.setAttribute('opacity', '0');
  const nodes = C.map((c, i) => {
    const g = el('g', { transform: `translate(${NODE_X} ${nodeY(i)})` }, mixG);
    el('circle', { r: 15, fill: GROUND, stroke: c, 'stroke-width': 4 }, g);
    el('text', { x: 28, y: -16, fill: c, 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700 }, g, MODS[i]!.name);
    return g;
  });
  const retA = el('g', { transform: 'translate(1180 214)' }, mixG);
  el('rect', { x: -26, y: -20, width: 52, height: 40, fill: GROUND, stroke: PURPLE, 'stroke-width': 3 }, retA);
  el('text', { y: 6, fill: PURPLE, 'font-family': 'JetBrains Mono', 'font-size': 15, 'font-weight': 700, 'text-anchor': 'middle' }, retA, 'A');
  el('text', { y: -32, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12, 'text-anchor': 'middle' }, retA, 'RETURN · REVERB');
  const retB = el('g', { transform: 'translate(1180 640)' }, mixG);
  el('rect', { x: -26, y: -20, width: 52, height: 40, fill: GROUND, stroke: PURPLE, 'stroke-width': 3 }, retB);
  el('text', { y: 6, fill: PURPLE, 'font-family': 'JetBrains Mono', 'font-size': 15, 'font-weight': 700, 'text-anchor': 'middle' }, retB, 'B');
  el('text', { y: 44, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12, 'text-anchor': 'middle' }, retB, 'RETURN · DELAY');
  const sendPath = el('path', { d: `M${NODE_X + 16} ${nodeY(2)} C 960 ${nodeY(2)} 1040 214 1154 214`, fill: 'none', stroke: PURPLE, 'stroke-width': 3, pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 }, mixG);
  el('path', { d: `M1206 214 C 1290 214 1300 ${MASTER[1]} ${MASTER[0] - 26} ${MASTER[1] - 8}M1206 640 C 1290 640 1300 ${MASTER[1]} ${MASTER[0] - 26} ${MASTER[1] + 8}`, fill: 'none', stroke: PURPLE, 'stroke-width': 2, opacity: 0.6 }, mixG);
  const sendLabel = el('text', { x: 930, y: 300, fill: PURPLE, 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700 }, mixG, 'SEND A · 0%');
  const master = el('g', { transform: `translate(${MASTER[0]} ${MASTER[1]})` }, mixG);
  el('rect', { x: -26, y: -26, width: 52, height: 52, fill: '#F4F4F4' }, master);
  el('text', { y: 50, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 12, 'text-anchor': 'middle' }, master, 'MASTER');
  const faders = C.map((c, i) => el('rect', { x: 1446 + i * 22, width: 12, fill: c }, mixG));
  const FADER_BASE = 560;
  el('text', { x: 1446, y: FADER_BASE + 24, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12 }, mixG, 'LEVELS');

  // ---------------- ENGINE: blocks of 512 frames, the playhead, the horizon
  const engG = layer('engine');
  engG.setAttribute('opacity', '0');
  const blocksG = el('g', {}, engG);
  const BW = 44, NB = 21, HEAD_X = 1040, HORIZON = 4;
  const blocks = Array.from({ length: NB }, () => el('rect', { y: RULER_Y, width: BW - 4, height: 44, stroke: LINE, 'stroke-width': 1.5 }, blocksG));
  el('line', { x1: HEAD_X, x2: HEAD_X, y1: RULER_Y - 46, y2: RULER_Y + 80, stroke: '#F4F4F4', 'stroke-width': 2.5 }, engG);
  el('text', { x: HEAD_X - 8, y: RULER_Y + 104, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 13, 'text-anchor': 'end' }, engG, 'PLAYS FRAME t0 AT t0');
  el('line', { x1: HEAD_X, x2: HEAD_X + BW * HORIZON, y1: RULER_Y - 28, y2: RULER_Y - 28, stroke: CYAN, 'stroke-width': 3 }, engG);
  el('line', { x1: HEAD_X + BW * HORIZON, x2: HEAD_X + BW * HORIZON, y1: RULER_Y - 36, y2: RULER_Y - 20, stroke: CYAN, 'stroke-width': 3 }, engG);
  el('text', { x: HEAD_X + 6, y: RULER_Y - 40, fill: CYAN, 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700 }, engG, 'HORIZON: RENDERED AHEAD');
  el('text', { x: 690, y: RULER_Y - 40, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 13 }, engG, '512 FRAMES A BLOCK');
  const readout = el('text', { x: 690, y: 700, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 15 }, engG, '');
  // The same song, rendered twice: playback and export draw the identical wave.
  let wave = '';
  for (let x = 0; x <= 400; x += 4) wave += `${x ? 'L' : 'M'}${(780 + x).toFixed(0)} ${(Math.sin(x / 9) * Math.sin(x / 61) * 14).toFixed(1)}`;
  for (const [y, name] of [[300, 'PLAYBACK'], [350, 'EXPORT']] as const) {
    el('text', { x: 690, y: y + 4, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12 }, engG, name);
    el('path', { d: wave, transform: `translate(0 ${y})`, fill: 'none', stroke: C[1], 'stroke-width': 2.5 }, engG);
  }
  el('text', { x: 1196, y: 330, fill: C[1], 'font-family': 'JetBrains Mono', 'font-size': 13, 'font-weight': 700 }, engG, '= SAME BYTES');
  const ENG = { shift: 0 };

  // ---------------- AGENT: tool calls that become what they make
  const agG = layer('agent');
  agG.setAttribute('opacity', '0');
  const CALLS = ['› add_module keys', '› write_clip LEAD · 8 bars', '› set_param fx-reverb mix 38', '› get_levels'];
  const typing = CALLS.map((txt, i) => {
    const cp = el('clipPath', { id: `ty${i}` }, defs);
    const r = el('rect', { x: 690, y: 230 + i * 72, height: 50, width: 0 }, cp);
    el('text', { x: 700, y: 262 + i * 72, fill: i === 3 ? MUTED : PURPLE, 'font-family': 'JetBrains Mono', 'font-size': 22, 'clip-path': `url(#ty${i})` }, agG, txt);
    return r;
  });
  const roll = el('g', {}, agG);
  for (let k = 0; k <= 12; k++) el('line', { x1: 1180, x2: 1540, y1: 214 + k * 24, y2: 214 + k * 24, stroke: '#16161B', 'stroke-width': 1.5 }, roll);
  for (let k = 0; k <= 8; k++) el('line', { x1: 1180 + k * 45, x2: 1180 + k * 45, y1: 214, y2: 502, stroke: k % 4 ? '#16161B' : LINE, 'stroke-width': 1.5 }, roll);
  const NOTES: [number, number, number][] = [[0, 5, 2], [2, 3, 1], [3, 4, 1], [4, 5, 3], [8, 7, 2], [10, 6, 1], [11, 5, 1], [12, 4, 4]];
  const notes = NOTES.map(([s, p, l]) => el('rect', { x: 1180 + s * 22.5 + 1, y: 214 + p * 24 + 2, width: l * 22.5 - 2, height: 20, fill: PURPLE, opacity: 0 }, agG));
  el('line', { x1: 1180, x2: 1540, y1: 560, y2: 560, stroke: LINE, 'stroke-width': 4 }, agG);
  const knob = el('rect', { x: 1180, y: 548, width: 14, height: 24, fill: '#EDEDF0' }, agG);
  el('text', { x: 1180, y: 600, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 12 }, agG, 'FX-REVERB · MIX');
  const undo = el('text', { x: 1180, y: 660, fill: '#EDEDF0', 'font-family': 'JetBrains Mono', 'font-size': 18, 'font-weight': 700, opacity: 0 }, agG, '⟲ UNDO THE WHOLE TURN');
  el('text', { x: 700, y: 560, fill: MUTED, 'font-family': 'JetBrains Mono', 'font-size': 13 }, agG, `${FACTS.tools} OF ${FACTS.actions} ACTIONS HAVE A TOOL`);
  const parityBar = el('rect', { x: 700, y: 576, height: 12, width: 0, fill: PURPLE }, agG);
  el('rect', { x: 700, y: 576, height: 12, width: 380, fill: 'none', stroke: LINE, 'stroke-width': 1.5 }, agG);
  const AG = { knob: 0, undo: 0 };

  // ---------------- BUILD: a module definition that folds into a tile
  const bG = layer('build');
  bG.setAttribute('opacity', '0');
  const CODE = ["name: 'yours',", "role: 'instrument',", "params: [CUTOFF, DRIVE],", 'create({ sampleRate }) {…}'];
  const codeClips = CODE.map((txt, i) => {
    const cp = el('clipPath', { id: `cd${i}` }, defs);
    const r = el('rect', { x: 760, y: 266 + i * 60, height: 44, width: 0 }, cp);
    el('text', { x: 772, y: 298 + i * 60, fill: i < 2 ? '#EDEDF0' : MUTED, 'font-family': 'JetBrains Mono', 'font-size': 24, 'clip-path': `url(#cd${i})` }, bG, txt);
    return r;
  });
  const term = el('text', { x: 700, y: 742, fill: C[1], 'font-family': 'JetBrains Mono', 'font-size': 16, opacity: 0, style: 'white-space:pre' }, bG, '$ wubl check  ✓ conformance   $ wubl deploy  ✓ published');
  const tile = el('g', {}, bG);
  el('polygon', { points: Array.from({ length: 6 }, (_, k) => { const a = -Math.PI / 2 + (k * Math.PI) / 3; return `${(70 * Math.cos(a)).toFixed(1)},${(70 * Math.sin(a)).toFixed(1)}`; }).join(' '), fill: PINK }, tile);
  el('text', { y: 8, fill: GROUND, 'font-family': 'JetBrains Mono', 'font-size': 16, 'font-weight': 700, 'text-anchor': 'middle' }, tile, 'YOURS');
  const TILE = { x: 1440, y: 440, sc: 0, rot: -90, op: 1 };

  // ---------------- the scroll timeline: one label per scene
  const L = (s: number) => s * 2.4;
  const panels = Array.from(document.querySelectorAll<HTMLElement>('.scene'));
  const tl = gsap.timeline({ defaults: { ease: 'none' } });
  tl.addLabel(NAMES[0], 0);
  tl.to('.hint', { autoAlpha: 0, duration: 0.3 }, 0.2);
  for (let s = 1; s < 9; s++) {
    tl.to(panels[s - 1]!, { autoAlpha: 0, y: -70, duration: 0.5, ease: 'power2.in' }, L(s) - 1.9);
    tl.to(S, { k: s, duration: 1.4, ease: 'none' }, L(s) - 1.7);
    tl.fromTo(panels[s]!, { autoAlpha: 0, y: 70 }, { autoAlpha: 1, y: 0, duration: 0.6, ease: 'power2.out' }, L(s) - 0.9);
    tl.addLabel(NAMES[s]!, L(s));
  }
  // PLAY: clips arrive from outside the frame and land on the beat
  tl.to(playG, { attr: { opacity: 1 }, duration: 0.5 }, L(1) - 1.3);
  clips.forEach((c, n) => tl.to(c, { x: colX(c.t) - CW / 2, y: rowY(c.s), rot: 0, sc: 1, duration: 0.7, ease: 'back.out(1.5)' }, L(1) - 1.2 + n * 0.08));
  // ARRANGE: the grid turns into lanes and clips stretch into regions
  tl.to(playG, { attr: { opacity: 0 }, duration: 0.4 }, L(2) - 1.8);
  clips.forEach((c, n) => tl.to(c, { x: barX(c.b) + 2, y: laneY(c.t) + 12, W: c.w * 54 - 4, duration: 0.9, ease: 'power3.inOut' }, L(2) - 1.7 + n * 0.05));
  tl.to(arrG, { attr: { opacity: 1 }, duration: 0.4 }, L(2) - 0.9)
    .to(brace, { attr: { 'stroke-dashoffset': 0 }, duration: 0.5 }, L(2) - 0.6)
    .to(auto, { attr: { 'stroke-dashoffset': 0 }, duration: 0.8 }, L(2) - 0.5);
  // SOUND: regions fold into the module tiles
  tl.to(arrG, { attr: { opacity: 0 }, duration: 0.4 }, L(3) - 1.9);
  clips.forEach((c, n) => tl.to(c, { x: hexX(c.t) - c.w * 27, y: HEX_Y - CH / 2, sc: 0.12, rot: 60, op: 0, duration: 0.9, ease: 'power3.in' }, L(3) - 1.8 + n * 0.03));
  tl.to(sndG, { attr: { opacity: 1 }, duration: 0.3 }, L(3) - 0.8);
  glyphs.forEach((gl, i) => tl.fromTo(gl.inner, { scale: 0, rotation: -90, svgOrigin: '0 0' }, { scale: 1, rotation: 0, svgOrigin: '0 0', duration: 0.5, ease: 'back.out(2)' }, L(3) - 0.7 + i * 0.08));
  tl.to(loadField, { attr: { opacity: 1 }, duration: 0.15 }, L(3) - 0.6)
    .to({ n: 0 }, { n: LOAD_ADDR.length, duration: 0.3, onUpdate() { loadText.textContent = LOAD_ADDR.slice(0, Math.round((this.targets()[0] as { n: number }).n)); } }, L(3) - 0.6)
    .to(newHex, { attr: { opacity: 1 }, duration: 0.05 }, L(3) - 0.35)
    .to(NEW, { x: hexX(4) - 10, y: HEX_Y, rot: 0, sc: 1, duration: 0.35, ease: 'back.out(1.4)' }, L(3) - 0.35);
  // MIX: tiles collapse into nodes, the lines converge on the master
  tl.to(sndG, { attr: { opacity: 0 }, duration: 0.4 }, L(4) - 1.9);
  tl.to(mixG, { attr: { opacity: 1 }, duration: 0.3 }, L(4) - 1.0);
  nodes.forEach((g, i) => tl.from(g, { x: -400, duration: 0.6, ease: 'back.out(1.3)' }, L(4) - 1.0 + i * 0.07));
  tl.from(retA, { y: -400, duration: 0.6, ease: 'back.out(1.3)' }, L(4) - 0.8)
    .from(retB, { y: 500, duration: 0.6, ease: 'back.out(1.3)' }, L(4) - 0.7)
    .from(master, { x: 400, duration: 0.6, ease: 'back.out(1.3)' }, L(4) - 0.6);
  const SEND = { v: 0 };
  tl.to(SEND, { v: 0.7, duration: 0.5 }, L(4) - 0.5).to(SEND, { v: 1, duration: 0.4 }, L(4) + 0.05);
  // ENGINE: everything collapses into one clock
  tl.to(mixG, { attr: { opacity: 0 }, duration: 0.4 }, L(5) - 1.9);
  tl.to(engG, { attr: { opacity: 1 }, duration: 0.3 }, L(5) - 1.0)
    .from(blocksG, { x: 900, duration: 0.9, ease: 'power3.out' }, L(5) - 1.0);
  // AGENT: tool calls type themselves and become notes and moves
  tl.to(engG, { attr: { opacity: 0 }, duration: 0.4 }, L(6) - 1.9);
  tl.to(agG, { attr: { opacity: 1 }, duration: 0.3 }, L(6) - 1.0);
  typing.forEach((r, i) => tl.to(r, { attr: { width: 520 }, duration: 0.35 }, L(6) - 0.9 + i * 0.22));
  notes.forEach((n, i) => tl.to(n, { attr: { opacity: 1 }, duration: 0.1 }, L(6) - 0.6 + i * 0.05));
  tl.to(AG, { knob: 1, duration: 0.4, ease: 'power2.inOut' }, L(6) - 0.35)
    .to(parityBar, { attr: { width: (380 * FACTS.tools) / Math.max(1, FACTS.actions) }, duration: 0.5 }, L(6) - 0.6)
    .to(undo, { attr: { opacity: 1 }, duration: 0.2 }, L(6) - 0.2)
    .to(AG, { undo: 1, duration: 0.5 }, L(6) + 0.3);
  // BUILD: a definition is typed and folds into a tile
  tl.to(agG, { attr: { opacity: 0 }, duration: 0.4 }, L(7) - 1.9);
  tl.to(bG, { attr: { opacity: 1 }, duration: 0.3 }, L(7) - 1.0);
  codeClips.forEach((r, i) => tl.to(r, { attr: { width: 460 }, duration: 0.3 }, L(7) - 0.9 + i * 0.15));
  tl.to(term, { attr: { opacity: 1 }, duration: 0.2 }, L(7) - 0.2)
    .to(TILE, { sc: 1, rot: 0, duration: 0.5, ease: 'back.out(1.6)' }, L(7) - 0.3);
  // OPEN: the tile flies into the ring, which closes
  tl.to(bG, { attr: { opacity: 0 }, duration: 0.3 }, L(8) - 1.2)
    .to(TILE, { x: 1210, y: 440, sc: 0.2, rot: 180, duration: 1.0, ease: 'power3.inOut' }, L(8) - 1.9)
    .to(TILE, { op: 0, duration: 0.3 }, L(8) - 1.0);
  tl.to({}, { duration: 0.6 }, L(8));

  // Rest only on a scene: let go between two, and the page settles on the next one in the direction you were going.
  // (#capture turns snapping off, for the screenshot script.)
  const capture = location.hash === '#capture';
  ScrollTrigger.create({
    trigger: '#story',
    pin: true,
    start: 'top top',
    end: () => `+=${Math.round(innerHeight * 13)}`,
    scrub: 0.7,
    animation: tl,
    ...(capture ? {} : { snap: { snapTo: 'labelsDirectional', duration: { min: 0.3, max: 1 }, delay: 0.1, ease: 'power2.inOut' } }),
  });
  (window as unknown as { __home: unknown }).__home = { tl, scrollTo: (name: string) => { const st = ScrollTrigger.getAll()[0]!; return st.start + (st.end - st.start) * (tl.labels[name]! / tl.duration()); } };

  // Narrow screens: frame the art, under the words.
  const fit = () => svg.setAttribute('viewBox', innerWidth < 900 ? '660 120 920 700' : '0 0 1600 900');
  fit();
  addEventListener('resize', fit);

  // ---------------- every frame: the motion that never stops
  gsap.ticker.add(() => {
    const t = clock();
    const bars = t / sound.bar;
    const air = sound.on ? sound.level('air') : 0;
    const br = sound.on ? clamp(air * 2.5, 0, 1) : 0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / sound.bar);
    const k = clamp(S.k, 0, 8), a = Math.min(7, Math.floor(k)), f = k - a, e = ease(f);
    const stoppedStrand = scene === 3 && bars % 4 >= 2 && bars % 4 < 3 ? 1 : -1;
    strands.forEach((p, i) => {
      const pts: P[] = [];
      for (let j = 0; j < N; j++) {
        const u = j / (N - 1);
        const A = STATES[a]!(i, u, t, br), B = STATES[a + 1]!(i, u, t, br);
        const bulge = Math.sin(Math.PI * f) * 46;
        pts.push([lerp(A[0], B[0], e) + bulge * Math.sin(u * Math.PI * 2 + i) * 0.6, lerp(A[1], B[1], e) + bulge * Math.sin(u * Math.PI + i * 1.7)]);
      }
      p.setAttribute('d', smooth(pts));
      p.setAttribute('stroke-width', lerp(WIDTH[a]!, WIDTH[a + 1]!, e).toFixed(1));
      p.setAttribute('stroke', i === stoppedStrand ? PINK : C[i]!);
    });
    glyphs.forEach((g, i) => { g.label.textContent = i === stoppedStrand ? 'STOPPED · SONG PLAYS ON' : g.name; g.label.setAttribute('fill', i === stoppedStrand ? PINK : C[i]!); });

    // PLAY: encoders turn, playing clips show their progress
    needles.forEach((n, i) => { const v = 0.5 + 0.4 * Math.sin(t * 0.9 + i * 1.3), ang = 0.75 * Math.PI + v * 1.5 * Math.PI; n.setAttribute('x2', (encX(i) + 30 * Math.cos(ang)).toFixed(1)); n.setAttribute('y2', (ENC_Y + 30 * Math.sin(ang)).toFixed(1)); });
    for (const c of clips) {
      c.g.setAttribute('transform', `translate(${c.x.toFixed(1)} ${c.y.toFixed(1)}) rotate(${c.rot.toFixed(1)} ${(c.W / 2).toFixed(1)} ${CH / 2}) scale(${c.sc.toFixed(3)})`);
      c.g.setAttribute('opacity', c.sc < 0.45 && S.k < 1 ? '0' : c.op.toFixed(2));
      c.r.setAttribute('width', c.W.toFixed(1));
      c.cr.setAttribute('width', c.W.toFixed(1));
      c.pr.setAttribute('width', c.playing && S.k < 1.6 ? (c.W * (bars % 1)).toFixed(1) : '0');
    }
    // ARRANGE: the playhead loops inside the brace
    const hx = barX(4 + (bars % 8));
    head.setAttribute('x1', hx.toFixed(1)); head.setAttribute('x2', hx.toFixed(1));
    recDot.setAttribute('opacity', bars % 1 < 0.5 ? '1' : '0.35');
    // SOUND: the loaded tile
    newHex.setAttribute('transform', `translate(${NEW.x.toFixed(1)} ${NEW.y.toFixed(1)}) rotate(${NEW.rot.toFixed(1)}) scale(${NEW.sc.toFixed(3)})`);
    // MIX: faders follow the music; the send follows the scroll
    MODS.forEach((m, i) => {
      const lv = sound.on ? sound.level(m.layer) : 0.35 + 0.3 * Math.abs(Math.sin(t * (1.7 + i * 0.6) + i));
      const h = 24 + lv * 170;
      faders[i]!.setAttribute('y', (FADER_BASE - h).toFixed(1)); faders[i]!.setAttribute('height', h.toFixed(1));
    });
    sendPath.setAttribute('stroke-dashoffset', (1 - SEND.v).toFixed(3));
    sendLabel.textContent = `SEND A · ${Math.round(SEND.v * 100)}%`;
    if (scene === 4) sound.setSend(SEND.v); else sound.setSend(0);
    // ENGINE: blocks stream past the playhead; the horizon is rendered ahead of it
    ENG.shift = (t * 48000 / 512) * 0.9;
    blocks.forEach((b, j) => {
      const x = 690 + ((((j * BW - ENG.shift) % (NB * BW)) + NB * BW) % (NB * BW));
      const ahead = x >= HEAD_X && x < HEAD_X + BW * HORIZON;
      b.setAttribute('x', x.toFixed(1));
      b.setAttribute('fill', ahead ? CYAN : x < HEAD_X ? '#16161B' : GROUND);
    });
    readout.textContent = sound.on && sound.ctx ? `THIS PAGE: ${Math.round(sound.ctx.sampleRate / 100) / 10} KHZ · OUTPUT LATENCY ${Math.round(sound.latency())} MS` : 'TURN SOUND ON TO READ THIS PAGE\'S AUDIO CLOCK';
    // AGENT: the fader moves, the turn can fold back
    knob.setAttribute('x', (1180 + AG.knob * 0.38 * 346).toFixed(1));
    notes.forEach((n, i) => n.setAttribute('transform', AG.undo > 0 ? `translate(0 ${(-AG.undo * (i % 3 + 1) * 40).toFixed(1)})` : ''));
    notes.forEach((n) => n.setAttribute('fill-opacity', (1 - AG.undo * 0.85).toFixed(2)));
    // BUILD: the tile
    tile.setAttribute('transform', `translate(${TILE.x.toFixed(1)} ${TILE.y.toFixed(1)}) rotate(${TILE.rot.toFixed(1)}) scale(${TILE.sc.toFixed(3)})`);
    tile.setAttribute('opacity', TILE.op.toFixed(2));

    setScene(clamp(Math.floor((tl.time() + 1.0) / 2.4), 0, 8));
    updateStatus(t);
  });
}
