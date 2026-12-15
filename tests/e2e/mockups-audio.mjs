// Mockups for audio workflows (issue #25), drawn over real studio screenshots (headless; never opens a window).
// Each one sets the studio up for real, then lays a drawn overlay on top in the studio's own style.
//
//   node tests/e2e/mockups-audio.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4318';
const out = join(root, 'docs/audio');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

const CSS = `
.mk { position: fixed; z-index: 5000; font-family: var(--mono); color: var(--text); }
.mk.panel { background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.6); padding: 3px; }
.mk.flat { background: var(--panel); border: 0; border-radius: 0; box-shadow: none; padding: 0; }
.mk .t { padding: 7px 9px 5px; font: 700 9px var(--mono); letter-spacing: .12em; color: var(--muted); text-transform: uppercase; display: flex; justify-content: space-between; gap: 12px; }
.mk .i { display: flex; align-items: center; gap: 8px; padding: 5px 9px; border-radius: 2px; font: 600 11px var(--mono); white-space: nowrap; }
.mk .i.h { background: var(--line2); }
.mk .i.dim { color: var(--muted); opacity: .55; }
.mk .i.on { color: var(--orange); }
.mk .k { color: var(--muted); margin-left: auto; }
.mk .s { height: 1px; background: var(--line2); margin: 3px 4px; }
.mk .b { font: 700 8px var(--mono); letter-spacing: .1em; padding: 2px 4px; border-radius: 2px; }
.mk .ai { background: #1FD18A22; color: var(--green); border: 1px solid #1FD18A66; }
.mk .chs { display: flex; gap: 2px; align-items: center; }
.mk .chs span { min-width: 26px; height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); background: var(--cell); border-radius: 2px; font: 700 10px var(--mono); color: var(--soft); padding: 0 5px; }
.mk .chs span.on { background: var(--text); color: var(--ground); }
.mk .chs span.rec { background: #FF3DA8; color: #000; border-color: #FF3DA8; }
.mk .btn { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 10px var(--mono); letter-spacing: .06em; }
.mk .btn.hot { background: var(--orange); color: #000; border-color: var(--orange); }
.mk .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 9px; font: 600 11px var(--mono); }
.mk .lab { font: 700 9px var(--mono); letter-spacing: .12em; color: var(--muted); text-transform: uppercase; }
.mk.note { background: #FFD21F; color: #000; font: 700 11px var(--mono); padding: 6px 9px; border-radius: 3px; max-width: 320px; line-height: 1.35; box-shadow: 0 6px 18px rgba(0,0,0,.5); }
.mk.note::before { content: 'NEW  '; letter-spacing: .1em; font-size: 9px; }
.mk.ring { border: 2px dashed #FFD21F; border-radius: 4px; pointer-events: none; }
.mk .bar { height: 6px; background: var(--line2); border-radius: 1px; overflow: hidden; }
.mk .bar > i { display: block; height: 100%; background: var(--green); }
.mk table { border-collapse: collapse; width: 100%; font: 600 10px var(--mono); }
.mk td, .mk th { border-bottom: 1px solid var(--line2); padding: 4px 6px; text-align: left; white-space: nowrap; }
.mk th { font: 700 9px var(--mono); letter-spacing: .1em; color: var(--muted); }
.mk code { color: var(--green); }
`;

/** A deterministic drum-break-ish waveform as an SVG polygon (peaks per pixel column). */
function wave(w, h, color, { seed = 7, hits = 16, slices = [], sel = null, fill = 0.85 } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const top = [];
  const bot = [];
  for (let x = 0; x < w; x++) {
    const ph = (x / w) * hits;
    const env = Math.exp(-(ph % 1) * (Math.floor(ph) % 4 === 0 ? 3 : 5));
    const a = Math.min(1, (0.12 + env * 0.88) * (0.6 + rnd() * 0.4)) * fill;
    top.push(`${x},${(h / 2 - a * h / 2).toFixed(1)}`);
    bot.unshift(`${x},${(h / 2 + a * h / 2).toFixed(1)}`);
  }
  const marks = slices.map((x, i) => `<line x1="${x}" x2="${x}" y1="0" y2="${h}" stroke="#F4F4F4" stroke-width="1" opacity=".8"/><rect x="${x}" y="0" width="16" height="11" fill="#F4F4F4"/><text x="${x + 2}" y="9" font-size="8" font-weight="700" font-family="JetBrains Mono, monospace" fill="#000">${i + 1}</text>`).join('');
  const shade = sel ? `<rect x="${sel[0]}" y="0" width="${sel[1] - sel[0]}" height="${h}" fill="${color}" opacity=".14"/>` : '';
  return `<svg width="${w}" height="${h}" style="display:block">${shade}<line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#2A2A32"/><polygon points="${top.join(' ')} ${bot.join(' ')}" fill="${color}"/>${marks}</svg>`;
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 4 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  await page.addStyleTag({ content: CSS });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const box = async (sel) => { const h = await page.$(sel); return h ? await h.boundingBox() : null; };
  const clear = () => ev(() => document.querySelectorAll('.mk').forEach((e) => e.remove()));
  const draw = (items) => ev((items) => {
    for (const it of items) {
      const d = document.createElement('div');
      d.className = `mk ${it.cls ?? 'panel'}`;
      Object.assign(d.style, { left: `${it.x}px`, top: `${it.y}px`, ...(it.w ? { width: `${it.w}px` } : {}), ...(it.h ? { height: `${it.h}px` } : {}), ...(it.style ?? {}) });
      d.innerHTML = it.html ?? '';
      document.body.append(d);
    }
  }, items);
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: join(out, name) }); await clear(); console.log('wrote', name); };
  const panes = async () => ev(() => [...document.querySelectorAll('.pane')].map((e) => e.getBoundingClientRect().toJSON()));

  // The last track becomes a sampler track called BREAKS for every mockup.
  await ev(() => {
    const s = window.__wubl;
    s.editTrack(7, (t) => ({ ...t, name: 'BREAKS', slots: t.slots.map(() => null) }));
    s.track = 7;
    s.usePreset('COMPOSE');
    s.setLayout((l) => ({ ...l, centre: { view: 'groove' } }));
  });
  await page.waitForTimeout(500);
  const P = await panes();
  const [left, centre, bottom, right] = P;
  const cells = await ev(() => [...document.querySelectorAll('button.cell')].map((e) => e.getBoundingClientRect().toJSON()));
  const cols = 8;
  const cell = (t, r) => cells[r * cols + t] ?? cells[t];
  const ORANGE = '#FF6B1A';
  const WHITE = '#F4F4F4';

  // Fill BREAKS cells with drawn audio clips (waveform thumbnails, the clip's shape for audio).
  const audioCell = (t, r, name, opts = {}) => {
    const c = cell(t, r);
    return { cls: 'panel', x: c.x + 1, y: c.y + 1, w: c.width - 2, h: c.height - 2, style: { padding: '0', borderRadius: '2px', boxShadow: 'none', background: opts.bg ?? '#16161B', borderColor: opts.border ?? WHITE, overflow: 'hidden' },
      html: `<div style="font:700 9px var(--mono);padding:2px 4px;color:${opts.fg ?? '#000'};background:${opts.head ?? WHITE};display:flex;justify-content:space-between"><span>${name}</span><span>${opts.tag ?? '∿'}</span></div>${wave(Math.round(c.width - 4), Math.round(c.height - 18), opts.color ?? WHITE, { seed: t * 9 + r, hits: 8 })}` };
  };
  const SAMPLER_PARAMS = { cls: 'flat', x: right.x, y: right.y + 26, w: right.width, h: right.height - 26, style: { background: 'var(--panel)', padding: '10px 12px' },
    html: `<div class="lab" style="color:${WHITE};font-size:11px">● sampler <span style="color:var(--muted)">· INSTRUMENT · PAGE 1/2 PLAY</span></div>
      ${[['Q', '#3D7BFF', 'GAIN', '0.0 dB', 50], ['W', '#1FD18A', 'PITCH', '+0 st', 50], ['E', '#F4F4F4', 'ATTACK', '2 ms', 8], ['R', '#FF6B1A', 'RELEASE', '40 ms', 22]].map(([k, c, n, v, p]) => `<div class="row" style="padding:7px 0"><span style="width:96px"><b style="color:${c}">${k}</b>&nbsp; ${n}</span><span class="bar" style="flex:1"><i style="width:${p}%;background:${c}"></i></span><span style="color:${c};width:60px;text-align:right">${v}</span></div>`).join('')}
      <div class="lab" style="margin-top:10px">PAGE 2 · SHAPE</div>
      ${[['MODE', 'ONE-SHOT'], ['CHOKE', 'ON'], ['FILTER', '20.0k'], ['DRIVE', '0%']].map(([n, v]) => `<div class="row" style="padding:7px 0;color:var(--soft)"><span>${n}</span><span>${v}</span></div>`).join('')}
      <div class="lab" style="margin-top:10px">LOADED</div><div class="row" style="padding:5px 0;color:var(--soft)">3 samples · 18 MB<span style="color:var(--green)">STREAMING</span></div>` };
  const breaksCol = [audioCell(7, 0, 'AMEN 174'), audioCell(7, 1, 'THINK'), audioCell(7, 2, 'VOX TAKE 2', { tag: '● REC' })];

  // ------------------------------------------------------------ 1. import: drop a file or FILE › Import sample
  {
    const c = cell(7, 3);
    const file = await box('header button:has-text("FILE")') ?? { x: 1300, y: 4, width: 50, height: 24 };
    await draw([
      ...breaksCol.slice(0, 2),
      { cls: 'ring', x: c.x - 3, y: c.y - 3, w: c.width + 6, h: c.height + 6, style: { borderColor: ORANGE, background: '#FF6B1A22' } },
      { x: c.x - 190, y: c.y + c.height - 2, w: 230, style: { transform: 'rotate(-2deg)' }, html: `<div class="i">∿ break_174.wav<span class="k">2.1 MB</span></div><div class="row" style="color:var(--orange);font-size:10px">DROP → BREAKS · slot 4</div>` },
      { x: file.x + file.width - 250, y: file.y + file.height + 4, w: 250, html: `<div class="t"><span>FILE</span></div><div class="i">Projects…<span class="k">⌘O</span></div><div class="i">Save version<span class="k">⌘⇧S</span></div><div class="i">Open file…</div><div class="i">Download .wubl</div><div class="s"></div><div class="i h on">Import sample…<span class="k">⌘I</span></div><div class="i">Record a take<span class="k">⇧R</span></div><div class="s"></div><div class="i">Export…<span class="k">⌘E</span></div>` },
      // BROWSER: samples section with the memory budget
      { cls: 'flat', x: left.x, y: left.y + left.height - 196, w: left.width, h: 162, style: { borderTop: '1px solid var(--line2)', padding: '6px 8px', background: 'var(--panel)' },
        html: `<div class="lab" style="display:flex;justify-content:space-between"><span>SAMPLES</span><span>3</span></div>
          <div class="i" style="padding:4px 0">∿ amen 174<span class="k">7.4s</span></div><div class="i" style="padding:4px 0">∿ think<span class="k">4.0s</span></div><div class="i" style="padding:4px 0">∿ vox take 2<span class="k">12s</span></div>
          <div class="bar" style="margin-top:6px"><i style="width:7%"></i></div><div class="lab" style="margin-top:4px;letter-spacing:.06em">18 MB OF 256 MB · 10 MIN MAX</div>` },
      { cls: 'note', x: c.x - 380, y: c.y + 96, html: 'Drop an audio file (WAV, AIFF, FLAC, MP3, OGG) on a GROOVE cell, a timeline lane or the BROWSER, or use FILE › Import sample (⌘I). It is decoded to the studio rate, stored once by its SHA-256 in this browser, and becomes an audio clip. The track gets the bundled sampler module if it has no instrument.' },
      { cls: 'note', x: left.x + left.width + 12, y: left.y + left.height - 170, html: 'BROWSER › SAMPLES lists every stored sample with the space used. One sample is at most 10 minutes; all samples share 256 MB (stereo f32). Drag one onto a cell to make a clip.' },
    ]);
    await shot('mock-1-import.png');
  }

  // ------------------------------------------------------------ 2. WAVE editor (the audio clip's bottom view) + sampler PARAMS
  {
    const B = bottom;
    const tabs = await ev(() => [...document.querySelectorAll('.pane')][2].querySelector('[role=tablist], .views')?.getBoundingClientRect().toJSON() ?? null);
    const top = B.y + 26;
    const W = B.width - 12;
    const H = B.height - 70;
    const slices = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => Math.round(i * W / 8));
    await draw([
      ...breaksCol,
      { cls: 'flat', x: B.x, y: B.y + 1, w: B.width, h: 24, style: { background: 'var(--panel)', borderBottom: '1px solid var(--line2)', display: 'flex', alignItems: 'center', gap: '14px', padding: '0 10px', font: '700 10px var(--mono)', letterSpacing: '.08em' },
        html: `<span style="color:${WHITE};font-size:12px">BREAKS</span><span style="color:var(--muted)">AMEN 174 · 2 BARS · ∿ AUDIO</span><span style="background:var(--text);color:#000;padding:2px 6px">WAVE</span><span style="color:var(--muted)">STEPS</span><span style="color:var(--muted)">ROLL</span><span style="color:var(--muted)">CHAIN</span><span style="color:var(--muted)">SURFACE</span><span style="color:var(--muted)">DECK</span>` },
      { cls: 'flat', x: B.x, y: top, w: B.width, h: 30, style: { background: 'var(--panel)', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 10px' },
        html: `<span class="lab">GAIN</span><span class="chs"><span>-3.0 dB</span></span><span class="lab">WARP</span><span class="chs"><span>OFF</span><span class="on">BEATS</span></span><span class="lab">SOURCE</span><span class="chs"><span>174 BPM</span></span><span class="lab">SLICE</span><span class="chs"><span>OFF</span><span>TRANSIENTS</span><span>1/4</span><span class="on">1/8</span><span>1/16</span></span><span class="chs"><span>REVERSE</span><span>NORMALISE</span></span><span class="btn hot" style="margin-left:auto">SLICE → STEPS</span>` },
      { cls: 'flat', x: B.x + 6, y: top + 34, w: W, h: H, style: { background: '#0A0A0C' }, html: `${wave(W, H, WHITE, { seed: 3, hits: 16, slices, sel: [0, W] })}<div style="position:absolute;left:0;top:0;width:3px;height:${H}px;background:var(--orange)"></div><div style="position:absolute;right:0;top:0;width:3px;height:${H}px;background:var(--orange)"></div><div style="position:absolute;left:${Math.round(W * 0.37)}px;top:0;width:1px;height:${H}px;background:var(--green)"></div>` },
      { cls: 'note', x: B.x + 40, y: B.y - 120, html: 'An audio clip opens in WAVE, a new bottom view: drag the orange edges to trim, set gain and warp, and slice. WARP BEATS stretches the clip offline to the song tempo; the source BPM is detected and editable. ROLL and STEPS stay available for slices.' },
      // PARAMS: sampler module page (four encoders)
      SAMPLER_PARAMS,
      { cls: 'note', x: right.x - 300, y: right.y + 250, html: 'The bundled sampler module has two pages of four: GAIN · PITCH · ATTACK · RELEASE, then MODE (one-shot / gate) · CHOKE · FILTER · DRIVE.' },
    ]);
    await shot('mock-2-wave-editor.png');
  }

  // ------------------------------------------------------------ 3. slices on STEPS (notes 36+)
  {
    const B = bottom;
    const gx = B.x + 116, gy = B.y + 26, gw = B.width - 122, gh = B.height - 30;
    const lw = 150, cw = (gw - lw) / 16, rh = (gh - 50) / 8;
    // a reprogrammed amen: slice per step
    const pat = [0, -1, 1, -1, 2, -1, 3, 1, 4, -1, 1, 5, 6, -1, 7, 3];
    let cellsHtml = '';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 16; c++) {
      const on = pat[c] === r;
      cellsHtml += `<div style="position:absolute;left:${lw + c * cw + 1}px;top:${44 + r * rh + 1}px;width:${cw - 2}px;height:${rh - 2}px;background:${on ? WHITE : (Math.floor(c / 4) % 2 ? '#16161B' : '#121216')}"></div>`;
    }
    const heads = [...Array(16)].map((_, c) => `<div style="position:absolute;left:${lw + c * cw}px;top:22px;width:${cw}px;text-align:center;font:700 10px var(--mono);color:${c % 4 ? 'var(--muted)' : 'var(--text)'}">${c + 1}</div>`).join('');
    const labs = [...Array(8)].map((_, r) => `<div style="position:absolute;left:4px;top:${44 + r * rh}px;height:${rh}px;display:flex;align-items:center;gap:6px;font:700 10px var(--mono)"><span style="width:40px;height:14px;overflow:hidden;display:inline-block">${wave(40, 14, WHITE, { seed: r + 2, hits: 1 })}</span>SLICE ${r + 1} · ${36 + r}</div>`).join('');
    await draw([
      ...breaksCol, SAMPLER_PARAMS,
      { cls: 'flat', x: B.x, y: B.y + 1, w: B.width, h: 24, style: { background: 'var(--panel)', borderBottom: '1px solid var(--line2)', display: 'flex', alignItems: 'center', gap: '14px', padding: '0 10px', font: '700 10px var(--mono)', letterSpacing: '.08em' }, html: `<span style="color:${WHITE};font-size:12px">BREAKS</span><span style="color:var(--muted)">AMEN 174 · 8 SLICES · 1 BAR</span><span style="color:var(--muted)">WAVE</span><span style="background:var(--text);color:#000;padding:2px 6px">STEPS</span><span style="color:var(--muted)">ROLL</span><span style="color:var(--muted)">TRACKER</span><span style="color:var(--muted)">CHAIN</span>` },
      { cls: 'flat', x: B.x, y: gy, w: 116, h: gh, style: { background: 'var(--panel)', padding: '8px 6px' }, html: `<div class="lab">CHAIN</div><div class="i" style="border:1px solid var(--text);margin:6px 0">● sampler</div><div class="lab" style="margin-top:12px">SLICES</div><div class="chs" style="margin-top:6px;flex-wrap:wrap"><span>4</span><span class="on">8</span><span>16</span></div><div class="i" style="padding:8px 0 0;color:var(--muted);font-size:10px">⇧ click a row</div><div class="i" style="padding:0;color:var(--muted);font-size:10px">to hear it</div>` },
      { cls: 'flat', x: gx, y: gy, w: gw, h: gh, style: { background: '#0A0A0C' }, html: `<div style="position:absolute;left:${lw}px;top:2px" class="chs"><span class="on">BAR 1</span></div>${heads}${labs}${cellsHtml}` },
      { cls: 'note', x: B.x + B.width - 380, y: B.y - 120, html: 'SLICE → STEPS cuts the sample at the markers and writes one note per slice on notes 36+, like drum voices, so the steps first play the break back as cut. Reprogram it in STEPS, ROLL or TRACKER; each row previews its slice.' },
    ]);
    await shot('mock-3-slices-steps.png');
  }

  // ------------------------------------------------------------ 4. record a take
  {
    const c = cell(7, 3);
    const hdr = await box('header');
    const status = await box('footer, .status') ?? { x: 0, y: 878, width: 1440, height: 22 };
    const head = await ev(() => { const e = [...document.querySelectorAll('.pane')][1].querySelectorAll('.th, .track, .head')[7]; return e ? e.getBoundingClientRect().toJSON() : null; });
    const hx = head ?? { x: c.x, y: centre.y + 30, width: c.width, height: 30 };
    await draw([
      ...breaksCol.slice(0, 2),
      { cls: 'panel', x: c.x + 1, y: c.y + 1, w: c.width - 2, h: c.height - 2, style: { padding: '0', boxShadow: 'none', borderColor: '#FF3DA8', overflow: 'hidden', background: '#16161B' },
        html: `<div style="font:700 9px var(--mono);padding:2px 4px;background:#FF3DA8;color:#000;display:flex;justify-content:space-between"><span>● TAKE 3</span><span>0:06</span></div><div style="width:62%;overflow:hidden">${wave(Math.round(c.width - 4), Math.round(c.height - 18), '#FF3DA8', { seed: 31, hits: 5, fill: 0.6 })}</div>` },
      SAMPLER_PARAMS, { cls: 'panel', x: hx.x + hx.width - 60, y: hx.y + 4, w: 54, style: { padding: '1px 4px', borderColor: '#FF3DA8' }, html: `<span style="font:700 9px var(--mono);color:#FF3DA8">● ARM</span>` },
      { x: c.x - 286, y: c.y - 30, w: 270, html: `<div class="t"><span>RECORD · BREAKS</span><span style="color:#FF3DA8">● ARMED</span></div>
        <div class="row">INPUT<span class="chs"><span class="on">Built-in mic</span><span>▾</span></span></div>
        <div class="row">CHANNELS<span class="chs"><span class="on">MONO</span><span>STEREO</span></span></div>
        <div class="row">COUNT-IN<span class="chs"><span>OFF</span><span class="on">1 BAR</span></span></div>
        <div class="row">MONITOR<span class="chs"><span class="on">OFF</span><span>ON</span></span></div>
        <div class="row">LEVEL<span style="flex:1;margin-left:12px" class="bar"><i style="width:58%;background:#FF3DA8"></i></span><span style="color:var(--muted)">-9 dB</span></div>
        <div class="s"></div><div class="row" style="color:var(--muted);font-size:10px">● with a launch: take fills the slot<span class="btn" style="color:#FF3DA8;border-color:#FF3DA8;white-space:nowrap">● REC</span></div>` },
      { cls: 'flat', x: status.x + 640, y: status.y + 3, w: 200, h: 16, style: { background: 'transparent', font: '700 10px var(--mono)', color: '#FF3DA8' }, html: 'IN ● mic · -9 dB · TAKE 0:06' },
      { cls: 'note', x: c.x + c.width + 12, y: c.y, html: 'ARM a track (right-click › Arm for recording, or ⇧R), then ● and launch an empty slot: the input is written into that cell from the launch quantum until you launch something else or stop. Each take is a new audio clip; earlier takes stay in SAMPLES. Takes play back through the sampler, so export includes them.' },
    ]);
    await shot('mock-4-record.png');
  }

  // ------------------------------------------------------------ 5. stretch: INSPECT audio section + tempo change
  {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'inspect' } })));
    await page.waitForTimeout(300);
    const bpm = await box('header .chip, header [title*="BPM"], header [title*="Tempo"]') ?? { x: 470, y: 4, width: 70, height: 24 };
    await draw([
      ...breaksCol,
      { cls: 'flat', x: right.x, y: right.y + 255, w: right.width, h: right.height - 255, style: { background: 'var(--panel)', padding: '8px 12px', borderTop: '1px solid var(--line2)' },
        html: `<div class="lab">▾ CLIP · AMEN 174</div><div class="row" style="padding:6px 0">NAME<span>AMEN 174</span></div><div class="row" style="padding:6px 0">LENGTH<span class="chs"><span>1</span><span class="on">2</span><span>4</span><span>8</span></span></div><div class="lab" style="margin-top:10px">▾ AUDIO</div>
          <div class="row" style="padding:6px 0">SAMPLE<span style="color:var(--muted)">sha256:9f2c…e41 · 7.4 s</span></div>
          <div class="row" style="padding:6px 0">START · LENGTH<span>0.000 s · 2 BARS</span></div>
          <div class="row" style="padding:6px 0">GAIN<span>-3.0 dB</span></div>
          <div class="row" style="padding:6px 0">WARP<span class="chs"><span>OFF</span><span class="on">BEATS</span></span></div>
          <div class="row" style="padding:6px 0">SOURCE BPM<span class="chs"><span>174.0</span><span>×2</span><span>÷2</span></span></div>
          <div class="row" style="padding:6px 0">STRETCH<span style="color:var(--green)">174 → 88 · ×1.98 · ready</span></div>
          <div class="row" style="padding:6px 0"><span></span><span class="chs"><span>BOUNCE</span><span>SAVE AS SAMPLE</span></span></div>` },
      { x: bpm.x, y: bpm.y + bpm.height + 6, w: 300, html: `<div class="t"><span>TEMPO 88 → 96</span></div><div class="row">re-stretching 3 warped clips<span style="color:var(--muted)">2/3</span></div><div class="row"><span class="bar" style="flex:1"><i style="width:66%"></i></span></div><div class="row" style="color:var(--muted);font-size:10px">offline · the old stretch plays until it is ready</div>` },
      { cls: 'note', x: right.x - 340, y: right.y + 320, html: 'INSPECT gets an AUDIO section for the selected audio clip. Stretching never runs in the audio thread: WARP BEATS renders a stretched copy offline (on import, on a warp change, and after a tempo change), stored by hash, so playback and export read the same bytes. Unwarped clips play at their own speed.' },
    ]);
    await shot('mock-5-stretch.png');
  }

  // ------------------------------------------------------------ 6. bounce / resample a track
  {
    const c = cell(1, 0);
    await draw([
      ...breaksCol,
      { x: c.x + 30, y: c.y + 20, w: 230, html: `<div class="t"><span>BASS · ROOTS</span></div><div class="i">Launch</div><div class="i">Duplicate<span class="k">⌘D</span></div><div class="i">Quantise…<span class="k">⌘U</span></div><div class="s"></div><div class="i h on">Bounce to audio…<span class="k">⌘B</span></div><div class="i">Arm for recording<span class="k">⇧R</span></div><div class="s"></div><div class="i">Delete<span class="k">⌫</span></div>` },
      { x: c.x + 280, y: c.y + 20, w: 360, html: `<div class="t"><span>BOUNCE TO AUDIO</span><span>⌘B</span></div>
        <div class="row">WHAT<span class="chs"><span class="on">CLIP</span><span>SCENE ROW</span><span>TIMELINE LOOP</span></span></div>
        <div class="row">TRACK<span class="chs"><span class="on">BASS</span></span></div>
        <div class="row">TAP<span class="chs"><span>DRY</span><span class="on">POST-FX</span><span>POST-FADER</span></span></div>
        <div class="row">TAIL<span class="chs"><span class="on">0</span><span>1 BAR</span><span>2 BARS</span></span></div>
        <div class="row">INTO<span class="chs"><span class="on">BREAKS · slot 5</span><span>▾</span></span></div>
        <div class="s"></div>
        <div class="row" style="color:var(--muted);font-size:10px">same renderer as EXPORT, so it sounds identical<span class="btn hot">BOUNCE</span></div>` },
      { cls: 'note', x: c.x + 280, y: c.y + 290, html: 'Resample: right-click a clip or track › Bounce to audio renders it with the EXPORT renderer into a new sample and puts an audio clip in the slot you pick (the sampler is added there if needed). Use it to freeze a heavy module, or to slice and stretch a synth line.' },
    ]);
    await shot('mock-6-bounce.png');
  }

  // ------------------------------------------------------------ 7. agent tools + parity rows
  {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.waitForTimeout(400);
    const rows = [
      ['Audio', 'Import a sample', 'drop a file, FILE › Import sample', 'sample.import', 'bytes as base64 WAV/FLAC/MP3, or a URL'],
      ['Audio', 'List samples', 'BROWSER › SAMPLES', 'sample.list', ''],
      ['Audio', 'Delete a sample', 'SAMPLES › right-click › Delete', 'sample.delete', 'refused while a clip uses it'],
      ['Audio', 'Put a sample in a slot', 'drag a sample onto a cell', 'clip.audio', ''],
      ['Audio', 'Trim / gain / reverse', 'WAVE edges, GAIN chip', 'clip.audio', ''],
      ['Audio', 'Slice to steps', 'WAVE › SLICE → STEPS', 'sample.slice', 'transients or a grid'],
      ['Audio', 'Warp / stretch', 'WAVE or INSPECT › WARP', 'sample.stretch', ''],
      ['Audio', 'Bounce to audio', 'right-click › Bounce to audio', 'track.bounce', ''],
      ['Audio', 'Arm / record a take', 'ARM, ● and launch', 'record.arm', 'the agent arms; the browser asks the person for the mic'],
    ];
    await draw([
      { x: 190, y: 120, w: 880, html: `<div class="t"><span>docs/parity.md · new rows</span><span>9</span></div><table><tr><th>AREA</th><th>ACTION</th><th>A PERSON</th><th>AGENT TOOL</th><th>NOTE</th></tr>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td style="color:var(--soft)">${r[2]}</td><td><code>${r[3]}</code></td><td style="color:var(--muted)">${r[4]}</td></tr>`).join('')}</table>` },
      { x: right.x + 10, y: right.y + 360, w: right.width - 20, html: `<div class="t"><span>AGENT · 4 tool calls</span><span class="ai b">4 STEPS</span></div><div class="i">sample.import · amen.wav<span class="k">✓ 7.4s</span></div><div class="i">sample.slice · 1/8<span class="k">✓ 8</span></div><div class="i">sample.stretch · BEATS<span class="k">✓</span></div><div class="i">track.bounce · BASS → 5<span class="k">✓</span></div><div class="s"></div><div class="row"><span class="chs"><span>UNDO THIS TURN</span><span>HISTORY</span></span></div>` },
      { cls: 'note', x: 190, y: 480, html: 'Every audio action has an agent tool, served to the built-in agent, WebMCP and the desktop MCP endpoint, and listed in docs/parity.md (the parity test keeps it complete). Sample bytes stay out of history and the project file: undo restores the clip, which points at the stored sample by hash.' },
    ]);
    await shot('mock-7-agent.png');
  }

  await browser.close();
} finally {
  server.kill();
}
